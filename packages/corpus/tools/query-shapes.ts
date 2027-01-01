// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Queries corpus Parquet rows matching an ordered component-label sequence.
 *
 *   Each query reads a corpus `MANIFEST.json`, applies file-level splits, split attributes and
 *   manifest deletions through existing corpus readers, and scans Parquet files with bounded
 *   DuckDB connections. Results describe corpus availability rather than training exposure.
 */

import { COMPONENT_TAGS, type ComponentTag } from "@mailwoman/codex/component"
import { orderedShapeOf } from "@mailwoman/core/decoder"
import { type DisposableDuckDB, type DuckDBLimits, escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import { recordIDOf } from "#adapters/record-id"
import { type CorpusDeletion, deletionTargets, readDeletionIDs } from "#overlay/deletions"
import { baseManifestFiles, localManifestFilePath } from "#overlay/manifest"
import { readSplitAttribute } from "#overlay/split/attribute"
import type { SplitName } from "#utils/split"

/**
 * Default maximum number of matching rows returned by a shape query.
 */
export const DEFAULT_SHAPE_QUERY_LIMIT = 20

/**
 * Supported matching modes for ordered component-label queries.
 */
export const SHAPE_QUERY_MODES = ["exact", "contains"] as const

/**
 * Mode selecting exact or contiguous subsequence matching for an ordered component-label query.
 */
export type ShapeQueryMode = (typeof SHAPE_QUERY_MODES)[number]

/**
 * Supported split filters for a corpus shape query.
 */
export const SHAPE_QUERY_SPLITS = ["train", "val", "test", "all"] as const

/**
 * Split filter selecting one corpus split or all three splits.
 */
export type ShapeQuerySplitFilter = (typeof SHAPE_QUERY_SPLITS)[number]

const CANONICAL_TAG_SET: ReadonlySet<string> = new Set(COMPONENT_TAGS)
const MAX_UNREADABLE_SAMPLES = 10

const REQUIRED_PARQUET_COLUMNS = [
	"raw",
	"span_tags",
	"span_starts",
	"span_ends",
	"country",
	"source",
	"source_id",
] as const

const MISSING_FIELDS_SQL =
	"(raw IS NULL OR span_tags IS NULL OR span_starts IS NULL OR span_ends IS NULL " +
	"OR country IS NULL OR source IS NULL OR source_id IS NULL)"

const INVALID_SPANS_SQL =
	"(len(span_starts) != len(span_tags) OR len(span_ends) != len(span_tags) OR " +
	"coalesce(list_bool_or([span_starts[i] IS NULL OR span_ends[i] IS NULL OR span_tags[i] IS NULL " +
	"OR span_starts[i] < 0 OR span_ends[i] < span_starts[i] OR span_ends[i] > strlen(raw) " +
	"FOR i IN range(1, len(span_tags) + 1)]), false))"

interface ManifestFileEntry {
	path: string
	source?: string
	split?: unknown
	split_attribute?: { path?: unknown }
}

interface CorpusManifestDocument {
	corpus_version?: unknown
	deletions?: CorpusDeletion[]
	files?: unknown
}

interface PreparedFile {
	file: ManifestFileEntry
	localPath: string
	fileSplit: SplitName | null
	valIDs: readonly string[]
	testIDs: readonly string[]
}

/**
 * One labeled component span extracted from a corpus row in UTF-16 code units.
 */
export interface ShapeQuerySpan {
	tag: string
	start: number
	end: number
	text: string
}

/**
 * One corpus row returned by an ordered-shape query.
 */
export interface ShapeQueryRow {
	raw: string
	span_tags: string[]
	spans: ShapeQuerySpan[]
	shape: string
	country: string
	source: string
	source_id: string
	record_id: string
	split: SplitName
	locale: string | null
	surface: string | null
	file: string
}

/**
 * Unreadable rows observed inside scanned corpus files.
 */
export interface ShapeQueryUnreadableSummary {
	missing_fields: number
	invalid_spans: number
	total: number
	samples: Array<{ file: string; row_number: number; reason: string }>
}

/**
 * Manifest and file scope inspected by a shape query.
 */
export interface ShapeQueryScope {
	manifest: string
	corpus_version: string | null
	files_listed: number
	files_skipped_by_split: number
	files_skipped_by_source: number
	files_eligible: number
	files_scanned: number
	files_unscanned: number
	rows_scanned: number
	rows_excluded_by_deletions: number
	rows_excluded_by_split: number
}

/**
 * Options for {@linkcode queryCorpusShapes}.
 */
export interface ShapeQueryOptions {
	/**
	 * Ordered component-label sequence to match.
	 */
	shape: string | readonly ComponentTag[]
	/**
	 * Whether `span_tags` equals `shape` (`exact`) or holds `shape` contiguously (`contains`).
	 *
	 * @defaultValue `"exact"`
	 */
	mode?: ShapeQueryMode
	/**
	 * Corpus split to query.
	 *
	 * @defaultValue `"train"`
	 */
	split?: ShapeQuerySplitFilter
	/**
	 * Optional ISO 3166-1 alpha-2 country filter (normalized to uppercase).
	 */
	country?: string
	/**
	 * Optional corpus source identifier filter.
	 */
	source?: string
	/**
	 * Maximum number of matching rows to return.
	 *
	 * @defaultValue {@linkcode DEFAULT_SHAPE_QUERY_LIMIT}
	 */
	limit?: number
	/**
	 * Deterministic integer seed for uniform random sampling across all eligible files.
	 *
	 * When omitted, rows return in manifest order and scanning stops once truncation is proven.
	 */
	seed?: number
	/**
	 * Optional cap on eligible manifest files scanned, for bounded diagnostic probes.
	 */
	limitFiles?: number
	/**
	 * DuckDB memory, thread and spill limits.
	 */
	limits?: DuckDBLimits
}

/**
 * Structured result returned by {@linkcode queryCorpusShapes}.
 */
export interface ShapeQueryResult {
	/**
	 * Marks this result as corpus availability from a manifest rather than training-run exposure.
	 */
	availability_scope: "corpus_manifest"
	query: {
		shape: ComponentTag[]
		formatted_shape: string
		mode: ShapeQueryMode
		split: ShapeQuerySplitFilter
		country: string | null
		source: string | null
		limit: number
		seed: number | null
		limit_files: number | null
	}
	selection: {
		order: "manifest" | "seeded_sample"
		seed: number | null
		limit: number
		returned_rows: number
		/**
		 * Exact matching-row count when every eligible file was scanned.
		 *
		 * Holds `null` when scanning stopped early so a partial count never stands for the total.
		 */
		total_matching_rows: number | null
		matched_in_scanned_files: number
		truncated: boolean
	}
	scope: ShapeQueryScope
	unreadable: ShapeQueryUnreadableSummary
	elapsed_ms: number
	rows: ShapeQueryRow[]
}

/**
 * Parses and validates an ordered sequence of canonical `ComponentTag` labels.
 *
 * Repeated labels are preserved in input order.
 *
 * @throws When the sequence is empty or contains any tag outside {@linkcode COMPONENT_TAGS}.
 */
export function parseOrderedShape(input: string | readonly string[]): ComponentTag[] {
	const rawTags = typeof input === "string" ? extractDelimited(input, ",") : input.map((tag) => tag.trim())

	if (!rawTags.length) {
		throw new Error("ordered shape must list at least one ComponentTag")
	}

	const unknown = rawTags.filter((tag) => !CANONICAL_TAG_SET.has(tag))

	if (unknown.length) {
		const distinctUnknown = [...new Set(unknown)]

		throw new Error(
			`unknown ComponentTag(s): ${distinctUnknown.map((tag) => stringifyJSON(tag)).join(", ")}. ` +
				`Valid tags: ${COMPONENT_TAGS.join(", ")}`
		)
	}

	return rawTags as ComponentTag[]
}

function sqlLiteral(value: string): string {
	return `'${escapeSQLString(value)}'`
}

function sqlTagArray(tags: readonly ComponentTag[]): string {
	return `[${tags.map(sqlLiteral).join(", ")}]`
}

function shapeMatchPredicateSQL(shape: readonly ComponentTag[], mode: ShapeQueryMode): string {
	const targetList = sqlTagArray(shape)

	if (mode === "exact") {
		return `span_tags = ${targetList}`
	}

	const delimitedNeedle = sqlLiteral(`|${shape.join("|")}|`)
	const length = shape.length

	// Pre-filter with a delimited substring search, then confirm contiguous subsequence equality.
	// The list comparison prevents a corrupted tag holding `|` from causing a false positive.
	return (
		`(strpos('|' || array_to_string(span_tags, '|') || '|', ${delimitedNeedle}) > 0 ` +
		`AND len(span_tags) >= ${length} ` +
		`AND coalesce(list_bool_or([list_slice(span_tags, i, i + ${length - 1}) = ${targetList} ` +
		`FOR i IN range(1, greatest(1, len(span_tags) - ${length} + 2))]), false))`
	)
}

function matchesOrderedShape(
	spanTags: readonly string[],
	shape: readonly ComponentTag[],
	mode: ShapeQueryMode
): boolean {
	if (mode === "exact") {
		return spanTags.length === shape.length && shape.every((tag, index) => spanTags[index] === tag)
	}

	if (spanTags.length < shape.length) return false

	for (let offset = 0; offset <= spanTags.length - shape.length; offset++) {
		let matched = true

		for (let index = 0; index < shape.length; index++) {
			if (spanTags[offset + index] !== shape[index]) {
				matched = false

				break
			}
		}

		if (matched) return true
	}

	return false
}

async function replaceTempIDs(db: DisposableDuckDB, table: string, ids: Iterable<string>): Promise<void> {
	await db.run(`DELETE FROM ${table}`)

	const appender = await db.createAppender(table)

	for (const id of ids) {
		appender.appendVarchar(id)
		appender.endRow()
	}

	appender.closeSync()
}

async function loadDeletionIDsForFile(
	file: ManifestFileEntry,
	deletions: readonly CorpusDeletion[],
	sidecarCache: Map<string, ReadonlySet<string>>,
	limits?: DuckDBLimits
): Promise<Set<string>> {
	const excluded = new Set<string>()

	for (const deletion of deletions) {
		if (!deletionTargets(deletion.target, file)) continue

		let ids: Iterable<string>

		if (deletion.source_ids) {
			ids = deletion.source_ids
		} else if (deletion.source_ids_file) {
			const localPath = localManifestFilePath(deletion.source_ids_file.path)
			let cached = sidecarCache.get(localPath)

			if (!cached) {
				if (!(await pathExists(localPath))) {
					throw new Error(
						`manifest deletion ${deletion.issue} references missing sidecar ${localPath} (${deletion.source_ids_file.path})`
					)
				}

				cached = await readDeletionIDs(localPath, limits)
				sidecarCache.set(localPath, cached)
			}

			ids = cached
		} else {
			throw new Error(`manifest deletion ${deletion.issue} lists neither source_ids nor source_ids_file`)
		}

		for (const id of ids) {
			excluded.add(id)
		}
	}

	return excluded
}

function validatePositiveIntegerOption(name: string, value: number): number {
	if (!Number.isSafeInteger(value) || value < 1) {
		throw new RangeError(`${name} must be a positive integer; received ${value}`)
	}

	return value
}

function validateChoice<T extends string>(name: string, value: string, allowed: readonly T[]): T {
	if (!(allowed as readonly string[]).includes(value)) {
		throw new Error(`invalid ${name} ${stringifyJSON(value)}; expected one of ${allowed.join(", ")}`)
	}

	return value as T
}

function buildRowAndValidateUTF16(
	candidate: Readonly<Record<string, unknown>>,
	manifestFilePath: string,
	shape: readonly ComponentTag[],
	mode: ShapeQueryMode
): { row: ShapeQueryRow } | { invalidReason: string } {
	const raw = String(candidate["raw"])
	const tags = (candidate["span_tags"] as string[]) ?? []
	const starts = ((candidate["span_starts"] as Array<number | string>) ?? []).map(Number)
	const ends = ((candidate["span_ends"] as Array<number | string>) ?? []).map(Number)

	if (starts.length !== tags.length || ends.length !== tags.length) {
		return {
			invalidReason: `non-parallel span arrays (tags=${tags.length}, starts=${starts.length}, ends=${ends.length})`,
		}
	}

	const spans: ShapeQuerySpan[] = []

	for (let index = 0; index < tags.length; index++) {
		const start = starts[index]!
		const end = ends[index]!
		const tag = tags[index]!

		if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > raw.length) {
			return {
				invalidReason: `span[${index}] (${tag}) has out-of-bounds UTF-16 offsets [${start}, ${end}) for raw length ${raw.length}`,
			}
		}

		spans.push({ tag, start, end, text: raw.slice(start, end) })
	}

	if (!matchesOrderedShape(tags, shape, mode)) {
		return { invalidReason: "ordered span_tags failed post-query verification" }
	}

	const sourceID = String(candidate["source_id"])

	return {
		row: {
			raw,
			span_tags: [...tags],
			spans,
			shape: orderedShapeOf(tags) ?? "",
			country: String(candidate["country"]),
			source: String(candidate["source"]),
			source_id: sourceID,
			record_id: recordIDOf(sourceID),
			split: candidate["resolved_split"] as SplitName,
			locale: candidate["locale"] != null ? String(candidate["locale"]) : null,
			surface: candidate["surface"] != null ? String(candidate["surface"]) : null,
			file: manifestFilePath,
		},
	}
}

