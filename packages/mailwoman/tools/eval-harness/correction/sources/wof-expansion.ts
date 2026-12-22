// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-ODbL per-script clean-cluster expansion from local Who's On First `candidate.db`.
 *
 * Extracts native-script upstream WOF localities, regions, counties, localadmins, boroughs,
 * and neighborhoods (`0 < spr_id < WOF_ID_CEILING`, strictly excluding Overture ODbL rows)
 * while excluding every WOF entity and folded text present in `span-embed-v1` training pairs,
 * prior `v1/train.jsonl`, or already-loaded base evaluation cases.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { WOF_ID_CEILING } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	classifyAddressScript,
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
	foldCorrectionInputText,
	parseWOFRecordKey,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import { isForeignScriptForCountry, type LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

/**
 * Per-script expansion specification over primary-key `name_key` Unicode blocks in `candidate.db`.
 */
export interface ScriptWOFExpansionSpec {
	readonly script: string
	readonly targetNewClusters: number
	readonly keyRanges: ReadonlyArray<readonly [number, number]>
	readonly regionFirst: boolean
}

/**
 * Default per-script expansion targets for `correction-splits/v2`.
 *
 * Sized so 25% confirmation split allocation comfortably exceeds `>= 1,497` independent
 * clean clusters for `Arabic`, `Han`, `Japanese`, `Hangul`, `Devanagari`, and `Cyrillic`
 * (alongside existing `Latin` and `Numeric`), while smaller scripts stay `insufficient_evidence`.
 */
export const DEFAULT_WOF_SCRIPT_EXPANSION_SPECS: readonly ScriptWOFExpansionSpec[] = [
	{
		script: "Arabic",
		targetNewClusters: 5200,
		keyRanges: [[0x06_00, 0x07_00]],
		regionFirst: false,
	},
	{
		script: "Han",
		targetNewClusters: 6800,
		keyRanges: [[0x4e_00, 0xa0_00]],
		regionFirst: true,
	},
	{
		script: "Japanese",
		targetNewClusters: 7200,
		keyRanges: [
			[0x30_40, 0x30_a0],
			[0x30_a0, 0x31_00],
		],
		regionFirst: true,
	},
	{
		script: "Hangul",
		targetNewClusters: 7200,
		keyRanges: [
			[0x11_00, 0x12_00],
			[0xac_00, 0xd7_b0],
		],
		regionFirst: true,
	},
	{
		script: "Devanagari",
		targetNewClusters: 7200,
		keyRanges: [[0x09_00, 0x09_80]],
		regionFirst: false,
	},
	{
		script: "Cyrillic",
		targetNewClusters: 1600,
		keyRanges: [[0x04_00, 0x05_00]],
		regionFirst: false,
	},
] as const

interface CandidateScriptRow {
	spr_id: number
	name_key: string
	name: string | null
	country_code: string
	placetype: string
	name_kind: string | null
	is_primary: number | null
}

interface AncestorRegionRow {
	spr_id: number
	parent_spr_id: number
}

interface AdminNameRow {
	id: number
	name: string
	kind: string
}

interface ExclusionJSONLRow {
	groupID?: string
	entityGroupID?: string
	linkedAliasGroupIDs?: readonly string[]
	acceptableRecordIDs?: readonly string[]
	query?: string
	positive?: string
	input?: string
}

const SQLITE_IN_CHUNK = 500
const MAX_NATIVE_PLACE_NAME_CHARS = 60
const NOISE_CHARS_RE = /["<>[\]{}|\\/@#$%^&*+=~`_0-9]/u

function isCleanNativePlaceName(name: string, targetScript: string): boolean {
	const trimmed = name.trim()

	if (trimmed.length < 2 || trimmed.length > MAX_NATIVE_PLACE_NAME_CHARS) return false

	if (NOISE_CHARS_RE.test(trimmed)) return false

	return classifyAddressScript(trimmed) === targetScript
}

function componentTagForPlacetype(placetype: string): string {
	if (placetype === "region") return "region"

	if (placetype === "county") return "subregion"

	return "locality"
}

/**
 * Loads excluded WOF numeric IDs and folded texts from prior training pair files and `v1` splits.
 */
export async function loadPriorTrainingWOFExclusions(
	dataRoot: PathBuilder,
	extraPaths: readonly PathBuilderLike[] = []
): Promise<{ excludedWOFIDs: Set<number>; excludedFoldedTexts: Set<string>; filesRead: string[] }> {
	const excludedWOFIDs = new Set<number>()
	const excludedFoldedTexts = new Set<string>()
	const filesRead: string[] = []

	const candidatePaths: PathBuilder[] = [
		dataRoot("training", "span-embed-v1", "pairs.jsonl"),
		dataRoot("eval", "correction-splits", "v1", "train.jsonl"),
		dataRoot("eval", "correction-splits", "v1", "dev.jsonl"),
		dataRoot("eval", "correction-splits", "v1", "calibration.jsonl"),
		...extraPaths.map((p) => PathBuilder.from(p)),
	]

	const addWOFRef = (value: string | undefined) => {
		const wof = parseWOFRecordKey(value)

		if (wof == null) return

		const numeric = Number(wof.slice("wof:".length))

		if (Number.isSafeInteger(numeric) && numeric > 0) {
			excludedWOFIDs.add(numeric)
		}
	}

	const addText = (value: string | undefined) => {
		if (!value) return

		const folded = foldCorrectionInputText(value)

		if (folded.length) {
			excludedFoldedTexts.add(folded)
		}
	}

	for (const filePath of candidatePaths) {
		if (!(await pathExists(filePath))) continue

		filesRead.push(filePath.toString())

		for await (const row of JSONSpliterator.fromAsync<ExclusionJSONLRow>(filePath)) {
			addWOFRef(row.groupID)
			addWOFRef(row.entityGroupID)

			if (row.linkedAliasGroupIDs) {
				for (const alias of row.linkedAliasGroupIDs) {
					addWOFRef(alias)
				}
			}

			if (row.acceptableRecordIDs) {
				for (const rec of row.acceptableRecordIDs) {
					addWOFRef(rec)
				}
			}

			addText(row.input)
			addText(row.query)
			addText(row.positive)
		}
	}

	return { excludedWOFIDs, excludedFoldedTexts, filesRead }
}

function queryAdminPreferredNames(
	adminDB: DatabaseClient<Record<string, never>> | null,
	ids: readonly number[],
	targetScripts: readonly string[]
): Map<number, string> {
	const result = new Map<number, string>()

	if (adminDB == null || !ids.length) return result

	for (let offset = 0; offset < ids.length; offset += SQLITE_IN_CHUNK) {
		const chunk = ids.slice(offset, offset + SQLITE_IN_CHUNK)
		const placeholders = chunk.map(() => "?").join(", ")

		const rows: AdminNameRow[] = adminDB
			.prepare(
				`SELECT id, name, kind FROM names WHERE id IN (${placeholders}) AND source = 'wof' AND kind IN ('preferred', 'variant')`
			)
			.all(...chunk)
			.map((raw) => ({
				id: Number(raw.id),
				name: String(raw.name ?? ""),
				kind: String(raw.kind ?? ""),
			}))

		for (const row of rows) {
			if (!targetScripts.some((script) => isCleanNativePlaceName(row.name, script))) continue

			const existing = result.get(row.id)

			if (existing == null || row.kind === "preferred") {
				result.set(row.id, row.name.trim())
			}
		}
	}

	return result
}

function queryPrimaryRegionAncestors(
	candidateDB: DatabaseClient<Record<string, never>>,
	sprIDs: readonly number[]
): Map<number, number> {
	const parentByChild = new Map<number, number>()

	if (!sprIDs.length) return parentByChild

	for (let offset = 0; offset < sprIDs.length; offset += SQLITE_IN_CHUNK) {
		const chunk = sprIDs.slice(offset, offset + SQLITE_IN_CHUNK)
		const placeholders = chunk.map(() => "?").join(", ")

		const rows: AncestorRegionRow[] = candidateDB
			.prepare(
				`SELECT spr_id, parent_spr_id FROM candidate_ancestor ` +
					`WHERE spr_id IN (${placeholders}) AND parent_placetype_id = 1 AND is_primary = 1`
			)
			.all(...chunk)
			.map((raw) => ({
				spr_id: Number(raw.spr_id),
				parent_spr_id: Number(raw.parent_spr_id),
			}))

		for (const row of rows) {
			if (!parentByChild.has(row.spr_id)) {
				parentByChild.set(row.spr_id, Number(row.parent_spr_id))
			}
		}
	}

	return parentByChild
}

function queryPresentIntervalIDs(
	candidateDB: DatabaseClient<Record<string, never>>,
	sprIDs: readonly number[]
): Set<number> {
	const present = new Set<number>()

	if (!sprIDs.length) return present

	for (let offset = 0; offset < sprIDs.length; offset += SQLITE_IN_CHUNK) {
		const chunk = sprIDs.slice(offset, offset + SQLITE_IN_CHUNK)
		const placeholders = chunk.map(() => "?").join(", ")

		const rows = candidateDB
			.prepare(`SELECT spr_id FROM candidate_interval WHERE spr_id IN (${placeholders})`)
			.all(...chunk) as Array<{ spr_id: number }>

		for (const row of rows) {
			present.add(Number(row.spr_id))
		}
	}

	return present
}

/**
 * Extracts clean native-script upstream Who's On First place cases from local `candidate.db`
 * to bring target writing scripts above the `>= 1,497` clean confirmation-cluster requirement.
 */
export async function loadWOFScriptExpansionCases(
	options: {
		dataRoot?: PathBuilderLike
		candidateDBPath?: PathBuilderLike
		adminDBPath?: PathBuilderLike | null
		specs?: readonly ScriptWOFExpansionSpec[]
		excludeWOFIDs?: ReadonlySet<number>
		excludeFoldedTexts?: ReadonlySet<string>
		excludeAddressKeys?: ReadonlySet<string>
		loadPriorTrainExclusions?: boolean
	} = {}
): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
	countsByScript: Record<string, number>
	excludedWOFIDCount: number
	exclusionFilesRead: string[]
}> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const candidateDBPath = PathBuilder.from(options.candidateDBPath ?? wofDatabaseRoot(dataRoot)("candidate.db"))
	const specs = options.specs ?? DEFAULT_WOF_SCRIPT_EXPANSION_SPECS
	const countsByScript: Record<string, number> = {}

	if (!(await pathExists(candidateDBPath))) {
		return {
			cases: [],
			summary: {
				source: "wof-script-expansion",
				path: candidateDBPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
			countsByScript,
			excludedWOFIDCount: 0,
			exclusionFilesRead: [],
		}
	}

	const excludedWOFIDs = new Set<number>(options.excludeWOFIDs)
	const excludedFoldedTexts = new Set<string>(options.excludeFoldedTexts)
	const excludedAddressKeys = new Set<string>(options.excludeAddressKeys)
	let exclusionFilesRead: string[] = []

	if (options.loadPriorTrainExclusions !== false) {
		const prior = await loadPriorTrainingWOFExclusions(dataRoot)

		for (const id of prior.excludedWOFIDs) {
			excludedWOFIDs.add(id)
		}

		for (const text of prior.excludedFoldedTexts) {
			excludedFoldedTexts.add(text)
		}

		exclusionFilesRead = prior.filesRead
	}

	const resolvedAdminPath =
		options.adminDBPath === null
			? null
			: PathBuilder.from(options.adminDBPath ?? wofDatabaseRoot(dataRoot)("admin-global-priority.db"))

	const hasAdminDB = resolvedAdminPath != null && (await pathExists(resolvedAdminPath))

	using candidateDB = new DatabaseClient<Record<string, never>>(candidateDBPath, { readOnly: true })
	using adminDB = hasAdminDB ? new DatabaseClient<Record<string, never>>(resolvedAdminPath, { readOnly: true }) : null

	const cases: CorrectionEvalCase[] = []

	for (const spec of specs) {
		if (spec.targetNewClusters <= 0) continue

		const poolByID = new Map<number, CandidateScriptRow>()
		const rawLimitPerRange = Math.max(spec.targetNewClusters * 5, 10_000)

		for (const [startCode, endCode] of spec.keyRanges) {
			const startChar = String.fromCodePoint(startCode)
			const endChar = String.fromCodePoint(endCode)

			const rows: CandidateScriptRow[] = candidateDB
				.prepare(
					"SELECT c.spr_id, c.name_key, c.name, cc.code AS country_code, pc.placetype, c.name_kind, c.is_primary " +
						"FROM candidate c " +
						"JOIN country_codes cc ON cc.id = c.country_id " +
						"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
						"WHERE c.name_key >= ? AND c.name_key < ? " +
						"AND c.spr_id > 0 AND c.spr_id < ? " +
						"AND pc.placetype IN ('locality', 'region', 'county', 'localadmin', 'borough', 'neighbourhood') " +
						"AND (c.name_kind IN ('preferred', 'variant') OR c.name_kind IS NULL) " +
						"LIMIT ?"
				)
				.all(startChar, endChar, WOF_ID_CEILING, rawLimitPerRange)
				.map((raw) => ({
					spr_id: Number(raw.spr_id),
					name_key: String(raw.name_key ?? ""),
					name: typeof raw.name === "string" ? raw.name : null,
					country_code: String(raw.country_code ?? ""),
					placetype: String(raw.placetype ?? ""),
					name_kind: typeof raw.name_kind === "string" ? raw.name_kind : null,
					is_primary: typeof raw.is_primary === "number" ? raw.is_primary : null,
				}))

			for (const row of rows) {
				const sprID = Number(row.spr_id)

				if (excludedWOFIDs.has(sprID)) continue

				const country = row.country_code?.trim().toUpperCase() ?? "ZZ"

				if (!/^[A-Z]{2}$/u.test(country) || country === "ZZ") continue

				if (isForeignScriptForCountry(country, spec.script)) continue

				const existing = poolByID.get(sprID)

				if (existing == null || (row.name_kind === "preferred" && existing.name_kind !== "preferred")) {
					poolByID.set(sprID, row)
				}
			}
		}

		// Order deterministically by SHA-256 of spr_id so selection spans all letters and countries uniformly.
		const orderedCandidates = [...poolByID.values()]
			.map((row) => ({
				row,
				order: sha256Hex(`wof-expansion-v2|${spec.script}|${row.spr_id}`),
			}))
			.toSorted((left, right) => left.order.localeCompare(right.order))
			.slice(0, Math.max(spec.targetNewClusters * 2, 4000))
			.map((entry) => entry.row)

		const candidateIDs = orderedCandidates.map((row) => Number(row.spr_id))
		const presentIDs = queryPresentIntervalIDs(candidateDB, candidateIDs)
		const adminNames = queryAdminPreferredNames(adminDB, candidateIDs, [spec.script])
		const regionParentByChild = queryPrimaryRegionAncestors(candidateDB, candidateIDs)
		const uniqueParentIDs = [...new Set(regionParentByChild.values())]

		const parentScripts = spec.script === "Japanese" ? ["Japanese", "Han"] : [spec.script]
		const parentAdminNames = queryAdminPreferredNames(adminDB, uniqueParentIDs, parentScripts)

		let emittedForScript = 0

		for (const row of orderedCandidates) {
			if (emittedForScript >= spec.targetNewClusters) break

			const sprID = Number(row.spr_id)

			if (!presentIDs.has(sprID) || excludedWOFIDs.has(sprID)) continue

			const country = row.country_code.trim().toUpperCase()
			const unfoldedAdmin = adminNames.get(sprID)
			const primaryName = row.name?.trim() ?? ""
			const normalizedKey = row.name_key.normalize("NFC").trim()

			const displayPlace =
				unfoldedAdmin ??
				(isCleanNativePlaceName(primaryName, spec.script)
					? primaryName
					: isCleanNativePlaceName(normalizedKey, spec.script)
						? normalizedKey
						: null)

			if (displayPlace == null) continue

			const parentID = row.placetype !== "region" ? regionParentByChild.get(sprID) : undefined
			const parentName = parentID != null ? (parentAdminNames.get(parentID) ?? null) : null
			const cleanParent = parentName != null && parentName !== displayPlace ? parentName : null

			const input =
				cleanParent != null
					? spec.regionFirst
						? `${cleanParent} ${displayPlace}`
						: `${displayPlace}, ${cleanParent}`
					: displayPlace

			if (classifyAddressScript(input) !== spec.script) continue

			const folded = foldCorrectionInputText(input)

			if (!folded.length || excludedFoldedTexts.has(folded)) continue

			const tag = componentTagForPlacetype(row.placetype)

			const expectedComponents: ExpectedComponents = {
				[tag]: displayPlace,
				...(cleanParent != null ? { region: cleanParent } : {}),
			}

			const addressKey = canonicalCorrectionAddressKey({
				country,
				components: expectedComponents,
			})

			if (addressKey != null && excludedAddressKeys.has(addressKey)) continue

			excludedWOFIDs.add(sprID)
			excludedFoldedTexts.add(folded)

			if (addressKey != null) {
				excludedAddressKeys.add(addressKey)
			}

			const recordID = `wof:${sprID}`

			cases.push({
				caseID: `wof-script-expansion:${spec.script.toLowerCase()}:${sprID}`,
				source: "wof-script-expansion",
				input,
				country,
				script: spec.script,
				category: CorrectionCategory.Clean,
				entityGroupID: recordID,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [recordID],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents,
				addressKey,
				atlas_searchable: AtlasSearchableStatus.Searchable,
				atlasEvidence: `wof:candidate.db:spr_id=${sprID}`,
				trainingExposure: TrainingExposureStatus.Unseen,
				trainingExposureEvidence: "wof:candidate.db:excluded_span_embed_v1_and_v1_train",
				pinnedSplit: null,
				notes: `placetype=${row.placetype}; wof_zero_odbl=true`,
			})

			emittedForScript += 1
		}

		countsByScript[spec.script] = emittedForScript
	}

	cases.sort((left, right) => left.caseID.localeCompare(right.caseID))

	return {
		cases,
		summary: {
			source: "wof-script-expansion",
			path: candidateDBPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
		countsByScript,
		excludedWOFIDCount: excludedWOFIDs.size,
		exclusionFilesRead,
	}
}
