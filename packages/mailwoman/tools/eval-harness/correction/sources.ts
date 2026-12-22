// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Readers that normalize local multilingual evaluation sources under `$MAILWOMAN_DATA_ROOT`
 * and `data/eval/` into {@linkcode CorrectionEvalCase} records for split freezing and auditing.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { repoRootPath } from "@mailwoman/core/paths"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	canonicalEntityGroupFromCorpusID,
	classifyAddressScript,
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
	FieldChangeKind,
	foldCorrectionInputText,
	parseWOFRecordKey,
	RealCorrectionSplit,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import {
	DEFAULT_HARD_NEGATIVE_TARGET_COUNT,
	loadVerifiedAbsentHardNegatives,
} from "#tools/eval-harness/correction/sources/hard-negatives"
import {
	isForeignScriptForCountry,
	type LoadedSourceSummary,
	loadRepoEvalCases,
	resolveCorrectionCountryISO2,
} from "#tools/eval-harness/correction/sources/repo"
import { applyPriorV1SplitPins } from "#tools/eval-harness/correction/sources/v1-pins"
import {
	loadWOFScriptExpansionCases,
	type ScriptWOFExpansionSpec,
} from "#tools/eval-harness/correction/sources/wof-expansion"
import type { GauntletDatabase } from "#tools/eval-harness/gauntlet/schema"
import { readHeldoutDatasetRows } from "#tools/eval-harness/heldout/dataset/manifest"
import type { OverlapProvenanceFile } from "#tools/eval-harness/heldout/dataset/overlap"
import { heldoutRowID, type HeldoutRow } from "#tools/eval-harness/heldout/per/country"
import { MESSY_STREETS_COMMIT, readMessyStreetsGoldRows } from "#tools/eval-harness/messy-streets/dataset"

/**
 * Result of loading all configured local evaluation sources.
 */
export interface LoadedCorrectionSources {
	cases: CorrectionEvalCase[]
	sources: LoadedSourceSummary[]
}

function spansToComponents(
	row: Pick<HeldoutRow, "raw" | "span_starts" | "span_ends" | "span_tags">
): ExpectedComponents | null {
	if (!row.span_tags.length) return null

	const map: Record<string, string[]> = {}

	for (const [index, tag] of row.span_tags.entries()) {
		const start = row.span_starts[index]
		const end = row.span_ends[index]

		if (start == null || end == null) continue

		const slice = row.raw.slice(start, end).trim()

		if (!slice.length) continue

		const existing = map[tag]

		if (existing != null) {
			existing.push(slice)
		} else {
			map[tag] = [slice]
		}
	}

	const entries = Object.entries(map)

	if (!entries.length) return null

	const result: ExpectedComponents = {}

	for (const [tag, values] of entries) {
		result[tag] = values.length === 1 ? values[0]! : values
	}

	return result
}

function mapProvenanceToExposure(provenance: string | undefined): TrainingExposureStatus {
	if (provenance === "verified_unseen") return TrainingExposureStatus.Unseen

	if (provenance === "unseen_by_candidate") return TrainingExposureStatus.SeenInPublished

	if (provenance === "known_overlap") return TrainingExposureStatus.KnownOverlap

	return TrainingExposureStatus.Unknown
}

