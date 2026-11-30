// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-country accuracy of two or more models on the same held-out corpus rows.
 *
 *   The regression board holds rows for the locales the model already served, so a corpus
 *   change that adds countries shows its gains only where the board happens to hold a row.
 *   This grader reads rows that `corpus split-overlay` routed to the test split
 *   and scores every arm on the same rows.
 *   Each row is parsed with its own country as the locale hint.
 *
 *   Every arm records one outcome per row, keyed by a stable row identity, so a later
 *   step can compute paired differences between the published model and a candidate.
 *   The primary outcome is exact parse correctness (`score/exact-parse`).
 *
 *   Two diagnostics remain: a gold span counts as recovered when the parse holds its text, folded,
 *   under the same tag, and `goldRecovered` marks a row whose every gold span was recovered.
 *   `goldRecovered` permits additional predictions, so it differs from exact parse accuracy.
 */

import { type StreetSpanConvention, streetSpanConventionFor } from "@mailwoman/codex/labels/street/convention"
import { sha256File, sha256Hex } from "@mailwoman/core/crypto/hash"
import type { AddressTree } from "@mailwoman/core/decoder"
import { walkNodes } from "@mailwoman/core/decoder"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { readReleaseConfig, weightsPackageByCountry } from "@mailwoman/core/repo/release-config"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { recordIDOf, recordIDSQL } from "@mailwoman/corpus/adapters/record-id"
import { type DuckDBLimits, escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { parquetColumnNames } from "@mailwoman/corpus/parquet/readers"
import { normalizeDuckDBValue } from "@mailwoman/corpus/parquet/streams"
import { baseManifestFiles } from "@mailwoman/corpus/tools/overlay/manifest"
import { readSplitAttribute } from "@mailwoman/corpus/tools/overlay/split/attribute"
import type { RequiredGroupSkip } from "@mailwoman/corpus/utils/evaluation-groups"
import { NeuralAddressClassifier } from "@mailwoman/neural"
import { foldCaseWhitespace } from "@mailwoman/normalize/fold"
import type { PathBuilderLike } from "path-ts"

import type { BatterySpan } from "#tools/eval-harness/battery/classify"
import type { HeldoutGeocodeOutcome } from "#tools/eval-harness/heldout/per/geocode/outcome"
import { scoreExactParseUnderConvention, validateAnnotatedSpans } from "#tools/eval-harness/score/exact-parse"
import {
	createRequiredGroupsTable,
	requiredGroupSkip,
	requiredGroupSQL,
	type RequiredTrainingGroups,
} from "#tools/training/audits/required-groups"

/**
 * One held-out row, in the corpus parquet schema.
 */
export interface HeldoutRow {
	raw: string
	span_starts: number[]
	span_ends: number[]
	span_tags: string[]
	country: string | null
	source: string
	source_id: string | null
	/**
	 * The independent sampling unit the row belongs to, as {@linkcode heldoutRowGroup} keys it.
	 */
	group: string
}

/**
 * The kind of a held-out row, as {@linkcode heldoutRowKind} reads it.
 */
export type HeldoutRowKind = "gazetteer" | "address"

/**
 * What's known about whether either compared model saw a row in training.
 *
 * - `verified_unseen`: a recorded exclusion history shows neither the published model
 *   nor the candidate trained on the row.
 * - `unseen_by_candidate`: a recorded history shows the candidate didn't train on the row,
 *   while the published model did or its history isn't established.
 *   A minimum check may read such a row.
 *   A comparative check may not, because the row favors the published model.
 * - `known_overlap`: a recorded history shows at least one of them trained on the row.
 * - `unknown`: no recorded history covers the row.
 *
 * A class other than `unknown` is assigned only from a {@linkcode ProvenanceHistory}
 * entry for the row's identity.
 * Membership in the test split isn't evidence: a row moved into the test split by a
 * split repair may have been in the published model's training data.
 */
export type HeldoutProvenance = "verified_unseen" | "unseen_by_candidate" | "known_overlap" | "unknown"

/**
 * A recorded exclusion history entry for one row.
 */
export interface ProvenanceRecord {
	provenance: Exclude<HeldoutProvenance, "unknown">
	/**
	 * Where the history was recorded, such as an overlap audit's artifact path and hash.
	 */
	evidence: string
}

/**
 * Recorded exclusion history keyed by {@linkcode heldoutRowID}.
 */
export type ProvenanceHistory = ReadonlyMap<string, ProvenanceRecord>

/**
 * Available and sampled test rows for one country and row kind.
 */
export interface HeldoutCellCount {
	country: string
	kind: HeldoutRowKind
	available: number
	sampled: number
}

/**
 * One arm's outcome on one row.
 */
export interface HeldoutRowOutcome {
	rowID: string
	country: string
	source: string
	kind: HeldoutRowKind
	/**
	 * The row's {@linkcode heldoutRowGroup}, which keeps derived variants together in resampling.
	 */
	group: string
	provenance: HeldoutProvenance
	/**
	 * The weights locale package that parsed the row, under {@linkcode HELDOUT_INFERENCE_RULE}.
	 * Absent when the parse function used no weights package.
	 */
	weightsLocale?: string
	/**
	 * The predicted spans equal the annotated spans, with no missing and no additional span.
	 */
	exact: boolean
	/**
	 * The country's street span convention the row was scored under.
	 */
	streetConvention: StreetSpanConvention
	/**
	 * The `whole` convention's street join changed `exact`.
	 */
	streetJoinChanged: boolean
	missingSpans: number
	additionalSpans: number
	spans: number
	spansRecovered: number
	/**
	 * Every gold span was recovered by folded text.
	 * Additional predictions are permitted.
	 */
	goldRecovered: boolean
	/**
	 * The distinct component tags of the row's expected spans, sorted.
	 * A `withoutTags` selector reads them.
	 */
	tags: string[]
	/**
	 * The arm's geocode outcome (`heldout/per/geocode/outcome`), present only on rows the report geocoded.
	 */
	geocode?: HeldoutGeocodeOutcome
}

/**
 * One country and row kind's totals for one arm.
 */
export interface CountryScore {
	rows: number
	/**
	 * Rows whose predicted spans exactly equal the annotated spans.
	 */
	rowsExactParse: number
	/**
	 * Rows whose `exact` the `whole` street convention's join changed.
	 */
	rowsStreetJoinChanged: number
	/**
	 * Rows whose every gold span the parse recovered, permitting additional predictions.
	 * A diagnostic.
	 */
	rowsGoldRecovered: number
	spans: number
	spansRecovered: number
}

/**
 * The cell kind that holds a country's capability-probe rows, apart from its address and gazetteer cells.
 */
export const HELDOUT_CAPABILITY_CELL = "capability"

/**
 * The cell key a scored row is totaled under: `<country>/<kind>`, or `<country>/capability`
 * for a row whose source is a capability probe.
 */
export function heldoutCellKey(
	outcome: Pick<HeldoutRowOutcome, "country" | "kind" | "source">,
	capabilitySources: ReadonlySet<string>
): string {
	return `${outcome.country}/${capabilitySources.has(outcome.source) ? HELDOUT_CAPABILITY_CELL : outcome.kind}`
}

/**
 * One arm's per-row outcomes, in row order, and their totals keyed by {@linkcode heldoutCellKey}.
 */
export interface HeldoutArmResult {
	rows: HeldoutRowOutcome[]
	cells: Map<string, CountryScore>
}

/**
 * The sources whose rows are place names rather than addresses.
 *
 * A row's kind is read from its source through this table, and its country never enters.
 *
 * Who's On First sources (every `wof-` source) render place names with their admin
 * parents, such as `Wollin, Mecklenburg-Vorpommern`.
 * `geonames-features` writes `<feature>, <admin1>` rows, and `wikidata-vital-places`
 * writes landmarks, natural features, parks and sites.
 *
 * Scored together with addresses they set a country's score by the source mix
 * rather than by how the model reads addresses.
 */
export const HELDOUT_GAZETTEER_SOURCES = {
	prefixes: ["wof-"],
	sources: ["geonames-features", "wikidata-vital-places"],
} as const satisfies { prefixes: readonly string[]; sources: readonly string[] }

/**
 * Whether a row is a gazetteer surface or an address, read from its source
 * through {@linkcode HELDOUT_GAZETTEER_SOURCES}.
 */
export function heldoutRowKind(source: string): HeldoutRowKind {
	const { prefixes, sources } = HELDOUT_GAZETTEER_SOURCES

	return (sources as readonly string[]).includes(source) || prefixes.some((prefix) => source.startsWith(prefix))
		? "gazetteer"
		: "address"
}

/**
 * A DuckDB boolean expression, true when `column` names a gazetteer source.
 * It classifies as {@linkcode heldoutRowKind} does.
 */
export function gazetteerSourceSQL(column: string): string {
	const { prefixes, sources } = HELDOUT_GAZETTEER_SOURCES
	const literal = (value: string) => `'${escapeSQLString(value)}'`

	return `(${[
		...prefixes.map((prefix) => `starts_with(${column}, ${literal(prefix)})`),
		`${column} IN (${sources.map(literal).join(", ")})`,
	].join(" OR ")})`
}

/**
 * A row's stable identity: `<source>:<source_id>`, or `<source>:raw-sha256:<hex>`
 * when the row has no `source_id`.
 */
export function heldoutRowID(row: Pick<HeldoutRow, "source" | "source_id" | "raw">): string {
	return row.source_id ? `${row.source}:${row.source_id}` : `${row.source}:raw-sha256:${sha256Hex(row.raw)}`
}

/**
 * The grouping columns a held-out sample reads from every test file.
 */
export const HELDOUT_GROUP_COLUMNS = ["source_id", "base_source_id"] as const

/**
 * The independent group of one corpus row: its `base_source_id` when the row was
 * derived from a base row, else its own `source_id`.
 *
 * Either id is read up to its last `#` (`recordIDOf`), so the rendered rows of one record share its group.
 *
 * A derived row's `source_id` identifies the base row.
 * Every augmentation of it (case, typo or reorder variants) shares that key.
 * The paired bootstrap resamples these rows together.
 *
 * The key omits the source prefix.
 * A base row may sit in a different source from its derivatives.
 *
 * A recipe may identify a base with a register key such as `<register>:<csv>:<key>`.
 * A source prefix would then split groups that belong together.
 *
 * Unrelated sources with the same id string are merged into one group.
 * This widens an interval rather than narrowing it.
 *
 * Limits: the group joins only rows linked through `base_source_id`.
 * Distinct rows describing the same address from different publishers remain separate groups.
 *
 * Addresses on one street or in one small place also remain separate groups
 * unless `base_source_id` links them.
 *
 * A larger unit for that shared place or source structure needs a key the corpus doesn't yet record.
 *
 * @throws When neither column holds a non-empty string: an unreadable grouping column
 * is refused rather than defaulted to the row's own identity.
 */
export function heldoutRowGroup(row: { source_id?: unknown; base_source_id?: unknown }, rowLabel: string): string {
	const base = row.base_source_id

	if (base != null) {
		if (typeof base !== "string" || !base) {
			throw new Error(`held-out row ${rowLabel} holds an unreadable base_source_id: ${stringifyJSON(base)}`)
		}

		return recordIDOf(base)
	}

	const own = row.source_id

	if (typeof own !== "string" || !own) {
		throw new Error(
			`held-out row ${rowLabel} has no readable grouping column: base_source_id is null and source_id is ${stringifyJSON(own ?? null)}`
		)
	}

	return recordIDOf(own)
}

/**
 * Throws unless every file includes the grouping columns.
 *
 * `read_parquet(..., union_by_name = true)` fills a column a file lacks with `NULL`,
 * which would read as "not derived" on every row of that file.
 */
export async function assertGroupColumns(files: readonly string[]): Promise<void> {
	for (const file of files) {
		const columns = await parquetColumnNames(file)
		const missing = HELDOUT_GROUP_COLUMNS.filter((column) => !columns.includes(column))

		if (missing.length) {
			throw new Error(`${file} lacks the grouping column(s) ${missing.join(", ")}; refusing to sample without them`)
		}
	}
}

/**
 * The rule a held-out sample is drawn by, recorded in a dataset manifest.
 */
export interface HeldoutSamplingRule {
	/**
	 * `per-record-id-country-kind-hash-order`: one row per record, then the per-country
	 * and per-kind quota in hash order.
	 *
	 * A record is `<source>` plus the part of `source_id` before the last `#`.
	 * It replaced `per-record-country-kind-hash-order`, which read one row per whole `source_id`.
	 *
	 * `per-group-text-hash-order`: rows ordered by the sha256 of their text, then the
	 * first row of each group up to the quota, as `firstByTextHash` keeps them.
	 * The trailing-country sample draws this way.
	 *
	 * `every-row`: no sample is drawn.
	 * The dataset holds every row its sources yield, in source order, as the post-office suite does.
	 *
	 * `per-stratum-hash-order`: each country's quota split across its publisher's regions
	 * in proportion to their rows, every region given a floor, and each region's rows
	 * taken in the order of a seeded sha256 of their identity.
	 * The evaluation-only sources draw this way, and so do the capability-probe renders
	 * (`heldout/probes/build.ts`), whose strata are each leg's rendered templates.
	 *
	 * `per-group-train-pool-hash-order`: a forward reserve (`heldout/dataset/reserve`):
	 * `perCountry` groups per country and row kind from the corpus's train rows,
	 * in the order of a seeded hash of the group, and one row per record of each.
	 *
	 * The method enters the dataset version, so a change to which rows a sample reads changes the method name.
	 */
	method:
		| "per-record-id-country-kind-hash-order"
		| "per-group-text-hash-order"
		| "every-row"
		| "per-stratum-hash-order"
		| "per-group-train-pool-hash-order"
	/**
	 * Rows drawn per country and row kind, or groups for `per-group-train-pool-hash-order`.
	 */
	perCountry: number
	/**
	 * A reserve's groups drawn in each country and row kind.
	 */
	reserveGroups?: Array<{ country: string; kind: HeldoutRowKind; groups: number }>
	/**
	 * The countries a reserve was drawn from, sorted.
	 */
	reserveCountries?: string[]
	/**
	 * Mixed into the order hash; `null` orders by the raw text hash without a seed.
	 */
	seed: number | null
	/**
	 * The ordering expression, for a reader outside this module.
	 */
	order: string
	/**
	 * The dataset whose groups this sample never draws, so the two are disjoint by group and by row.
	 */
	excludes?: { datasetID: string; version: string }
	/**
	 * Further frozen collections whose groups this sample never draws: the sets a grading already read.
	 */
	excludesRead?: Array<{ datasetID: string; version: string }>
	/**
	 * Manifest file paths the sample didn't read, such as a file that lacks a grouping column.
	 */
	skippedFiles?: string[]
	/**
	 * The training receipts whose required groups the sample skipped, and the count of
	 * pool groups skipped per country (`tools/training/audits/required-groups`).
	 */
	requiredTrainingGroups?: RequiredGroupSkip
	/**
	 * The gazetteer source table the per-kind quota read ({@linkcode HELDOUT_GAZETTEER_SOURCES}).
	 *
	 * It enters the dataset version, so a change to which sources count as place names yields a new version.
	 * A manifest without it was drawn when only `wof-` sources were gazetteer rows.
	 */
	gazetteerSources?: { prefixes: readonly string[]; sources: readonly string[] }
}

/**
 * A frozen dataset whose groups a new sample mustn't draw.
 */
export interface HeldoutSampleExclusion {
	datasetID: string
	version: string
	groups: readonly string[]
}

/**
 * The ordering a sample with `seed` uses: DuckDB `hash`, then the row's identity columns
 * as a tiebreak so rows with identical text are drawn in a fixed order.
 */
export function heldoutSampleOrder(seed: number | null): string {
	const key = seed == null ? "hash(raw)" : `hash(raw, ${Math.trunc(seed).toString()})`

	return `${key}, source, source_id`
}

/**
 * Reads up to `perCountry` test-split rows per country and row kind from a corpus
 * manifest's test files, with the number of test rows available in each cell.
 *
 * The rows of each country are ordered by a hash of their text, so the same
 * corpus yields the same sample on every run.
 *
 * @param pathRoot The local directory that stands for the manifest's `/data` prefix, such as the data root.
 * @param exclusions Frozen collections whose groups are never drawn.
 * The first is the development set the sample is drawn against, recorded as `excludes`,
 * and the rest are recorded under `excludesRead`.
 */
export async function sampleHeldoutRows(
	manifestPath: PathBuilderLike,
	perCountry: number,
	pathRoot: string,
	seed: number | null = null,
	limits: DuckDBLimits = {},
	exclusions: readonly HeldoutSampleExclusion[] = [],
	skipFiles: readonly string[] = [],
	required: RequiredTrainingGroups | null = null
): Promise<{
	rows: HeldoutRow[]
	counts: HeldoutCellCount[]
	files: string[]
	rule: HeldoutSamplingRule
}> {
	const manifest = await readLocalJSONFile<{
		files: Array<{
			path: string
			split?: string
			split_attribute?: { path?: unknown; sha256?: unknown; counts?: { test?: unknown } }
		}>
	}>(manifestPath)

	const files: string[] = []
	// A file split by an attribute holds every split.
	// Only the attribute's `test` ids are read from it.
	const attributeTestIDs: Array<{ file: string; ids: string[] }> = []

	const unlisted = skipFiles.filter(
		(path) => !baseManifestFiles<(typeof manifest)["files"][number]>(manifest).some((file) => file.path === path)
	)

	if (unlisted.length) throw new Error(`${manifestPath.toString()} lists no file ${unlisted.join(", ")} to skip`)

	for (const entry of baseManifestFiles<(typeof manifest)["files"][number]>(manifest)) {
		if (skipFiles.includes(entry.path)) continue

		const file = entry.path.replace(/^\/data/u, pathRoot)

		if (entry.split === "test") {
			files.push(file)

			continue
		}

		const reference = entry.split_attribute

		if (!reference) continue

		if (typeof reference.path !== "string" || typeof reference.sha256 !== "string") {
			throw new TypeError(`${manifestPath.toString()} file ${entry.path} names an incomplete split attribute`)
		}

		const attributePath = reference.path.replace(/^\/data/u, pathRoot)
		const digest = await sha256File(attributePath)

		if (digest !== reference.sha256) {
			throw new Error(`${attributePath} has sha256 ${digest}; ${manifestPath.toString()} records ${reference.sha256}`)
		}

		const { test } = await readSplitAttribute(attributePath)

		if (!test.length) continue

		files.push(file)
		attributeTestIDs.push({ file, ids: test })
	}

	if (!files.length) throw new Error(`${manifestPath.toString()} lists no test files`)

	await assertGroupColumns(files)

	using db = await openDuckDB(limits)

	await db.run(`CREATE TEMP TABLE attribute_files (file VARCHAR)`)
	await db.run(`CREATE TEMP TABLE attribute_test (file VARCHAR, source_id VARCHAR)`)
	await db.run(`CREATE TEMP TABLE excluded_groups (k VARCHAR)`)

	const insert = async (table: string, tuples: string[]) => {
		for (let start = 0; start < tuples.length; start += 5000) {
			await db.run(`INSERT INTO ${table} VALUES ${tuples.slice(start, start + 5000).join(", ")}`)
		}
	}

	const quote = (value: string) => `'${escapeSQLString(value)}'`

	await insert(
		"attribute_files",
		attributeTestIDs.map(({ file }) => `(${quote(file)})`)
	)

	await insert(
		"attribute_test",
		attributeTestIDs.flatMap(({ file, ids }) => ids.map((id) => `(${quote(file)}, ${quote(id)})`))
	)

	await insert(
		"excluded_groups",
		[...new Set(exclusions.flatMap((exclusion) => exclusion.groups))].map((group) => `(${quote(group)})`)
	)

	// A row's identity is `<source>:<source_id>` (`heldoutRowID`).
	// Its record is the part of `source_id` before the last `#` (`recordIDOf`).
	// A test split can hold one record more than once: the same row written twice, several
	// renderings of one record under its id, or renderings whose ids differ after the `#`.
	// The sample and the available counts therefore read one row per record, the first in sample order.
	// Rows without a `source_id` are identified by their text and keep every distinct row.
	await createRequiredGroupsTable(db, required ?? { records: new Map() })

	// A row whose group (`heldoutRowGroup`) an excluded dataset holds is never drawn,
	// and neither is a row whose group a training receipt requires (`requiredGroupSQL`).
	const group = recordIDSQL("coalesce(CAST(t.base_source_id AS VARCHAR), CAST(t.source_id AS VARCHAR))")

	const pool =
		`FROM read_parquet([${files.map(quote).join(", ")}], union_by_name = true, filename = true) t ` +
		`WHERE (t.filename NOT IN (SELECT file FROM attribute_files) ` +
		`OR (t.filename, CAST(t.source_id AS VARCHAR)) IN (SELECT (file, source_id) FROM attribute_test)) ` +
		`AND ${group} NOT IN (SELECT k FROM excluded_groups)`

	const source =
		`(SELECT DISTINCT raw, span_starts, span_ends, span_tags, country, source, source_id, base_source_id ` +
		`${pool} AND NOT ${requiredGroupSQL(group)} ` +
		`QUALIFY source_id IS NULL OR row_number() OVER (PARTITION BY source, ${recordIDSQL("source_id")} ORDER BY ${heldoutSampleOrder(seed)}) = 1)`

	const skipped = required
		? requiredGroupSkip(
				required,
				new Map(
					(
						await db.runAndReadAll(
							`SELECT coalesce(t.country, 'ZZ') AS country, count(DISTINCT ${group}) AS n ${pool} ` +
								`AND ${requiredGroupSQL(group)} GROUP BY ALL`
						)
					)
						.getRowObjects()
						.map((row) => [String(row.country), Number(row.n)] as const)
				)
			)
		: null

	const gazetteer = gazetteerSourceSQL("source")

	const reader = await db.runAndReadAll(
		`SELECT raw, span_starts, span_ends, span_tags, country, source, source_id, base_source_id FROM ${source} ` +
			// Each country draws its quota of address rows and of gazetteer rows separately (`heldoutRowKind`).
			`QUALIFY row_number() OVER (PARTITION BY coalesce(country, 'ZZ'), ${gazetteer} ORDER BY ${heldoutSampleOrder(seed)}) <= ` +
			Math.trunc(perCountry).toString() +
			// Without an ORDER BY, DuckDB returns the window's rows in a run-dependent order,
			// The dataset manifest records the rows file's sha256. Unordered results would make that hash
			// differ between two freezes of one sample.
			` ORDER BY coalesce(country, 'ZZ'), ${gazetteer}, ${heldoutSampleOrder(seed)}`
	)

	const availableReader = await db.runAndReadAll(
		`SELECT coalesce(country, 'ZZ') AS country, ${gazetteer} AS gazetteer, count(*) AS n FROM ${source} GROUP BY ALL`
	)

	const spanList = (value: unknown): unknown[] => {
		const normalized = normalizeDuckDBValue(value)

		if (!Array.isArray(normalized))
			throw new TypeError(`a held-out row holds a non-list span column: ${String(normalized)}`)

		return normalized
	}

	const rows = reader.getRowObjects().map((row): HeldoutRow => ({
		group: heldoutRowGroup(row, `${String(row.source)}:${String(row.source_id)}`),
		raw: String(row.raw),
		span_starts: spanList(row.span_starts).map(Number),
		span_ends: spanList(row.span_ends).map(Number),
		span_tags: spanList(row.span_tags).map((tag) => {
			if (typeof tag !== "string")
				throw new TypeError(`a held-out row holds a non-string span tag: ${stringifyJSON(tag)}`)

			return tag
		}),
		country: row.country == null ? null : String(row.country),
		source: String(row.source),
		source_id: row.source_id == null ? null : String(row.source_id),
	}))

	const available = availableReader.getRowObjects().map((row) => ({
		country: String(row.country),
		kind: (row.gazetteer === true ? "gazetteer" : "address") as HeldoutRowKind,
		available: Number(row.n),
	}))

	const [against, ...read] = exclusions.map(({ datasetID, version }) => ({ datasetID, version }))

	const rule: HeldoutSamplingRule = {
		method: "per-record-id-country-kind-hash-order",
		perCountry: Math.trunc(perCountry),
		seed,
		order: heldoutSampleOrder(seed),
		...(against ? { excludes: against } : {}),
		...(read.length ? { excludesRead: read } : {}),
		...(skipFiles.length ? { skippedFiles: [...skipFiles].toSorted() } : {}),
		...(skipped ? { requiredTrainingGroups: skipped } : {}),
		gazetteerSources: HELDOUT_GAZETTEER_SOURCES,
	}

	return { rows, counts: countHeldoutCells(available, rows), files, rule }
}

/**
 * Joins each cell's available test-row count with the number of sampled rows in it.
 */
export function countHeldoutCells(
	available: ReadonlyArray<{
		country: string
		kind: HeldoutRowKind
		available: number
	}>,
	sampled: readonly HeldoutRow[]
): HeldoutCellCount[] {
	const counts = new Map<string, HeldoutCellCount>()

	for (const cell of available) {
		counts.set(`${cell.country}/${cell.kind}`, { ...cell, sampled: 0 })
	}

	for (const row of sampled) {
		const key = `${row.country ?? "ZZ"}/${heldoutRowKind(row.source)}`
		const cell = counts.get(key)

		if (!cell) throw new Error(`sampled row ${heldoutRowID(row)} falls in ${key}, which the availability count lacks`)

		cell.sampled++
	}

	return [...counts.values()].toSorted((a, b) => `${a.country}/${a.kind}`.localeCompare(`${b.country}/${b.kind}`))
}

/**
 * Every node of a parse as a flat span, in {@linkcode walkNodes} order.
 *
 * `end` comes from the tree node, since a node's value can differ from the raw text it spans.
 */
export function treeSpans(tree: AddressTree): BatterySpan[] {
	return [...walkNodes(tree.roots)].map((node) => [node.tag, node.start, node.end, node.value])
}

/**
 * Scores one parse of one row.
 */
export function scoreHeldoutRow(row: HeldoutRow, tree: AddressTree, history?: ProvenanceHistory): HeldoutRowOutcome {
	return scoreHeldoutSpans(row, treeSpans(tree), history)
}

/**
 * Scores one parse of one row, given every node of the parse as a flat span.
 *
 * The outcome doesn't depend on the order of `spans`, so a parse read back from a worker
 * or a cache scores as the tree it came from does.
 */
export function scoreHeldoutSpans(
	row: HeldoutRow,
	spans: readonly BatterySpan[],
	history?: ProvenanceHistory
): HeldoutRowOutcome {
	const rowID = heldoutRowID(row)
	const annotated = validateAnnotatedSpans(row, rowID)

	const exactOutcome = scoreExactParseUnderConvention(
		row.raw,
		annotated,
		spans.map(([tag, start, end]) => ({ tag, start, end })),
		streetSpanConventionFor(row.country)
	)

	const byTag = Map.groupBy(spans, ([tag]) => tag)

	let spansRecovered = 0

	for (const [i, tag] of row.span_tags.entries()) {
		const gold = foldCaseWhitespace(row.raw.slice(row.span_starts[i], row.span_ends[i]))

		if ((byTag.get(tag) ?? []).some((span) => foldCaseWhitespace(span[3]) === gold)) {
			spansRecovered++
		}
	}

	return {
		rowID,
		country: row.country ?? "ZZ",
		source: row.source,
		kind: heldoutRowKind(row.source),
		group: row.group,
		provenance: history?.get(rowID)?.provenance ?? "unknown",
		exact: exactOutcome.exact,
		streetConvention: exactOutcome.streetConvention,
		streetJoinChanged: exactOutcome.streetJoinChanged,
		missingSpans: exactOutcome.missing.length,
		additionalSpans: exactOutcome.additional.length,
		spans: row.span_tags.length,
		spansRecovered,
		goldRecovered: spansRecovered === row.span_tags.length,
		tags: [...new Set(row.span_tags)].toSorted(),
	}
}

/**
 * Scores one arm over every row, given a function that returns each row's parse as flat spans.
 *
 * A row whose source is in `capabilitySources` keeps its outcome for the capability checks.
 * The scorer totals that outcome in its country's capability cell rather than its address cell.
 *
 * A release specification identifies those sources through `capabilityProbeSources`.
 *
 * Refuses rows that share an identity, because paired outcomes are joined by identity.
 */
export async function scoreHeldoutArm(
	rows: readonly HeldoutRow[],
	parse: (row: HeldoutRow) => Promise<readonly BatterySpan[]>,
	history?: ProvenanceHistory,
	weightsLocaleFor?: (row: HeldoutRow) => string,
	capabilitySources: ReadonlySet<string> = new Set(),
	onRow?: (scored: number, total: number) => void
): Promise<HeldoutArmResult> {
	const outcomes: HeldoutRowOutcome[] = []
	const cells = new Map<string, CountryScore>()
	const seen = new Set<string>()

	for (const row of rows) {
		const outcome = scoreHeldoutSpans(row, await parse(row), history)

		onRow?.(outcomes.length + 1, rows.length)

		if (weightsLocaleFor) {
			outcome.weightsLocale = weightsLocaleFor(row)
		}

		if (seen.has(outcome.rowID)) {
			throw new Error(`two held-out rows share the identity ${outcome.rowID}`)
		}

		seen.add(outcome.rowID)
		outcomes.push(outcome)

		const key = heldoutCellKey(outcome, capabilitySources)

		const cell = cells.get(key) ?? {
			rows: 0,
			rowsExactParse: 0,
			rowsStreetJoinChanged: 0,
			rowsGoldRecovered: 0,
			spans: 0,
			spansRecovered: 0,
		}

		cell.rows++
		cell.spans += outcome.spans
		cell.spansRecovered += outcome.spansRecovered

		if (outcome.exact) {
			cell.rowsExactParse++
		}

		if (outcome.streetJoinChanged) {
			cell.rowsStreetJoinChanged++
		}

		if (outcome.goldRecovered) {
			cell.rowsGoldRecovered++
		}

		cells.set(key, cell)
	}

	return { rows: outcomes, cells }
}

/**
 * Throws unless every arm scored the same row identities in the same order.
 */
export function assertPairedArms(arms: readonly HeldoutArmResult[]): void {
	const [first, ...rest] = arms

	if (!first) throw new Error("no arms to pair")

	for (const [index, arm] of rest.entries()) {
		if (arm.rows.length !== first.rows.length) {
			throw new Error(`arm ${index + 1} scored ${arm.rows.length} rows; arm 0 scored ${first.rows.length}`)
		}

		for (const [i, outcome] of arm.rows.entries()) {
			if (outcome.rowID !== first.rows[i]!.rowID) {
				throw new Error(`arm ${index + 1} row ${i} is ${outcome.rowID}; arm 0 row ${i} is ${first.rows[i]!.rowID}`)
			}
		}
	}
}

/**
 * The rule that chooses the weights package each held-out row is parsed with,
 * recorded in every report and every release verdict.
 */
export const HELDOUT_INFERENCE_RULE =
	"served-locale-package: each row is parsed by the shipped Latin locale package whose region subtag is the " +
	"row's country (release.config.json `locales`, through weightsPackageByCountry), loaded from the arm's " +
	"weights cache; a country without a shipped package is parsed by en-us. NeuralAddressClassifier.parse runs " +
	"with postcodeRepair and the row's country as localeHint. A package whose loader reports an unfed required " +
	"channel is refused."

/**
 * The base package a country without its own shipped package is parsed with.
 *
 * It is a term of {@linkcode HELDOUT_INFERENCE_RULE}, which every report and release
 * verdict records, and the release arm reads its `model.onnx` as the graph under test.
 * It is a separate declaration from the default weights locale: a change of that default
 * leaves the registered rule, and the verdicts recorded under it, as they are.
 */
export const HELDOUT_BASE_LOCALE = "en-us"

/**
 * Returns the shipped Latin locale packages keyed by country, as production installs them.
 *
 * Only `locales` is read: the character-path families in `charWeights` are separate graphs
 * and outside the Latin graph's release requirements.
 */
export async function readHeldoutLocalePackages(): Promise<ReadonlyMap<string, string>> {
	const config = await readReleaseConfig()

	return weightsPackageByCountry({ locales: config.locales })
}

/**
 * The weights locale package a row is parsed with under {@linkcode HELDOUT_INFERENCE_RULE}.
 */
export function heldoutWeightsLocale(country: string | null, packages: ReadonlyMap<string, string>): string {
	return (country && packages.get(country.toUpperCase())) || HELDOUT_BASE_LOCALE
}

/**
 * The part of a loaded classifier the held-out scorer uses.
 */
export type HeldoutClassifier = Pick<NeuralAddressClassifier, "parse" | "unfedChannels">

/**
 * Loads one locale package from a weights cache.
 */
export type HeldoutClassifierLoader = (locale: string, cacheRoot: string) => Promise<HeldoutClassifier>

const loadFromCache: HeldoutClassifierLoader = (locale, cacheRoot) =>
	NeuralAddressClassifier.loadFromWeights({ locale, cacheRoot })

/**
 * Returns `classifier` when its loader fed every required channel.
 *
 * @throws When the loader reports an unfed required channel: a degraded configuration
 * isn't the product the requirements describe.
 */
export function assertFedClassifier<T extends Pick<HeldoutClassifier, "unfedChannels">>(
	classifier: T,
	locale: string,
	cacheRoot: string
): T {
	const [unfed, ...more] = classifier.unfedChannels

	if (unfed) {
		throw new Error(
			`refusing to score ${locale} from ${cacheRoot}: the loader reports the required ${unfed.channel} ` +
				`channel unfed for ${unfed.weightsPackage} (${unfed.detail})` +
				(more.length ? `, and ${more.map((m) => m.channel).join(", ")} as well` : "")
		)
	}

	return classifier
}

/**
 * Scores one model, loaded from a package-shaped weights cache as `mwdev_arc` takes, over every row,
 * parsing each row with the package {@linkcode HELDOUT_INFERENCE_RULE} names and recording it per row.
 *
 * @throws When a package the rows need is absent from the cache, or its loader reports an unfed
 * required channel: a degraded configuration isn't the product the requirements describe.
 */
export async function scoreHeldoutWeights(
	rows: readonly HeldoutRow[],
	cacheRoot: string,
	history?: ProvenanceHistory,
	options: {
		packages?: ReadonlyMap<string, string>
		load?: HeldoutClassifierLoader
		/**
		 * Sources totaled in a country's capability cell, as {@linkcode scoreHeldoutArm} takes them.
		 */
		capabilitySources?: ReadonlySet<string>
		/**
		 * Called after each row with the rows scored so far and the total, for progress reporting.
		 */
		onRow?: (scored: number, total: number) => void
		/**
		 * Whether each row's country is the classifier's locale hint (`row-country`)
		 * or no hint is passed (`none`, as the runtime pipeline parses).
		 *
		 * @defaultValue `"row-country"`
		 */
		localeHint?: "row-country" | "none"
	} = {}
): Promise<HeldoutArmResult> {
	const packages = options.packages ?? (await readHeldoutLocalePackages())
	const load = options.load ?? loadFromCache
	const classifiers = new Map<string, Promise<HeldoutClassifier>>()

	const classifierFor = (locale: string): Promise<HeldoutClassifier> => {
		let pending = classifiers.get(locale)

		if (!pending) {
			pending = load(locale, cacheRoot).then((classifier) => assertFedClassifier(classifier, locale, cacheRoot))

			classifiers.set(locale, pending)
		}

		return pending
	}

	const localeFor = (row: HeldoutRow) => heldoutWeightsLocale(row.country, packages)

	return scoreHeldoutArm(
		rows,
		async (row) =>
			treeSpans(
				await (
					await classifierFor(localeFor(row))
				).parse(row.raw, {
					postcodeRepair: true,
					...(row.country && options.localeHint !== "none" ? { localeHint: row.country } : {}),
				})
			),
		history,
		localeFor,
		options.capabilitySources,
		options.onRow
	)
}