interface SampledCandidate {
	sampleKey: string
	fileIndex: number
	rowNumber: number
	row: ShapeQueryRow
}

interface FileCountSummary {
	deleted_rows: number | string
	missing_fields_rows: number | string
	excluded_by_split_rows: number | string
	invalid_spans_rows: number | string
	scanned_rows: number | string
	matched_rows: number | string
}

async function prepareEligibleFiles(
	manifestPath: string,
	listedFiles: readonly ManifestFileEntry[],
	splitFilter: ShapeQuerySplitFilter,
	sourceFilter: string | null
): Promise<{
	eligibleFiles: PreparedFile[]
	filesSkippedBySplit: number
	filesSkippedBySource: number
}> {
	let filesSkippedBySplit = 0
	let filesSkippedBySource = 0
	const eligibleFiles: PreparedFile[] = []

	for (const file of listedFiles) {
		const split = file.split
		const attrPath = file.split_attribute?.path
		const hasFileSplit = split === "train" || split === "val" || split === "test"
		const hasSplitAttribute = typeof attrPath === "string" && attrPath.length > 0

		if (!hasFileSplit && !hasSplitAttribute) {
			throw new Error(`${manifestPath} lists ${file.path} with neither a split nor a split attribute`)
		}

		if (sourceFilter != null && typeof file.source === "string" && file.source !== sourceFilter) {
			filesSkippedBySource++

			continue
		}

		if (hasFileSplit) {
			if (splitFilter !== "all" && split !== splitFilter) {
				filesSkippedBySplit++

				continue
			}

			eligibleFiles.push({
				file,
				localPath: localManifestFilePath(file.path),
				fileSplit: split,
				valIDs: [],
				testIDs: [],
			})

			continue
		}

		const localAttrPath = localManifestFilePath(attrPath as string)

		if (!(await pathExists(localAttrPath))) {
			throw new Error(`split attribute file is missing: ${localAttrPath} (listed in ${manifestPath} for ${file.path})`)
		}

		const attribute = await readSplitAttribute(localAttrPath)

		if (splitFilter === "val" && !attribute.val.length) {
			filesSkippedBySplit++

			continue
		}

		if (splitFilter === "test" && !attribute.test.length) {
			filesSkippedBySplit++

			continue
		}

		eligibleFiles.push({
			file,
			localPath: localManifestFilePath(file.path),
			fileSplit: null,
			valIDs: attribute.val,
			testIDs: attribute.test,
		})
	}

	return { eligibleFiles, filesSkippedBySplit, filesSkippedBySource }
}

