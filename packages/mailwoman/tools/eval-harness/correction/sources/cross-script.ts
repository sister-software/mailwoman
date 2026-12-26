// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Disjoint zero-ODbL `v4-cross-script` evaluation dataset builder.
 *
 * Extracts permissive WOF records indexed in `span-embed-v1-by-country-v2`
 * and adds verifiable JP and TW register hard negatives.
 * Excludes all keys and entity clusters present in prior frozen split versions.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { WOF_ID_CEILING } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { openRaBitQMetadataSidecar } from "@mailwoman/neural/rabitq"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import type { CountryRBQ1DirectoryManifest } from "#geocode/correction/learned-routing/scoped-index"
import { checkZeroODbLRankerSplitRow } from "#tools/eval-harness/correction/ranker/train"
import {
	ALL_CORRECTION_SPLITS,
	canonicalCorrectionAddressKey,
	classifyAddressScript,
	type CorrectionEvalCase,
	type CorrectionSplit,
	foldCorrectionInputText,
	parseWOFRecordKey,
} from "#tools/eval-harness/correction/schema"
import { loadNativeJPTWHardNegatives } from "#tools/eval-harness/correction/sources/cross-script/jp-tw-hard-negatives"
import {
	emitWOFAdminCrossScriptScenarios,
	type PushCrossScriptCase,
	type WOFPlaceWithAliases,
} from "#tools/eval-harness/correction/sources/cross-script/scenarios"
import type { LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

/**
 * Default prior correction split versions scanned strictly for exclusion keys.
 */
export const DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS = ["v2", "v2.1", "v3", "v3.1"] as const

/**
 * Exclusion key sets loaded from prior correction splits (`caseID`, folded text, `addressKey`, group/WOF IDs).
 */
export interface PriorCorrectionSplitExclusions {
	readonly caseIDs: Set<string>
	readonly foldedTexts: Set<string>
	readonly addressKeys: Set<string>
	readonly groupIDs: Set<string>
	readonly wofIDs: Set<number>
	readonly filesRead: string[]
	readonly rowsScanned: number
}

/**
 * Audit report verifying zero collisions between a new split set and prior split versions.
 */
export interface CrossVersionOverlapAudit {
	readonly passed: boolean
	readonly priorVersionsChecked: readonly string[]
	readonly priorFilesScanned: number
	readonly priorRowsScanned: number
	readonly caseIDCollisions: number
	readonly foldedTextCollisions: number
	readonly addressKeyCollisions: number
	readonly groupIDCollisions: number
}

interface ExclusionProjectionRow {
	readonly caseID?: string
	readonly entityGroupID?: string
	readonly linkedAliasGroupIDs?: readonly string[]
	readonly acceptableRecordIDs?: readonly string[]
	readonly input?: string
	readonly addressKey?: string | null
}

const SQLITE_IN_CHUNK = 400
const MAX_WOF_PLACE_NAME_LENGTH = 50
const NOISE_PLACE_RE = /["<>[\]{}|\\/@#$%^&*+=~`_0-9]/u

function recordWOFNumericID(target: Set<number>, raw: string | null | undefined): void {
	const parsed = parseWOFRecordKey(raw)

	if (!parsed) {
		return
	}

	const num = Number(parsed.slice("wof:".length))

	if (Number.isSafeInteger(num) && num > 0) {
		target.add(num)
	}
}

/**
 * Loads exclusion keys from every JSONL file under prior frozen split directories.
 *
 * Collects IDs, folded inputs, address keys, and cluster IDs without reading labels.
 */
export async function loadPriorCorrectionSplitExclusions(
	dataRoot: PathBuilderLike = dataRootPath(),
	priorVersions: readonly string[] = DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS
): Promise<PriorCorrectionSplitExclusions> {
	const root = PathBuilder.from(dataRoot)
	const caseIDs = new Set<string>()
	const foldedTexts = new Set<string>()
	const addressKeys = new Set<string>()
	const groupIDs = new Set<string>()
	const wofIDs = new Set<number>()
	const filesRead: string[] = []
	let rowsScanned = 0

	for (const version of priorVersions) {
		const dir = root("eval", "correction-splits", version)

		for (const split of ALL_CORRECTION_SPLITS) {
			const filePath = dir(`${split}.jsonl`)

			if (!(await pathExists(filePath))) {
				continue
			}

			filesRead.push(filePath.toString())

			for await (const row of JSONSpliterator.fromAsync<ExclusionProjectionRow>(filePath)) {
				rowsScanned += 1

				if (row.caseID) {
					caseIDs.add(row.caseID)
				}

				if (row.entityGroupID) {
					groupIDs.add(row.entityGroupID)
					recordWOFNumericID(wofIDs, row.entityGroupID)
				}

				if (row.linkedAliasGroupIDs) {
					for (const aliasID of row.linkedAliasGroupIDs) {
						groupIDs.add(aliasID)
						recordWOFNumericID(wofIDs, aliasID)
					}
				}

				if (row.acceptableRecordIDs) {
					for (const recID of row.acceptableRecordIDs) {
						recordWOFNumericID(wofIDs, recID)
					}
				}

				if (row.input) {
					const folded = foldCorrectionInputText(row.input)

					if (folded.length) {
						foldedTexts.add(folded)
					}
				}

				if (row.addressKey) {
					addressKeys.add(row.addressKey)
				}
			}
		}
	}

	return {
		caseIDs,
		foldedTexts,
		addressKeys,
		groupIDs,
		wofIDs,
		filesRead,
		rowsScanned,
	}
}

/**
 * Verifies zero collisions between newly frozen splits and all prior frozen split exclusions.
 */
export function auditCrossVersionOverlap(
	splits: Record<CorrectionSplit, readonly CorrectionEvalCase[]>,
	prior: PriorCorrectionSplitExclusions,
	priorVersions: readonly string[] = DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS
): CrossVersionOverlapAudit {
	let caseIDCollisions = 0
	let foldedTextCollisions = 0
	let addressKeyCollisions = 0
	let groupIDCollisions = 0

	for (const split of ALL_CORRECTION_SPLITS) {
		for (const item of splits[split]) {
			if (prior.caseIDs.has(item.caseID)) {
				caseIDCollisions += 1
			}

			const folded = foldCorrectionInputText(item.input)

			if (folded.length && prior.foldedTexts.has(folded)) {
				foldedTextCollisions += 1
			}

			if (item.addressKey != null && prior.addressKeys.has(item.addressKey)) {
				addressKeyCollisions += 1
			}

			if (
				prior.groupIDs.has(item.entityGroupID) ||
				item.linkedAliasGroupIDs.some((aliasID) => prior.groupIDs.has(aliasID))
			) {
				groupIDCollisions += 1
			}
		}
	}

	return {
		passed:
			caseIDCollisions === 0 && foldedTextCollisions === 0 && addressKeyCollisions === 0 && groupIDCollisions === 0,
		priorVersionsChecked: [...priorVersions],
		priorFilesScanned: prior.filesRead.length,
		priorRowsScanned: prior.rowsScanned,
		caseIDCollisions,
		foldedTextCollisions,
		addressKeyCollisions,
		groupIDCollisions,
	}
}

async function loadIndexedWOFIDsForCountries(
	rbq1Dir: PathBuilder,
	countries: readonly string[]
): Promise<Map<string, Set<number>>> {
	const result = new Map<string, Set<number>>()
	const manifestPath = rbq1Dir("manifest.json")

	if (!(await pathExists(manifestPath))) {
		return result
	}

	const manifest = await readLocalJSONFile<CountryRBQ1DirectoryManifest>(manifestPath)

	for (const cc of countries) {
		const entry = manifest.entries[cc.toUpperCase()]

		if (!entry?.sidecarFile) {
			continue
		}

		const sidecarPath = rbq1Dir(entry.sidecarFile)

		if (!(await pathExists(sidecarPath))) {
			continue
		}

		const bytes = new Uint8Array(await readLocalBuffer(sidecarPath))
		const sidecar = await openRaBitQMetadataSidecar(bytes)
		const ids = new Set<number>()

		for (const record of sidecar.records) {
			if (record.fullID.startsWith("wof:")) {
				const num = Number(record.fullID.slice("wof:".length))

				if (Number.isSafeInteger(num) && num > 0 && num < WOF_ID_CEILING) {
					ids.add(num)
				}
			}
		}

		result.set(cc.toUpperCase(), ids)
	}

	return result
}

function queryZeroODbLWOFPlacesWithAliases(params: {
	readonly adminDB: DatabaseClient<Record<string, never>>
	readonly country: string
	readonly preferredIDs: ReadonlySet<number> | null
	readonly excludedWOFIDs: ReadonlySet<number>
	readonly seed: string
	readonly limit: number
}): WOFPlaceWithAliases[] {
	const { adminDB, country, preferredIDs, excludedWOFIDs, seed, limit } = params

	const sprRows = adminDB
		.prepare(
			"SELECT id, parent_id, name, placetype, country, latitude, longitude FROM spr " +
				"WHERE country = ? AND id > 0 AND id < ? AND is_current != 0 " +
				"AND placetype IN ('locality', 'localadmin', 'borough', 'county', 'region') " +
				"LIMIT 35000"
		)
		.all(country, WOF_ID_CEILING) as Array<{
		id: number
		parent_id: number
		name: string
		placetype: string
		country: string
		latitude: number
		longitude: number
	}>

	const filtered = sprRows.filter((row) => {
		const id = Number(row.id)

		if (excludedWOFIDs.has(id)) {
			return false
		}

		const name = String(row.name ?? "").trim()

		if (name.length < 2 || name.length > MAX_WOF_PLACE_NAME_LENGTH || NOISE_PLACE_RE.test(name)) {
			return false
		}

		return true
	})

	// Prefer entities indexed in `span-embed-v1-by-country-v2` so neural retrieval can find them.
	const ordered = filtered
		.map((row) => {
			const id = Number(row.id)
			const inIndex = preferredIDs != null && preferredIDs.has(id) ? 0 : 1

			return { row, inIndex, hash: sha256Hex(`${seed}|${country}|${id}`) }
		})
		.toSorted((a, b) => a.inIndex - b.inIndex || a.hash.localeCompare(b.hash))
		.slice(0, limit)
		.map((entry) => entry.row)

	if (!ordered.length) {
		return []
	}

	const ids = ordered.map((row) => Number(row.id))
	const parentIDs = [...new Set(ordered.map((row) => Number(row.parent_id)).filter((id) => id > 0))]
	const parentNameByID = new Map<number, string>()

	for (let offset = 0; offset < parentIDs.length; offset += SQLITE_IN_CHUNK) {
		const chunk = parentIDs.slice(offset, offset + SQLITE_IN_CHUNK)
		const placeholders = chunk.map(() => "?").join(", ")

		const parents = adminDB.prepare(`SELECT id, name FROM spr WHERE id IN (${placeholders})`).all(...chunk) as Array<{
			id: number
			name: string
		}>

		for (const parent of parents) {
			const name = String(parent.name ?? "").trim()

			if (name.length && !NOISE_PLACE_RE.test(name)) {
				parentNameByID.set(Number(parent.id), name)
			}
		}
	}

	const aliasesByID = new Map<number, Array<{ name: string; language: string; script: string }>>()

	for (let offset = 0; offset < ids.length; offset += SQLITE_IN_CHUNK) {
		const chunk = ids.slice(offset, offset + SQLITE_IN_CHUNK)
		const placeholders = chunk.map(() => "?").join(", ")

		const aliasRows = adminDB
			.prepare(
				`SELECT id, name, language, script FROM names WHERE id IN (${placeholders}) ` +
					"AND source = 'wof' AND kind IN ('preferred', 'variant', 'colloquial')"
			)
			.all(...chunk) as Array<{ id: number; name: string; language: string; script: string }>

		for (const alias of aliasRows) {
			const name = String(alias.name ?? "").trim()

			if (name.length < 2 || name.length > MAX_WOF_PLACE_NAME_LENGTH || NOISE_PLACE_RE.test(name)) {
				continue
			}

			const id = Number(alias.id)
			const bucket = aliasesByID.get(id)
			const item = { name, language: String(alias.language ?? ""), script: String(alias.script ?? "") }

			if (bucket) {
				bucket.push(item)
			} else {
				aliasesByID.set(id, [item])
			}
		}
	}

	return ordered.map((row) => {
		const id = Number(row.id)

		return {
			id,
			canon: String(row.name).trim(),
			placetype: String(row.placetype).trim(),
			country: String(row.country).trim().toUpperCase(),
			lat: Number(row.latitude),
			lon: Number(row.longitude),
			parentName: parentNameByID.get(Number(row.parent_id)) ?? null,
			aliases: aliasesByID.get(id) ?? [],
		}
	})
}

/**
 * Options for {@link loadCrossScriptEvalCases}.
 */
export interface LoadCrossScriptEvalOptions {
	readonly dataRoot?: PathBuilderLike
	readonly rbq1Dir?: PathBuilderLike
	readonly seed?: string
	readonly priorVersions?: readonly string[]
	readonly priorExclusions?: PriorCorrectionSplitExclusions
	readonly jpTWHardNegativeTargetPerCountry?: number
	readonly scenarioQuota?: number
}

/**
 * Generated zero-ODbL `v4-cross-script` evaluation cases and provenance summary.
 */
export interface LoadedCrossScriptEvalResult {
	readonly cases: CorrectionEvalCase[]
	readonly priorExclusions: PriorCorrectionSplitExclusions
	readonly countsByScenario: Readonly<Record<string, number>>
	readonly countsByScript: Readonly<Record<string, number>>
	readonly jpTWHardNegativeCounts: Readonly<Record<"JP" | "TW", number>>
	readonly summaries: LoadedSourceSummary[]
}

// country-branch: Frozen 18-country sample where full runs iterate worldCountries().
const TARGET_COUNTRIES = [
	"US",
	"JP",
	"TW",
	"CN",
	"RU",
	"UA",
	"EG",
	"SA",
	"AE",
	"KR",
	"IN",
	"GB",
	"FR",
	"DE",
	"ES",
	"IT",
	"CA",
	"AU",
] as const

/**
 * Builds the disjoint zero-ODbL `v4-cross-script` case pool.
 *
 * Covers all five visitor scenarios, cross-script exonyms, and multi-edit Latin.
 * Includes clean controls and native `JP` and `TW` register hard negatives.
 */
export async function loadCrossScriptEvalCases(
	options: LoadCrossScriptEvalOptions = {}
): Promise<LoadedCrossScriptEvalResult> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const rbq1Dir = PathBuilder.from(options.rbq1Dir ?? dataRoot("models", "span-embed-v1-by-country-v2"))
	const seed = options.seed ?? "v4-cross-script-2026-12-26"
	const priorVersions = options.priorVersions ?? DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS
	const quota = options.scenarioQuota ?? 240
	const jpTWQuota = options.jpTWHardNegativeTargetPerCountry ?? 600

	const priorExclusions = options.priorExclusions ?? (await loadPriorCorrectionSplitExclusions(dataRoot, priorVersions))

	const seenCaseIDs = new Set<string>(priorExclusions.caseIDs)
	const seenFolded = new Set<string>(priorExclusions.foldedTexts)
	const seenAddressKeys = new Set<string>(priorExclusions.addressKeys)
	const seenGroups = new Set<string>(priorExclusions.groupIDs)
	const usedWOFIDs = new Set<number>(priorExclusions.wofIDs)

	const cases: CorrectionEvalCase[] = []
	const countsByScenario: Record<string, number> = {}
	const countsByScript: Record<string, number> = {}

	const pushCase: PushCrossScriptCase = (item) => {
		const folded = foldCorrectionInputText(item.input)

		if (!folded.length || seenFolded.has(folded)) {
			return false
		}

		const addressKey =
			item.addressKey !== undefined
				? item.addressKey
				: canonicalCorrectionAddressKey({
						country: item.country,
						components: item.expectedComponents,
					})

		if (addressKey != null && seenAddressKeys.has(addressKey)) {
			return false
		}

		if (seenCaseIDs.has(item.caseID) || seenGroups.has(item.entityGroupID)) {
			return false
		}

		if (item.linkedAliasGroupIDs.some((aliasID) => seenGroups.has(aliasID))) {
			return false
		}

		const fullCase: CorrectionEvalCase = {
			caseID: item.caseID,
			source: item.source,
			input: item.input,
			country: item.country,
			script: classifyAddressScript(item.input),
			category: item.category,
			entityGroupID: item.entityGroupID,
			linkedAliasGroupIDs: [...item.linkedAliasGroupIDs],
			acceptableRecordIDs: [...item.acceptableRecordIDs],
			expectAbstain: item.expectAbstain,
			acceptableFieldChanges: [...item.acceptableFieldChanges],
			expectedComponents: item.expectedComponents,
			addressKey,
			atlas_searchable: item.atlas_searchable,
			atlasEvidence: item.atlasEvidence,
			trainingExposure: item.trainingExposure,
			trainingExposureEvidence: item.trainingExposureEvidence,
			pinnedSplit: item.pinnedSplit ?? null,
			notes: item.notes,
		}

		const odblRefusal = checkZeroODbLRankerSplitRow(fullCase)

		if (odblRefusal != null) {
			throw new Error(`v4-cross-script zero-ODbL violation on ${fullCase.caseID}: ${odblRefusal}`)
		}

		seenCaseIDs.add(fullCase.caseID)
		seenFolded.add(folded)

		if (addressKey != null) {
			seenAddressKeys.add(addressKey)
		}

		seenGroups.add(fullCase.entityGroupID)

		for (const aliasID of fullCase.linkedAliasGroupIDs) {
			seenGroups.add(aliasID)
		}

		for (const recID of fullCase.acceptableRecordIDs) {
			recordWOFNumericID(usedWOFIDs, recID)
		}

		cases.push(fullCase)
		countsByScenario[item.scenario] = (countsByScenario[item.scenario] ?? 0) + 1
		countsByScript[fullCase.script] = (countsByScript[fullCase.script] ?? 0) + 1

		return true
	}

	const adminDBPath = wofDatabaseRoot(dataRoot)("admin-global-priority.db")
	const indexedByCountry = await loadIndexedWOFIDsForCountries(rbq1Dir, TARGET_COUNTRIES)
	const summaries: LoadedSourceSummary[] = []

	if (await pathExists(adminDBPath)) {
		using adminDB = new DatabaseClient<Record<string, never>>(adminDBPath.toString(), { readOnly: true })

		const loadPlaces = (cc: string, limit: number) =>
			queryZeroODbLWOFPlacesWithAliases({
				adminDB,
				country: cc,
				preferredIDs: indexedByCountry.get(cc) ?? null,
				excludedWOFIDs: usedWOFIDs,
				seed,
				limit,
			})

		emitWOFAdminCrossScriptScenarios({ loadPlaces, pushCase, quota })

		summaries.push({
			source: "wof-cross-script-admin",
			path: adminDBPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		})
	} else {
		summaries.push({
			source: "wof-cross-script-admin",
			path: adminDBPath.toString(),
			loaded: false,
			rowsLoaded: 0,
			reason: "file_absent",
		})
	}

	// Native-script JP and TW hard negatives backed by zero-ODbL national registers.
	const jpTWHardNegs = await loadNativeJPTWHardNegatives({
		dataRoot,
		targetPerCountry: jpTWQuota,
		seed: `${seed}:jp-tw-hn`,
		excludeCaseIDs: seenCaseIDs,
		excludeFoldedTexts: seenFolded,
		excludeAddressKeys: seenAddressKeys,
		excludeGroupIDs: seenGroups,
	})

	for (const hnCase of jpTWHardNegs.cases) {
		const odblRefusal = checkZeroODbLRankerSplitRow(hnCase)

		if (odblRefusal != null) {
			throw new Error(`v4-cross-script zero-ODbL violation on ${hnCase.caseID}: ${odblRefusal}`)
		}

		cases.push(hnCase)

		const scenario = `${hnCase.country.toLowerCase()}_native_hard_negative`

		countsByScenario[scenario] = (countsByScenario[scenario] ?? 0) + 1
		countsByScript[hnCase.script] = (countsByScript[hnCase.script] ?? 0) + 1
	}

	const hasJPTWRegisters = Boolean(jpTWHardNegs.cases.length)

	summaries.push({
		source: "verified-absent-jp-tw-registers",
		path: dataRoot("db", "addresses").toString(),
		loaded: hasJPTWRegisters,
		rowsLoaded: jpTWHardNegs.cases.length,
		reason: hasJPTWRegisters ? null : "no_registers_found",
	})

	cases.sort((left, right) => left.caseID.localeCompare(right.caseID))

	return {
		cases,
		priorExclusions,
		countsByScenario,
		countsByScript,
		jpTWHardNegativeCounts: jpTWHardNegs.countsByCountry,
		summaries,
	}
}