async function loadMessyStreetsCases(dataRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
}> {
	const goldPath = dataRoot("eval", "messy-streets", MESSY_STREETS_COMMIT, "gold.jsonl")

	if (!(await pathExists(goldPath))) {
		return {
			cases: [],
			summary: {
				source: "messy-streets",
				path: goldPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
		}
	}

	const rows = await readMessyStreetsGoldRows(goldPath)
	const uniqueByID = new Map<string, (typeof rows)[number]>()

	for (const row of rows) {
		if (!uniqueByID.has(row.id)) {
			uniqueByID.set(row.id, row)
		}
	}

	const cases: CorrectionEvalCase[] = []

	for (const row of [...uniqueByID.values()].toSorted((left, right) => left.id.localeCompare(right.id))) {
		const input = row.input.trim()

		if (!input.length) continue

		const country = resolveCorrectionCountryISO2(row.country)
		const script = classifyAddressScript(input)
		const linkedAliasGroupIDs: string[] = []

		if (row.truthGeohash10 != null && row.truthGeohash10.length) {
			linkedAliasGroupIDs.push(`geohash10:${row.truthGeohash10.toLowerCase()}`)
		}

		const category = isForeignScriptForCountry(country, script)
			? CorrectionCategory.Transliterated
			: CorrectionCategory.MixedError

		cases.push({
			caseID: `messy-streets:${row.id}`,
			source: "messy-streets",
			input,
			country,
			script,
			category,
			entityGroupID: `messy-streets:${row.id}`,
			linkedAliasGroupIDs,
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: null,
			addressKey: canonicalCorrectionAddressKey({
				country,
				geohash10: row.truthGeohash10,
			}),
			atlas_searchable: AtlasSearchableStatus.Unverified,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: row.source != null ? `messy-streets:${row.source}` : null,
		})
	}

	return {
		cases,
		summary: {
			source: "messy-streets",
			path: goldPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	}
}

function classifyGauntletCategory(row: {
	id: string
	address_kind: string
	country: string
	script: string
	expect_abstain: number | null
	expect_component_renderings: string | null
	note: string | null
}): CorrectionCategory {
	const idLower = row.id.toLowerCase()
	const kindLower = row.address_kind.toLowerCase()
	const noteLower = (row.note ?? "").toLowerCase()

	if (row.expect_abstain === 1) {
		if (
			kindLower.includes("absent") ||
			kindLower.includes("fuzzy") ||
			noteLower.includes("unmapped") ||
			noteLower.includes("coverage arrives")
		) {
			return CorrectionCategory.AbsentFromRegister
		}

		return CorrectionCategory.Ambiguous
	}

	if (row.expect_component_renderings != null || isForeignScriptForCountry(row.country, row.script)) {
		return CorrectionCategory.Transliterated
	}

	if (kindLower.includes("vague") || kindLower.includes("ambig") || kindLower.includes("collision")) {
		return CorrectionCategory.Ambiguous
	}

	if (
		idLower.includes("typo") ||
		kindLower.includes("typo") ||
		kindLower.includes("misspell") ||
		kindLower.includes("conflict")
	) {
		return CorrectionCategory.MixedError
	}

	if (
		kindLower.includes("venue") ||
		kindLower.includes("building") ||
		kindLower.includes("landmark") ||
		kindLower.includes("informal") ||
		kindLower.includes("colloquial")
	) {
		return CorrectionCategory.Colloquial
	}

	return CorrectionCategory.Clean
}

async function loadGauntletRegressionCases(dataRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
}> {
	const dbPath = dataRoot("gauntlet", "regression.db")

	if (!(await pathExists(dbPath))) {
		return {
			cases: [],
			summary: {
				source: "gauntlet-regression",
				path: dbPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
		}
	}

	using db = new DatabaseClient<GauntletDatabase>(dbPath, { readOnly: true })
	const rows = await db.selectFrom("gauntlet_case").selectAll().orderBy("id").execute()
	const cases: CorrectionEvalCase[] = []

	for (const row of rows) {
		const input = row.input.trim()

		if (!input.length) continue

		const country = resolveCorrectionCountryISO2(row.country)
		const script = classifyAddressScript(input)

		const parsedComponents =
			row.expect_components != null ? tryParsingJSON<ExpectedComponents>(row.expect_components) : null

		const wofID = parseWOFRecordKey(row.expect_place_id)
		const entityGroupID = wofID ?? `gauntlet:${row.id}`
		const acceptableRecordIDs = row.expect_place_id != null ? [row.expect_place_id] : []

		const category = classifyGauntletCategory({
			id: row.id,
			address_kind: row.address_kind,
			country,
			script,
			expect_abstain: row.expect_abstain,
			expect_component_renderings: row.expect_component_renderings,
			note: row.note,
		})

		cases.push({
			caseID: `gauntlet:${row.id}`,
			source: "gauntlet-regression",
			input,
			country,
			script,
			category,
			entityGroupID,
			linkedAliasGroupIDs: [],
			acceptableRecordIDs,
			expectAbstain: row.expect_abstain === 1,
			acceptableFieldChanges:
				row.expect_abstain === 1 ? [{ field: "record", from: input, to: null, kind: FieldChangeKind.Abstain }] : [],
			expectedComponents: parsedComponents,
			addressKey: canonicalCorrectionAddressKey({
				country,
				components: parsedComponents,
			}),
			atlas_searchable:
				category === CorrectionCategory.AbsentFromRegister
					? AtlasSearchableStatus.Absent
					: AtlasSearchableStatus.Unverified,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: `${row.address_kind}${row.bug_ref != null ? ` (${row.bug_ref})` : ""}`,
		})
	}

	return {
		cases,
		summary: {
			source: "gauntlet-regression",
			path: dbPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	}
}

interface GoldenJSONLRow {
	raw?: string
	components?: ExpectedComponents
	country?: string
	notes?: string
}

async function loadGoldenV013Cases(dataRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summaries: LoadedSourceSummary[]
}> {
	const files: Array<{ filename: string; source: string; defaultCategory: CorrectionCategory }> = [
		{ filename: "us.jsonl", source: "golden-v0.1.3-us", defaultCategory: CorrectionCategory.Clean },
		{ filename: "fr.jsonl", source: "golden-v0.1.3-fr", defaultCategory: CorrectionCategory.Clean },
		{
			filename: "adversarial.jsonl",
			source: "golden-v0.1.3-adversarial",
			defaultCategory: CorrectionCategory.Ambiguous,
		},
	]

	const cases: CorrectionEvalCase[] = []
	const summaries: LoadedSourceSummary[] = []

	for (const file of files) {
		const filePath = dataRoot("eval", "golden", "v0.1.3", file.filename)

		if (!(await pathExists(filePath))) {
			summaries.push({
				source: file.source,
				path: filePath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			})

			continue
		}

		const rows = await Array.fromAsync(JSONSpliterator.fromAsync<GoldenJSONLRow>(filePath))
		let loadedCount = 0

		for (const [index, row] of rows.entries()) {
			const input = row.raw?.trim() ?? ""

			if (!input.length) continue

			const country = resolveCorrectionCountryISO2(row.country)
			const script = classifyAddressScript(input)
			const components = row.components ?? null

			const category =
				file.defaultCategory === CorrectionCategory.Clean && isForeignScriptForCountry(country, script)
					? CorrectionCategory.Transliterated
					: file.defaultCategory

			cases.push({
				caseID: `${file.source}:${index}`,
				source: file.source,
				input,
				country,
				script,
				category,
				entityGroupID: `${file.source}:${index}`,
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: components,
				addressKey: canonicalCorrectionAddressKey({ country, components }),
				atlas_searchable: AtlasSearchableStatus.Unverified,
				atlasEvidence: null,
				trainingExposure: TrainingExposureStatus.Unknown,
				trainingExposureEvidence: null,
				pinnedSplit: null,
				notes: row.notes ?? null,
			})

			loadedCount += 1
		}

		summaries.push({
			source: file.source,
			path: filePath.toString(),
			loaded: true,
			rowsLoaded: loadedCount,
			reason: null,
		})
	}

	return { cases, summaries }
}

interface StructureHeldoutRow {
	id?: string
	klass?: string
	input?: string
	expect?: ExpectedComponents
	source?: string
	pair?: string
	cell?: string
}

function countryFromStructureRow(row: StructureHeldoutRow): string {
	if (typeof row.cell === "string") {
		const match = /\b([A-Z]{2})\|/u.exec(row.cell)

		if (match) return match[1]!
	}

	if (typeof row.id === "string") {
		const prefixMatch = /^(?:sq|cat)-([a-z]{2})-/u.exec(row.id)

		if (prefixMatch) return prefixMatch[1]!.toUpperCase()

		const leadMatch = /^([a-z]{2})-(?:latin-venue|romaji-western|us-order)-/u.exec(row.id)

		if (leadMatch) return leadMatch[1]!.toUpperCase()
	}

	if (typeof row.source === "string") {
		const osmMatch = /^osm-([a-z]{2})\b/u.exec(row.source)

		if (osmMatch) return osmMatch[1]!.toUpperCase()
	}

	return "ZZ"
}

function classifyStructureCategory(klass: string, country: string, script: string): CorrectionCategory {
	if (klass === "typo-swap-or-key" || klass === "typo-deletion") {
		return CorrectionCategory.SyntheticStress
	}

	if (klass === "stripped-query" || klass === "category-venue-pair" || klass === "relation-pair") {
		return CorrectionCategory.Colloquial
	}

	if (klass === "mx-us-order") {
		return CorrectionCategory.MixedError
	}

	if (klass === "romaji-western-order" || klass === "mixed-script-venue" || klass === "cn-district-provisional") {
		return CorrectionCategory.Transliterated
	}

	if (isForeignScriptForCountry(country, script)) {
		return CorrectionCategory.Transliterated
	}

	return CorrectionCategory.Clean
}

async function loadStructureHeldoutV2Cases(dataRoot: PathBuilder): Promise<{
	cases: CorrectionEvalCase[]
	summary: LoadedSourceSummary
}> {
	const filePath = dataRoot("eval", "structure-heldout", "v2.jsonl")

	if (!(await pathExists(filePath))) {
		return {
			cases: [],
			summary: {
				source: "structure-heldout-v2",
				path: filePath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
		}
	}

	const rows = await Array.fromAsync(JSONSpliterator.fromAsync<StructureHeldoutRow>(filePath))
	const cases: CorrectionEvalCase[] = []

	for (const [index, row] of rows.entries()) {
		const input = row.input?.trim() ?? ""

		if (!input.length) continue

		const localID = row.id ?? `${index}`
		const klass = row.klass ?? "unknown"
		const country = countryFromStructureRow(row)
		const script = classifyAddressScript(input)
		const category = classifyStructureCategory(klass, country, script)
		const wofID = parseWOFRecordKey(row.source)
		const entityGroupID = wofID ?? `structure-heldout-v2:${localID}`
		const linkedAliasGroupIDs: string[] = []

		if (typeof row.pair === "string" && row.pair.length) {
			linkedAliasGroupIDs.push(`structure-pair:${row.pair}`)
		}

		const components = row.expect ?? null

		cases.push({
			caseID: `structure-heldout-v2:${localID}`,
			source: "structure-heldout-v2",
			input,
			country,
			script,
			category,
			entityGroupID,
			linkedAliasGroupIDs,
			acceptableRecordIDs: wofID != null ? [wofID] : [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: components,
			addressKey: canonicalCorrectionAddressKey({ country, components }),
			atlas_searchable: AtlasSearchableStatus.Unverified,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: `klass=${klass}${row.source != null ? `; source=${row.source}` : ""}`,
		})
	}

	return {
		cases,
		summary: {
			source: "structure-heldout-v2",
			path: filePath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	}
}

interface HeldoutCollectionSourceSpec {
	name: string
	manifestFilename: string
	provenanceFilename: string | null
	pinnedSplit: RealCorrectionSplit | null
}

const DEFAULT_HELDOUT_COLLECTIONS: readonly HeldoutCollectionSourceSpec[] = [
	{
		name: "heldout-dev-v0.8.18.v4",
		manifestFilename: "heldout-dev-v0.8.18.v4.json",
		provenanceFilename: null,
		pinnedSplit: null,
	},
	{
		name: "heldout-confirm-v0.8.18.v3",
		manifestFilename: "heldout-confirm-v0.8.18.v3.json",
		provenanceFilename: null,
		pinnedSplit: RealCorrectionSplit.Confirm,
	},
	{
		name: "heldout-confirm-v0.8.24",
		manifestFilename: "heldout-confirm-v0.8.24.json",
		provenanceFilename: null,
		pinnedSplit: RealCorrectionSplit.Confirm,
	},
	{
		name: "heldout-confirm-v0.9.5",
		manifestFilename: "heldout-confirm-v0.9.5.json",
		provenanceFilename: "heldout-confirm-v0.9.5.provenance-v095.json",
		pinnedSplit: RealCorrectionSplit.Confirm,
	},
	{
		name: "heldout-confirm-v0.9.5-us",
		manifestFilename: "heldout-confirm-v0.9.5-us.json",
		provenanceFilename: "heldout-confirm-v0.9.5-us.provenance-v095.json",
		pinnedSplit: RealCorrectionSplit.Confirm,
	},
	{
		name: "heldout-confirm-v0.9.5-in-nhp",
		manifestFilename: "heldout-confirm-v0.9.5-in-nhp.json",
		provenanceFilename: "heldout-confirm-v0.9.5-in-nhp.provenance-v095.json",
		pinnedSplit: RealCorrectionSplit.Confirm,
	},
]

async function loadHeldoutCollectionCases(
	dataRoot: PathBuilder,
	spec: HeldoutCollectionSourceSpec
): Promise<{ cases: CorrectionEvalCase[]; summary: LoadedSourceSummary }> {
	const manifestPath = dataRoot("corpus", "heldout", spec.manifestFilename)

	if (!(await pathExists(manifestPath))) {
		return {
			cases: [],
			summary: {
				source: spec.name,
				path: manifestPath.toString(),
				loaded: false,
				rowsLoaded: 0,
				reason: "file_absent",
			},
		}
	}

	const { manifest, rows } = await readHeldoutDatasetRows(manifestPath)
	let provenanceRows: OverlapProvenanceFile["rows"] | null = null
	let provenanceAuditSHA: string | null = null

	if (spec.provenanceFilename != null) {
		const provPath = dataRoot("corpus", "heldout", spec.provenanceFilename)

		if (await pathExists(provPath)) {
			const provFile = await readLocalJSONFile<OverlapProvenanceFile>(provPath)

			provenanceRows = provFile.rows
			provenanceAuditSHA = provFile.auditSHA256
		}
	}

	const cases: CorrectionEvalCase[] = []

	for (const row of rows) {
		const input = row.raw.trim()

		if (!input.length) continue

		const rowID = heldoutRowID(row)
		const country = resolveCorrectionCountryISO2(row.country)
		const script = classifyAddressScript(input)
		const components = spansToComponents(row)
		const groupBase = row.group || row.source_id || rowID
		const entityGroupID = canonicalEntityGroupFromCorpusID(row.source, groupBase)
		const wofID = parseWOFRecordKey(groupBase) ?? parseWOFRecordKey(entityGroupID)

		const linkedAliasGroupIDs: string[] = []

		if (row.group && row.group !== entityGroupID) {
			linkedAliasGroupIDs.push(`corpus-group:${row.group}`)
		}

		const category = isForeignScriptForCountry(country, script)
			? CorrectionCategory.Transliterated
			: CorrectionCategory.Clean

		const provRecord = provenanceRows?.[rowID]
		const trainingExposure = mapProvenanceToExposure(provRecord?.provenance)

		const trainingExposureEvidence =
			provRecord != null
				? provRecord.evidence
				: provenanceAuditSHA != null
					? `provenance-audit:${provenanceAuditSHA}:unlisted`
					: null

		cases.push({
			caseID: `${spec.name}:${rowID}`,
			source: spec.name,
			input,
			country,
			script,
			category,
			entityGroupID,
			linkedAliasGroupIDs,
			acceptableRecordIDs: wofID != null ? [wofID] : [],
			expectAbstain: false,
			acceptableFieldChanges: [],
			expectedComponents: components,
			addressKey: canonicalCorrectionAddressKey({ country, components }),
			atlas_searchable: AtlasSearchableStatus.Unverified,
			atlasEvidence: null,
			trainingExposure,
			trainingExposureEvidence,
			pinnedSplit: spec.pinnedSplit,
			notes: `dataset=${manifest.datasetID}@${manifest.version}; origin=${row.source}`,
		})
	}

	return {
		cases,
		summary: {
			source: spec.name,
			path: manifestPath.toString(),
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	}
}

/**
 * Loads all available local evaluation sources under `dataRoot` and `repoRoot`.
 */
export async function loadLocalCorrectionSources(
	options: {
		dataRoot?: PathBuilderLike
		repoRoot?: PathBuilderLike
		includeHeldoutCollections?: boolean
		includeHardNegatives?: boolean
		hardNegativeTargetCount?: number
		includeWOFScriptExpansion?: boolean
		wofExpansionSpecs?: readonly ScriptWOFExpansionSpec[]
		preserveV1SplitPins?: boolean
	} = {}
): Promise<LoadedCorrectionSources> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const repoRoot = PathBuilder.from(options.repoRoot ?? repoRootPath())
	const includeHeldout = options.includeHeldoutCollections ?? true
	const includeHardNegatives = options.includeHardNegatives ?? true
	const includeWOFExpansion = options.includeWOFScriptExpansion ?? true
	const preserveV1Pins = options.preserveV1SplitPins ?? true

	const [messy, gauntlet, golden, structure, repoEval] = await Promise.all([
		loadMessyStreetsCases(dataRoot),
		loadGauntletRegressionCases(dataRoot),
		loadGoldenV013Cases(dataRoot),
		loadStructureHeldoutV2Cases(dataRoot),
		loadRepoEvalCases(repoRoot),
	])

	let baseCases: CorrectionEvalCase[] = [
		...messy.cases,
		...gauntlet.cases,
		...golden.cases,
		...structure.cases,
		...repoEval.cases,
	]

	const sources: LoadedSourceSummary[] = [
		messy.summary,
		gauntlet.summary,
		...golden.summaries,
		structure.summary,
		...repoEval.summaries,
	]

	if (includeHeldout) {
		for (const spec of DEFAULT_HELDOUT_COLLECTIONS) {
			const collection = await loadHeldoutCollectionCases(dataRoot, spec)

			baseCases.push(...collection.cases)
			sources.push(collection.summary)
		}
	}

	if (preserveV1Pins) {
		baseCases = await applyPriorV1SplitPins(dataRoot, baseCases)
	}

	const existingWOFIDs = new Set<number>()
	const existingFoldedTexts = new Set<string>()
	const existingAddressKeys = new Set<string>()

	const recordExisting = (item: CorrectionEvalCase) => {
		const folded = foldCorrectionInputText(item.input)

		if (folded.length) {
			existingFoldedTexts.add(folded)
		}

		if (item.addressKey != null) {
			existingAddressKeys.add(item.addressKey)
		}

		for (const ref of [item.entityGroupID, ...item.linkedAliasGroupIDs, ...item.acceptableRecordIDs]) {
			const wof = parseWOFRecordKey(ref)

			if (wof != null) {
				const num = Number(wof.slice("wof:".length))

				if (Number.isSafeInteger(num) && num > 0) {
					existingWOFIDs.add(num)
				}
			}
		}
	}

	for (const item of baseCases) {
		recordExisting(item)
	}

	const cases: CorrectionEvalCase[] = [...baseCases]

	if (includeWOFExpansion) {
		const expanded = await loadWOFScriptExpansionCases({
			dataRoot,
			...(options.wofExpansionSpecs != null ? { specs: options.wofExpansionSpecs } : {}),
			excludeWOFIDs: existingWOFIDs,
			excludeFoldedTexts: existingFoldedTexts,
			excludeAddressKeys: existingAddressKeys,
		})

		for (const item of expanded.cases) {
			recordExisting(item)
			cases.push(item)
		}

		sources.push(expanded.summary)
	}

	if (includeHardNegatives) {
		const hardNegatives = await loadVerifiedAbsentHardNegatives({
			dataRoot,
			targetCount: options.hardNegativeTargetCount ?? DEFAULT_HARD_NEGATIVE_TARGET_COUNT,
			excludeFoldedTexts: existingFoldedTexts,
			excludeAddressKeys: existingAddressKeys,
		})

		cases.push(...hardNegatives.cases)
		sources.push(hardNegatives.summary)
	}

	return { cases, sources }
}