async function resolveFileSplitSQL(
	db: DisposableDuckDB,
	entry: PreparedFile,
	splitFilter: ShapeQuerySplitFilter
): Promise<{ inSplitSQL: string; resolvedSplitSQL: string }> {
	if (entry.fileSplit != null) {
		return { inSplitSQL: "true", resolvedSplitSQL: `'${entry.fileSplit}'` }
	}

	if (splitFilter === "val") {
		await replaceTempIDs(db, "val_ids", entry.valIDs)

		return { inSplitSQL: "source_id IN (SELECT id FROM val_ids)", resolvedSplitSQL: "'val'" }
	}

	if (splitFilter === "test") {
		await replaceTempIDs(db, "test_ids", entry.testIDs)

		return { inSplitSQL: "source_id IN (SELECT id FROM test_ids)", resolvedSplitSQL: "'test'" }
	}

	if (splitFilter === "train") {
		const heldOut = new Set([...entry.valIDs, ...entry.testIDs])

		if (heldOut.size) {
			await replaceTempIDs(db, "val_ids", heldOut)

			return { inSplitSQL: "source_id NOT IN (SELECT id FROM val_ids)", resolvedSplitSQL: "'train'" }
		}

		return { inSplitSQL: "true", resolvedSplitSQL: "'train'" }
	}

	if (entry.valIDs.length) {
		await replaceTempIDs(db, "val_ids", entry.valIDs)
	}

	if (entry.testIDs.length) {
		await replaceTempIDs(db, "test_ids", entry.testIDs)
	}

	const valBranch = entry.valIDs.length ? "WHEN source_id IN (SELECT id FROM val_ids) THEN 'val'" : ""
	const testBranch = entry.testIDs.length ? "WHEN source_id IN (SELECT id FROM test_ids) THEN 'test'" : ""

	return {
		inSplitSQL: "true",
		resolvedSplitSQL: valBranch || testBranch ? `CASE ${valBranch} ${testBranch} ELSE 'train' END` : "'train'",
	}
}

async function collectUnreadableSamples(
	db: DisposableDuckDB,
	parquetRead: string,
	manifestFilePath: string,
	isDeletedSQL: string,
	inSplitSQL: string,
	remainingSamples: number
): Promise<Array<{ file: string; row_number: number; reason: string }>> {
	const sampleRows = (
		await db.runAndReadAll(
			`SELECT file_row_number, CASE WHEN ${MISSING_FIELDS_SQL} THEN 'missing required field' ` +
				`ELSE 'invalid or non-parallel span offsets' END AS reason FROM ${parquetRead} ` +
				`WHERE NOT (${isDeletedSQL}) AND (${MISSING_FIELDS_SQL} OR ((${inSplitSQL}) AND ${INVALID_SPANS_SQL})) ` +
				`ORDER BY file_row_number ASC LIMIT ${remainingSamples}`
		)
	).getRowObjectsJson() as Array<{ file_row_number: number | string; reason: string }>

	return sampleRows.map((sampleRow) => ({
		file: manifestFilePath,
		row_number: Number(sampleRow.file_row_number),
		reason: String(sampleRow.reason),
	}))
}

function compareSampledCandidates(a: SampledCandidate, b: SampledCandidate): number {
	return a.sampleKey.localeCompare(b.sampleKey) || a.fileIndex - b.fileIndex || a.rowNumber - b.rowNumber
}

interface ScanState {
	manifestRows: ShapeQueryRow[]
	sampledCandidates: SampledCandidate[]
	filesScanned: number
	rowsScanned: number
	rowsExcludedByDeletions: number
	rowsExcludedBySplit: number
	matchedInScannedFiles: number
	missingFieldsCount: number
	invalidSpansCount: number
	unreadableSamples: Array<{ file: string; row_number: number; reason: string }>
}

function recordUTF16Rejection(state: ScanState, manifestFilePath: string, rowNumber: number, reason: string): void {
	state.invalidSpansCount++
	state.matchedInScannedFiles = Math.max(0, state.matchedInScannedFiles - 1)

	if (state.unreadableSamples.length < MAX_UNREADABLE_SAMPLES) {
		state.unreadableSamples.push({ file: manifestFilePath, row_number: rowNumber, reason })
	}
}

interface CandidateFetchSpec {
	parquetRead: string
	baseWhere: string
	resolvedSplitSQL: string
	localeExpr: string
	surfaceExpr: string
	limit: number
	seed: number | null
	manifestFilePath: string
}

async function fetchCandidates(
	db: DisposableDuckDB,
	spec: CandidateFetchSpec
): Promise<Array<Record<string, unknown>>> {
	const sampleKeyColumn =
		spec.seed != null
			? `md5(concat_ws(chr(0), ${sqlLiteral(String(spec.seed))}, ${sqlLiteral(spec.manifestFilePath)}, CAST(file_row_number AS VARCHAR), source_id)) AS sample_key,`
			: ""

	const orderBy = spec.seed != null ? "sample_key ASC, file_row_number ASC" : "file_row_number ASC"

	const reader = await db.runAndReadAll(
		`SELECT file_row_number, ${sampleKeyColumn} raw, span_tags, span_starts, span_ends, ` +
			`country, source, source_id, ${spec.resolvedSplitSQL} AS resolved_split, ` +
			`${spec.localeExpr} AS locale, ${spec.surfaceExpr} AS surface ` +
			`FROM ${spec.parquetRead} WHERE ${spec.baseWhere} ORDER BY ${orderBy} LIMIT ${spec.limit}`
	)

	return reader.getRowObjectsJson() as Array<Record<string, unknown>>
}

/**
 * Queries corpus rows matching an ordered component-label sequence from a corpus manifest.
 *
 * Reads file-level splits, split attributes and manifest deletions through existing corpus readers.
 * Throws on unknown tags, invalid options, missing files, missing split metadata or missing columns.
 */
export async function queryCorpusShapes(manifestPath: string, options: ShapeQueryOptions): Promise<ShapeQueryResult> {
	const startedAt = Date.now()
	const shape = parseOrderedShape(options.shape)
	const mode = validateChoice("mode", options.mode ?? "exact", SHAPE_QUERY_MODES)
	const splitFilter = validateChoice("split", options.split ?? "train", SHAPE_QUERY_SPLITS)
	const limit = validatePositiveIntegerOption("limit", options.limit ?? DEFAULT_SHAPE_QUERY_LIMIT)
	const seed = options.seed ?? null

	if (seed != null && !Number.isSafeInteger(seed)) {
		throw new RangeError(`seed must be a safe integer; received ${seed}`)
	}

	const limitFiles = options.limitFiles != null ? validatePositiveIntegerOption("limitFiles", options.limitFiles) : null
	const countryFilter = options.country != null ? options.country.trim().toUpperCase() : null

	if (countryFilter === "") {
		throw new Error("country filter cannot be empty")
	}

	const sourceFilter = options.source != null ? options.source.trim() : null

	if (sourceFilter === "") {
		throw new Error("source filter cannot be empty")
	}

	if (!(await pathExists(manifestPath))) {
		throw new Error(`corpus manifest does not exist: ${manifestPath}`)
	}

	const manifest = await readLocalJSONFile<CorpusManifestDocument>(manifestPath)
	const listedFiles = baseManifestFiles<ManifestFileEntry>(manifest)
	const deletions = manifest.deletions ?? []
	const corpusVersion = typeof manifest.corpus_version === "string" ? manifest.corpus_version : null

	const { eligibleFiles, filesSkippedBySplit, filesSkippedBySource } = await prepareEligibleFiles(
		manifestPath,
		listedFiles,
		splitFilter,
		sourceFilter
	)

	const matchPredicate = shapeMatchPredicateSQL(shape, mode)
	const countryPredicate = countryFilter != null ? `country = ${sqlLiteral(countryFilter)}` : "true"
	const sourcePredicate = sourceFilter != null ? `source = ${sqlLiteral(sourceFilter)}` : "true"
	const filterMatchSQL = `(${countryPredicate}) AND (${sourcePredicate})`

	using db = await openDuckDB(options.limits)

	await db.run("CREATE TEMP TABLE deleted_ids (id VARCHAR)")
	await db.run("CREATE TEMP TABLE val_ids (id VARCHAR)")
	await db.run("CREATE TEMP TABLE test_ids (id VARCHAR)")

	const deletionSidecarCache = new Map<string, ReadonlySet<string>>()

	const state: ScanState = {
		manifestRows: [],
		sampledCandidates: [],
		filesScanned: 0,
		rowsScanned: 0,
		rowsExcludedByDeletions: 0,
		rowsExcludedBySplit: 0,
		matchedInScannedFiles: 0,
		missingFieldsCount: 0,
		invalidSpansCount: 0,
		unreadableSamples: [],
	}

	let stoppedEarly = false
	const maxFilesToScan = limitFiles != null ? Math.min(limitFiles, eligibleFiles.length) : eligibleFiles.length

	for (let fileIndex = 0; fileIndex < maxFilesToScan; fileIndex++) {
		const entry = eligibleFiles[fileIndex]!

		if (!(await pathExists(entry.localPath))) {
			throw new Error(
				`corpus parquet file is missing: ${entry.localPath} (listed in ${manifestPath} as ${entry.file.path})`
			)
		}

		const parquetRead = `read_parquet(${sqlLiteral(entry.localPath)}, file_row_number = true)`

		const described = (
			await db.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet(${sqlLiteral(entry.localPath)})`)
		).getRowObjectsJson() as Array<{ column_name: string }>

		const columnNames = new Set(described.map((column) => String(column.column_name)))
		const missingColumns = REQUIRED_PARQUET_COLUMNS.filter((column) => !columnNames.has(column))

		if (missingColumns.length) {
			throw new Error(`${entry.localPath} is missing required corpus column(s): ${missingColumns.join(", ")}`)
		}

		const localeExpr = columnNames.has("locale") ? "locale" : "CAST(NULL AS VARCHAR)"
		const surfaceExpr = columnNames.has("surface") ? "surface" : "CAST(NULL AS VARCHAR)"

		const deletedIDs = await loadDeletionIDsForFile(entry.file, deletions, deletionSidecarCache, options.limits)

		if (deletedIDs.size) {
			await replaceTempIDs(db, "deleted_ids", deletedIDs)
		}

		const { inSplitSQL, resolvedSplitSQL } = await resolveFileSplitSQL(db, entry, splitFilter)

		const isDeletedSQL = deletedIDs.size
			? "(source_id IS NOT NULL AND source_id IN (SELECT id FROM deleted_ids))"
			: "false"

		const counts = (
			await db.runAndReadAll(
				`WITH classified AS (SELECT ${isDeletedSQL} AS is_deleted, ${MISSING_FIELDS_SQL} AS is_missing, ` +
					`(${inSplitSQL}) AS in_split, ` +
					`CASE WHEN ${MISSING_FIELDS_SQL} THEN false ELSE ${INVALID_SPANS_SQL} END AS is_invalid_spans, ` +
					`CASE WHEN ${MISSING_FIELDS_SQL} THEN false ELSE (${filterMatchSQL}) END AS passes_filters, ` +
					`CASE WHEN ${MISSING_FIELDS_SQL} THEN false ELSE (${matchPredicate}) END AS matches_shape ` +
					`FROM ${parquetRead}) SELECT ` +
					`count(*) FILTER (WHERE is_deleted)::BIGINT AS deleted_rows, ` +
					`count(*) FILTER (WHERE NOT is_deleted AND is_missing)::BIGINT AS missing_fields_rows, ` +
					`count(*) FILTER (WHERE NOT is_deleted AND NOT is_missing AND NOT in_split)::BIGINT AS excluded_by_split_rows, ` +
					`count(*) FILTER (WHERE NOT is_deleted AND NOT is_missing AND in_split AND is_invalid_spans)::BIGINT AS invalid_spans_rows, ` +
					`count(*) FILTER (WHERE NOT is_deleted AND NOT is_missing AND in_split AND NOT is_invalid_spans AND passes_filters)::BIGINT AS scanned_rows, ` +
					`count(*) FILTER (WHERE NOT is_deleted AND NOT is_missing AND in_split AND NOT is_invalid_spans AND passes_filters AND matches_shape)::BIGINT AS matched_rows ` +
					`FROM classified`
			)
		).getRowObjectsJson()[0] as FileCountSummary | undefined

		const fileMissing = Number(counts?.missing_fields_rows ?? 0)
		const fileInvalidSpans = Number(counts?.invalid_spans_rows ?? 0)
		const fileMatched = Number(counts?.matched_rows ?? 0)

		state.filesScanned++
		state.rowsExcludedByDeletions += Number(counts?.deleted_rows ?? 0)
		state.missingFieldsCount += fileMissing
		state.rowsExcludedBySplit += Number(counts?.excluded_by_split_rows ?? 0)
		state.invalidSpansCount += fileInvalidSpans
		state.rowsScanned += Number(counts?.scanned_rows ?? 0)
		state.matchedInScannedFiles += fileMatched

		if ((fileMissing > 0 || fileInvalidSpans > 0) && state.unreadableSamples.length < MAX_UNREADABLE_SAMPLES) {
			const samples = await collectUnreadableSamples(
				db,
				parquetRead,
				entry.file.path,
				isDeletedSQL,
				inSplitSQL,
				MAX_UNREADABLE_SAMPLES - state.unreadableSamples.length
			)

			state.unreadableSamples.push(...samples)
		}

		if (fileMatched <= 0) continue

		const baseWhere =
			`NOT (${isDeletedSQL}) AND NOT (${MISSING_FIELDS_SQL}) AND (${inSplitSQL}) ` +
			`AND NOT (${INVALID_SPANS_SQL}) AND (${filterMatchSQL}) AND (${matchPredicate})`

		const fetchLimit = seed == null ? limit - state.manifestRows.length : limit

		if (fetchLimit > 0) {
			const candidates = await fetchCandidates(db, {
				parquetRead,
				baseWhere,
				resolvedSplitSQL,
				localeExpr,
				surfaceExpr,
				limit: fetchLimit,
				seed,
				manifestFilePath: entry.file.path,
			})

			for (const candidate of candidates) {
				const built = buildRowAndValidateUTF16(candidate, entry.file.path, shape, mode)

				if ("invalidReason" in built) {
					recordUTF16Rejection(state, entry.file.path, Number(candidate["file_row_number"]), built.invalidReason)

					continue
				}

				if (seed == null) {
					state.manifestRows.push(built.row)
				} else {
					state.sampledCandidates.push({
						sampleKey: String(candidate["sample_key"] ?? ""),
						fileIndex,
						rowNumber: Number(candidate["file_row_number"]),
						row: built.row,
					})
				}
			}
		}

		if (seed == null && state.manifestRows.length >= limit && state.matchedInScannedFiles > limit) {
			stoppedEarly = fileIndex + 1 < maxFilesToScan

			break
		}

		if (seed != null && state.sampledCandidates.length > limit) {
			state.sampledCandidates.sort(compareSampledCandidates)
			state.sampledCandidates = state.sampledCandidates.slice(0, limit)
		}
	}

	if (seed != null) {
		state.sampledCandidates.sort(compareSampledCandidates)
	}

	const rows = seed != null ? state.sampledCandidates.map((item) => item.row) : state.manifestRows
	const filesUnscanned = eligibleFiles.length - state.filesScanned
	const scannedAllEligible = filesUnscanned === 0 && !stoppedEarly
	const truncated = state.matchedInScannedFiles > rows.length || !scannedAllEligible

	return {
		availability_scope: "corpus_manifest",
		query: {
			shape,
			formatted_shape: orderedShapeOf(shape) ?? "",
			mode,
			split: splitFilter,
			country: countryFilter,
			source: sourceFilter,
			limit,
			seed,
			limit_files: limitFiles,
		},
		selection: {
			order: seed != null ? "seeded_sample" : "manifest",
			seed,
			limit,
			returned_rows: rows.length,
			total_matching_rows: scannedAllEligible ? state.matchedInScannedFiles : null,
			matched_in_scanned_files: state.matchedInScannedFiles,
			truncated,
		},
		scope: {
			manifest: manifestPath,
			corpus_version: corpusVersion,
			files_listed: listedFiles.length,
			files_skipped_by_split: filesSkippedBySplit,
			files_skipped_by_source: filesSkippedBySource,
			files_eligible: eligibleFiles.length,
			files_scanned: state.filesScanned,
			files_unscanned: filesUnscanned,
			rows_scanned: state.rowsScanned,
			rows_excluded_by_deletions: state.rowsExcludedByDeletions,
			rows_excluded_by_split: state.rowsExcludedBySplit,
		},
		unreadable: {
			missing_fields: state.missingFieldsCount,
			invalid_spans: state.invalidSpansCount,
			total: state.missingFieldsCount + state.invalidSpansCount,
			samples: state.unreadableSamples,
		},
		elapsed_ms: Date.now() - startedAt,
		rows,
	}
}

/**
 * Formats a {@linkcode ShapeQueryResult} as human-readable text for terminal inspection.
 */
export function formatShapeQueryResult(result: ShapeQueryResult): string {
	const lines: string[] = []
	const version = result.scope.corpus_version ?? "unknown"

	lines.push(`Corpus availability (not training exposure) · corpus ${version} · manifest ${result.scope.manifest}`)

	const filters = [
		`mode=${result.query.mode}`,
		`split=${result.query.split}`,
		...(result.query.country != null ? [`country=${result.query.country}`] : []),
		...(result.query.source != null ? [`source=${result.query.source}`] : []),
		`limit=${result.query.limit}`,
		result.selection.order === "seeded_sample"
			? `order=seeded_sample(seed=${result.selection.seed})`
			: "order=manifest",
	]

	lines.push(`Query: ${result.query.formatted_shape} (${filters.join(", ")})`)

	const populationSummary =
		result.selection.total_matching_rows != null
			? `${result.selection.returned_rows} of ${result.selection.total_matching_rows} matching rows`
			: `${result.selection.returned_rows} rows returned (${result.selection.matched_in_scanned_files} matched in scanned files; total matching population unmeasured because ${result.scope.files_unscanned} eligible file(s) were not scanned)`

	lines.push(`Selection: ${populationSummary} · truncated=${result.selection.truncated} · ${result.elapsed_ms} ms`)

	lines.push(
		`Scope: scanned ${result.scope.files_scanned}/${result.scope.files_eligible} eligible files ` +
			`(listed ${result.scope.files_listed}, skipped split=${result.scope.files_skipped_by_split}, ` +
			`source=${result.scope.files_skipped_by_source}); rows_scanned=${result.scope.rows_scanned}, ` +
			`excluded_split=${result.scope.rows_excluded_by_split}, excluded_deletions=${result.scope.rows_excluded_by_deletions}`
	)

	if (result.unreadable.total > 0) {
		lines.push(
			`Unreadable rows: ${result.unreadable.total} ` +
				`(missing_fields=${result.unreadable.missing_fields}, invalid_spans=${result.unreadable.invalid_spans})`
		)

		for (const sample of result.unreadable.samples) {
			lines.push(`  unreadable ${sample.file}#${sample.row_number}: ${sample.reason}`)
		}
	}

	if (!result.rows.length) {
		lines.push("(no matching rows)")

		return lines.join("\n")
	}

	lines.push("")

	for (const [index, row] of result.rows.entries()) {
		const idNote = row.record_id === row.source_id ? row.source_id : `${row.source_id} (record ${row.record_id})`

		lines.push(`${index + 1}. [${row.country} · ${row.source} · ${row.split} · ${idNote}] ${row.raw}`)

		const spanParts = row.spans.map((span) => `${span.tag}[${span.start}:${span.end}]=${stringifyJSON(span.text)}`)

		lines.push(`   shape: ${row.shape}`)
		lines.push(`   spans: ${spanParts.join("  ")}`)
	}

	return lines.join("\n")
}
