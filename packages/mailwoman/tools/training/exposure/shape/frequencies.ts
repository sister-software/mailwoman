// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Reads ordered component-label shape frequencies from realized training exposure artifacts and corpus
 *   train-split availability.
 *
 *   An ordered shape is the sequence of `ComponentTag` labels written in order across a row, joined by ` -> `
 *   (`SHAPE_SEPARATOR`). Training exposure counts consumed row presentations across contiguous step segments. Corpus
 *   availability counts train-split rows on disk after split attribution and manifest deletions, before mixture
 *   weighting, repetition, or training-time augmentation.
 */

import { COMPONENT_TAGS } from "@mailwoman/codex/component"
import { SHAPE_SEPARATOR } from "@mailwoman/core/decoder"
import { readLocalJSONFile, sortedGlob, tryReadLocalJSONFile } from "@mailwoman/core/fs/readers"
import { isFile } from "@mailwoman/core/fs/readers/stat"
import { countInto } from "@mailwoman/core/math/stats"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { type DuckDBLimits, escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import type { CorpusDeletion } from "@mailwoman/corpus/tools/overlay/deletions"
import { baseManifestFiles } from "@mailwoman/corpus/tools/overlay/manifest"
import {
	readSupportIndexRecord,
	stageTrainRows,
	supportIndexDirectoryFor,
	type TrainManifestFile,
} from "@mailwoman/corpus/tools/support-index"
import { basename, dirname, join, resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

const REALIZED_ROWS_SCHEMA = "mailwoman.realized-rows/v1"
const SHAPE_COUNTS_SCHEMA = "mailwoman.exposure-shapes/v1"
const MERGE_EVERY_FILES = 25

const CANONICAL_TAGS: ReadonlySet<string> = new Set<string>(COMPONENT_TAGS)

/**
 * Which training-exposure artifact files a reader consumes from a run directory.
 */
export const RealizedExposureSourceMode = {
	Auto: "auto",
	Shapes: "shapes",
	Rows: "rows",
} as const

export type RealizedExposureSourceMode = (typeof RealizedExposureSourceMode)[keyof typeof RealizedExposureSourceMode]

interface RealizedRowsDescriptionFile {
	schema: string
	rows: string
	row_count: number
	label_set: string
	inputs: {
		output_dir: string
		corpus_dir: string
		counted_from_step: string
		counted_to_step: string
	}
}

interface RealizedStreamRow {
	raw?: string | null
	country?: string | null
	source?: string | null
	source_id?: string | null
	span_tags?: unknown
}

interface ExposureShapesCheckpointFile {
	schema: string
	counted_from_step: number
	counted_to_step: number
	row_count: number
	shapes: Record<string, number>
}

interface TrainingRecordFile {
	run_id?: string
	license_branch?: string
	resolved_config_sha256?: string
	corpus_manifest_sha256?: string
}

interface CorpusRecordFile {
	corpus_dir?: string
	corpus_version?: string
	manifest_sha256?: string
}

interface TrainingCompleteFile {
	step?: number
	final_checkpoint?: string
}

/**
 * One contiguous step segment read from a training run directory.
 */
interface RealizedExposureSegment {
	countedFromStep: number
	countedToStep: number
	rowCount: number
	artifactFile: string
	descriptionFile: string | null
}

/**
 * Breakdown of rows that couldn't be assigned to a valid country and canonical ordered shape.
 */
export interface UnreadableShapeRows {
	total: number
	missingCountry: number
	missingOrEmptySpans: number
	unknownTags: number
	unkeyedRows: number
}

/**
 * Measurement status for unique address records inside consumed training rows.
 */
export type UniqueAddressMeasurement =
	| {
			status: "measured"
			distinctSourceIDs: number
			rowsWithSourceID: number
			rowsWithoutSourceID: number
	  }
	| {
			status: "unavailable"
			reason: string
	  }

/**
 * Combined realized training exposure across every contiguous segment of a run.
 */
export interface RealizedShapeCounts {
	runDir: string
	runName: string
	runID: string | null
	labelSet: string | null
	corpusDir: string | null
	corpusVersion: string | null
	corpusManifestSHA256: string | null
	resolvedConfigSHA256: string | null
	sourceKind: "exposure-shapes" | "realized-rows"
	coveredFromStep: number
	coveredToStep: number
	expectedFinalStep: number | null
	segmentCount: number
	segments: RealizedExposureSegment[]
	consumedRows: number
	rowsByCountry: Map<string, number>
	unreadable: UnreadableShapeRows
	uniqueAddresses: UniqueAddressMeasurement
	/**
	 * Consumed rows per country (`ISO2`), then ordered shape (`tag -> tag`).
	 */
	byCountry: Map<string, Map<string, number>>
}

interface ReadRealizedShapeCountsOptions {
	mode?: RealizedExposureSourceMode
	expectedStartStep?: number
	expectedFinalStep?: number
}

/**
 * Corpus train-split ordered shape availability, read from `support-index/shapes.parquet` or `MANIFEST.json`.
 */
export interface CorpusShapeAvailability {
	sourceKind: "support-index" | "manifest-train-split"
	corpusVersion: string | null
	manifestPath: string
	artifactPath: string
	takenAt: string | null
	filesListed: number
	filesRead: number
	filesHeldOut: number
	deletionsApplied: number | null
	trainRows: number
	rowsByCountry: Map<string, number>
	unreadable: UnreadableShapeRows
	/**
	 * Train-split rows per country (`ISO2`), then ordered shape (`tag -> tag`).
	 */
	byCountry: Map<string, Map<string, number>>
}

interface ReadCorpusShapeAvailabilityOptions {
	manifestPath?: string
	supportIndexDir?: string
	limits?: DuckDBLimits
	log?: (line: string) => void
}

function emptyUnreadable(): UnreadableShapeRows {
	return {
		total: 0,
		missingCountry: 0,
		missingOrEmptySpans: 0,
		unknownTags: 0,
		unkeyedRows: 0,
	}
}

function addUnreadable(
	target: UnreadableShapeRows,
	kind: keyof Omit<UnreadableShapeRows, "total">,
	count: number
): void {
	if (count <= 0) return

	target[kind] += count
	target.total += count
}

function normalizeCountryCode(raw: unknown): string | null {
	if (typeof raw !== "string") return null

	const trimmed = raw.trim().toUpperCase()

	return trimmed.length ? trimmed : null
}

/**
 * Validates and formats an ordered tag sequence as `<tag> -> <tag>`.
 *
 * Returns an error kind when spans are missing, empty, or contain unknown tags.
 */
function canonicalizeTags(tags: unknown): { shape: string } | { error: "missingOrEmptySpans" | "unknownTags" } {
	if (!Array.isArray(tags) || !tags.length) {
		return { error: "missingOrEmptySpans" }
	}

	const normalized: string[] = []

	for (const tag of tags) {
		if (typeof tag !== "string" || !CANONICAL_TAGS.has(tag)) {
			return { error: "unknownTags" }
		}

		normalized.push(tag)
	}

	return { shape: normalized.join(SHAPE_SEPARATOR) }
}

function recordCountryShapeCount(
	byCountry: Map<string, Map<string, number>>,
	country: string,
	shape: string,
	rows: number
): void {
	if (rows <= 0) return

	let shapes = byCountry.get(country)

	if (!shapes) {
		shapes = new Map()
		byCountry.set(country, shapes)
	}

	countInto(shapes, shape, rows)
}

function parseIntegerStep(value: unknown, label: string): number {
	const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN

	if (!Number.isInteger(parsed) || parsed < 0) {
		throw new Error(`${label}: expected a non-negative integer step, received ${stringifyJSON(value)}`)
	}

	return parsed
}

function parseNonNegativeInteger(value: unknown, label: string): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
		throw new Error(`${label}: expected a non-negative integer count, received ${stringifyJSON(value)}`)
	}

	return value
}

/**
 * Verifies contiguous segment step coverage with zero gaps or overlaps.
 */
function validateContiguousSegments<T extends { countedFromStep: number; countedToStep: number; artifactFile: string }>(
	segments: readonly T[],
	expectedStartStep: number,
	expectedFinalStep: number | null,
	sourceLabel: string
): T[] {
	if (!segments.length) {
		throw new Error(`${sourceLabel}: no realized training exposure segments found`)
	}

	const sorted = [...segments].toSorted(
		(left, right) => left.countedFromStep - right.countedFromStep || left.countedToStep - right.countedToStep
	)

	for (const segment of sorted) {
		if (segment.countedToStep <= segment.countedFromStep) {
			throw new Error(
				`${sourceLabel}: segment ${segment.artifactFile} has non-positive step range ` +
					`[${segment.countedFromStep}, ${segment.countedToStep}]`
			)
		}
	}

	const first = sorted[0]!

	if (first.countedFromStep !== expectedStartStep) {
		throw new Error(
			`${sourceLabel}: missing leading segment [${expectedStartStep}, ${first.countedFromStep}); ` +
				`first recorded segment starts at step ${first.countedFromStep} (${first.artifactFile})`
		)
	}

	for (let index = 1; index < sorted.length; index++) {
		const previous = sorted[index - 1]!
		const current = sorted[index]!

		if (current.countedFromStep < previous.countedToStep) {
			throw new Error(
				`${sourceLabel}: overlapping segments [${previous.countedFromStep}, ${previous.countedToStep}] ` +
					`(${previous.artifactFile}) and [${current.countedFromStep}, ${current.countedToStep}] (${current.artifactFile})`
			)
		}

		if (current.countedFromStep > previous.countedToStep) {
			throw new Error(
				`${sourceLabel}: missing segment covering steps [${previous.countedToStep}, ${current.countedFromStep}) ` +
					`between ${previous.artifactFile} and ${current.artifactFile}`
			)
		}
	}

	const last = sorted.at(-1)!

	if (expectedFinalStep != null && last.countedToStep !== expectedFinalStep) {
		throw new Error(
			`${sourceLabel}: recorded segments end at step ${last.countedToStep} (${last.artifactFile}), ` +
				`expected final step ${expectedFinalStep}`
		)
	}

	return sorted
}

interface ParsedRowsDescription {
	countedFromStep: number
	countedToStep: number
	rowCount: number
	labelSet: string
	corpusDir: string
	rowsPath: string
	artifactFile: string
	descriptionFile: string
}

async function readRowsDescriptions(runDir: string): Promise<ParsedRowsDescription[]> {
	const paths = await sortedGlob(runDir, "exposure-realized-from-*.rows.json")
	const descriptions: ParsedRowsDescription[] = []

	for (const filePath of paths) {
		const raw = await readLocalJSONFile<RealizedRowsDescriptionFile>(filePath)

		if (raw.schema !== REALIZED_ROWS_SCHEMA) {
			throw new Error(`${filePath}: schema ${stringifyJSON(raw.schema)}, expected ${REALIZED_ROWS_SCHEMA}`)
		}

		const countedFromStep = parseIntegerStep(raw.inputs?.counted_from_step, `${filePath} counted_from_step`)
		const countedToStep = parseIntegerStep(raw.inputs?.counted_to_step, `${filePath} counted_to_step`)
		const rowCount = parseNonNegativeInteger(raw.row_count, `${filePath} row_count`)

		descriptions.push({
			countedFromStep,
			countedToStep,
			rowCount,
			labelSet: raw.label_set,
			corpusDir: raw.inputs.corpus_dir,
			rowsPath: join(dirname(filePath), raw.rows).toString(),
			artifactFile: raw.rows,
			descriptionFile: basename(filePath),
		})
	}

	return descriptions
}

interface ParsedShapeCheckpoint {
	countedFromStep: number
	countedToStep: number
	rowCount: number
	shapes: Record<string, number>
	artifactFile: string
	filePath: string
}

async function readTerminalShapeCheckpoints(runDir: string): Promise<ParsedShapeCheckpoint[]> {
	const paths = await sortedGlob(runDir, "exposure-shapes-*.json")
	const terminalByStart = new Map<number, ParsedShapeCheckpoint>()

	for (const filePath of paths) {
		const raw = await readLocalJSONFile<ExposureShapesCheckpointFile>(filePath)

		if (raw.schema !== SHAPE_COUNTS_SCHEMA) {
			throw new Error(`${filePath}: schema ${stringifyJSON(raw.schema)}, expected ${SHAPE_COUNTS_SCHEMA}`)
		}

		const countedFromStep = parseIntegerStep(raw.counted_from_step, `${filePath} counted_from_step`)
		const countedToStep = parseIntegerStep(raw.counted_to_step, `${filePath} counted_to_step`)
		const rowCount = parseNonNegativeInteger(raw.row_count, `${filePath} row_count`)

		if (raw.shapes == null || typeof raw.shapes !== "object" || Array.isArray(raw.shapes)) {
			throw new Error(`${filePath}: missing shapes object`)
		}

		const candidate: ParsedShapeCheckpoint = {
			countedFromStep,
			countedToStep,
			rowCount,
			shapes: raw.shapes,
			artifactFile: basename(filePath),
			filePath,
		}

		const existing = terminalByStart.get(countedFromStep)

		if (!existing) {
			terminalByStart.set(countedFromStep, candidate)
		} else if (candidate.countedToStep === existing.countedToStep) {
			throw new Error(
				`${runDir}: duplicate shape checkpoint files for [${countedFromStep}, ${countedToStep}]: ` +
					`${existing.artifactFile} and ${candidate.artifactFile}`
			)
		} else if (candidate.countedToStep > existing.countedToStep) {
			terminalByStart.set(countedFromStep, candidate)
		}
	}

	return [...terminalByStart.values()]
}

function crossCheckRowsDescriptions(
	runDir: string,
	shapeSegments: readonly ParsedShapeCheckpoint[],
	rowDescriptions: readonly ParsedRowsDescription[]
): void {
	if (!rowDescriptions.length) return

	const sortedRows = [...rowDescriptions].toSorted((left, right) => left.countedFromStep - right.countedFromStep)

	if (sortedRows.length !== shapeSegments.length) {
		throw new Error(
			`${runDir}: found ${shapeSegments.length} exposure-shapes segment(s) but ` +
				`${sortedRows.length} exposure-realized-from-*.rows.json description(s)`
		)
	}

	for (let index = 0; index < shapeSegments.length; index++) {
		const shapeSeg = shapeSegments[index]!
		const rowSeg = sortedRows[index]!

		if (
			shapeSeg.countedFromStep !== rowSeg.countedFromStep ||
			shapeSeg.countedToStep !== rowSeg.countedToStep ||
			shapeSeg.rowCount !== rowSeg.rowCount
		) {
			throw new Error(
				`${runDir}: segment mismatch between ${shapeSeg.artifactFile} ` +
					`([${shapeSeg.countedFromStep}, ${shapeSeg.countedToStep}], ${shapeSeg.rowCount} rows) and ` +
					`${rowSeg.descriptionFile} ([${rowSeg.countedFromStep}, ${rowSeg.countedToStep}], ${rowSeg.rowCount} rows)`
			)
		}
	}
}

/**
 * Reads and combines realized training exposure segments from `runDir`.
 *
 * Validates step continuity, row-count totals, and canonical component labels.
 */
export async function readRealizedShapeCounts(
	runDir: string,
	options: ReadRealizedShapeCountsOptions = {}
): Promise<RealizedShapeCounts> {
	const mode = options.mode ?? RealizedExposureSourceMode.Auto
	const expectedStartStep = options.expectedStartStep ?? 0
	const trainingRecord = await tryReadLocalJSONFile<TrainingRecordFile>(resolvePath(runDir, "TRAINING.json"))
	const corpusRecord = await tryReadLocalJSONFile<CorpusRecordFile>(resolvePath(runDir, "CORPUS.json"))
	const completeRecord = await tryReadLocalJSONFile<TrainingCompleteFile>(resolvePath(runDir, "training-complete.json"))

	const expectedFinalStep =
		options.expectedFinalStep ?? (typeof completeRecord?.step === "number" ? completeRecord.step : null)

	const rowDescriptions = await readRowsDescriptions(runDir)
	const shapeCheckpoints = await readTerminalShapeCheckpoints(runDir)

	const useShapes =
		mode === RealizedExposureSourceMode.Shapes ||
		(mode === RealizedExposureSourceMode.Auto && shapeCheckpoints.length > 0)

	const byCountry = new Map<string, Map<string, number>>()
	const rowsByCountry = new Map<string, number>()
	const unreadable = emptyUnreadable()
	const segments: RealizedExposureSegment[] = []
	let consumedRows = 0
	let uniqueAddresses: UniqueAddressMeasurement
	let sourceKind: "exposure-shapes" | "realized-rows"

	const labelSets = new Set(rowDescriptions.map((entry) => entry.labelSet))

	if (labelSets.size > 1) {
		throw new Error(`${runDir}: realized segments disagree on label_set (${[...labelSets].join(", ")})`)
	}

	const labelSet = rowDescriptions[0]?.labelSet ?? null
	const corpusDir = corpusRecord?.corpus_dir ?? rowDescriptions[0]?.corpusDir ?? null

	if (useShapes) {
		const validated = validateContiguousSegments(
			shapeCheckpoints,
			expectedStartStep,
			expectedFinalStep,
			`${runDir} (exposure-shapes)`
		)

		crossCheckRowsDescriptions(runDir, validated, rowDescriptions)
		sourceKind = "exposure-shapes"

		const descriptionByStart = new Map(rowDescriptions.map((entry) => [entry.countedFromStep, entry.descriptionFile]))

		for (const segment of validated) {
			let keyedRows = 0

			for (const [key, count] of Object.entries(segment.shapes)) {
				const rows = parseNonNegativeInteger(count, `${segment.artifactFile} key ${stringifyJSON(key)}`)

				keyedRows += rows

				const separatorIndex = key.indexOf("|")

				if (separatorIndex === -1) {
					addUnreadable(unreadable, "missingCountry", rows)

					continue
				}

				const country = normalizeCountryCode(key.slice(0, separatorIndex))
				const rawShape = key.slice(separatorIndex + 1)

				if (country == null) {
					addUnreadable(unreadable, "missingCountry", rows)

					continue
				}

				countInto(rowsByCountry, country, rows)
				const tags = rawShape.length ? rawShape.split(SHAPE_SEPARATOR) : []
				const parsed = canonicalizeTags(tags)

				if ("error" in parsed) {
					addUnreadable(unreadable, parsed.error, rows)

					continue
				}

				recordCountryShapeCount(byCountry, country, parsed.shape, rows)
			}

			if (keyedRows > segment.rowCount) {
				throw new Error(
					`${segment.filePath}: summed shape counts (${keyedRows}) exceed recorded row_count (${segment.rowCount})`
				)
			}

			addUnreadable(unreadable, "unkeyedRows", segment.rowCount - keyedRows)
			consumedRows += segment.rowCount

			segments.push({
				countedFromStep: segment.countedFromStep,
				countedToStep: segment.countedToStep,
				rowCount: segment.rowCount,
				artifactFile: segment.artifactFile,
				descriptionFile: descriptionByStart.get(segment.countedFromStep) ?? null,
			})
		}

		uniqueAddresses = {
			status: "unavailable",
			reason:
				"Aggregated exposure-shapes checkpoint files record consumed row presentations without per-row `source_id` values. Run with `--source-mode rows` to count distinct `source_id` records.",
		}
	} else {
		const validated = validateContiguousSegments(
			rowDescriptions,
			expectedStartStep,
			expectedFinalStep,
			`${runDir} (realized-rows)`
		)

		sourceKind = "realized-rows"

		const distinctSourceIDs = new Set<string>()
		let rowsWithSourceID = 0
		let rowsWithoutSourceID = 0

		for (const segment of validated) {
			if (!(await isFile(segment.rowsPath))) {
				throw new Error(`${segment.descriptionFile}: referenced row stream ${segment.rowsPath} is missing`)
			}

			let actualRows = 0

			for await (const row of JSONSpliterator.fromAsync<RealizedStreamRow>(segment.rowsPath)) {
				actualRows++

				if (typeof row.source_id === "string" && row.source_id.length) {
					distinctSourceIDs.add(row.source_id)

					rowsWithSourceID++
				} else {
					rowsWithoutSourceID++
				}

				const country = normalizeCountryCode(row.country)

				if (country == null) {
					addUnreadable(unreadable, "missingCountry", 1)

					continue
				}

				countInto(rowsByCountry, country, 1)
				const parsed = canonicalizeTags(row.span_tags)

				if ("error" in parsed) {
					addUnreadable(unreadable, parsed.error, 1)

					continue
				}

				recordCountryShapeCount(byCountry, country, parsed.shape, 1)
			}

			if (actualRows !== segment.rowCount) {
				throw new Error(
					`${segment.rowsPath}: read ${actualRows} rows, description ${segment.descriptionFile} records ${segment.rowCount}`
				)
			}

			consumedRows += actualRows

			segments.push({
				countedFromStep: segment.countedFromStep,
				countedToStep: segment.countedToStep,
				rowCount: actualRows,
				artifactFile: segment.artifactFile,
				descriptionFile: segment.descriptionFile,
			})
		}

		uniqueAddresses = {
			status: "measured",
			distinctSourceIDs: distinctSourceIDs.size,
			rowsWithSourceID,
			rowsWithoutSourceID,
		}
	}

	return {
		runDir,
		runName: basename(runDir),
		runID: trainingRecord?.run_id ?? null,
		labelSet,
		corpusDir,
		corpusVersion: corpusRecord?.corpus_version ?? null,
		corpusManifestSHA256: trainingRecord?.corpus_manifest_sha256 ?? corpusRecord?.manifest_sha256 ?? null,
		resolvedConfigSHA256: trainingRecord?.resolved_config_sha256 ?? null,
		sourceKind,
		coveredFromStep: segments[0]!.countedFromStep,
		coveredToStep: segments.at(-1)!.countedToStep,
		expectedFinalStep,
		segmentCount: segments.length,
		segments,
		consumedRows,
		rowsByCountry,
		unreadable,
		uniqueAddresses,
		byCountry,
	}
}

function quotedSQL(value: string): string {
	return `'${escapeSQLString(value)}'`
}

function ingestGroupedCorpusRows(
	grouped: ReadonlyArray<{ country: string | null; shape: string | null; rows: string | number }>
) {
	const byCountry = new Map<string, Map<string, number>>()
	const rowsByCountry = new Map<string, number>()
	const unreadable = emptyUnreadable()
	let countedRows = 0

	for (const row of grouped) {
		const count = Number(row.rows)

		countedRows += count

		const country = normalizeCountryCode(row.country)

		if (country == null) {
			addUnreadable(unreadable, "missingCountry", count)

			continue
		}

		countInto(rowsByCountry, country, count)

		if (typeof row.shape !== "string" || !row.shape.length) {
			addUnreadable(unreadable, "missingOrEmptySpans", count)

			continue
		}

		const parsed = canonicalizeTags(row.shape.split("|"))

		if ("error" in parsed) {
			addUnreadable(unreadable, parsed.error, count)

			continue
		}

		recordCountryShapeCount(byCountry, country, parsed.shape, count)
	}

	return { byCountry, rowsByCountry, unreadable, countedRows }
}

async function readCorpusFromSupportIndex(indexDir: string, limits?: DuckDBLimits): Promise<CorpusShapeAvailability> {
	const record = await readSupportIndexRecord(indexDir)

	if (!record) {
		throw new Error(`${indexDir}: holds no support index record`)
	}

	const shapesPath = resolvePath(indexDir, record.shapes_file).toString()

	if (!(await isFile(shapesPath))) {
		throw new Error(`${indexDir}: referenced shapes artifact ${shapesPath} is missing`)
	}

	using db = await openDuckDB(limits)

	const grouped = (
		await db.runAndReadAll(
			`SELECT country, shape, sum(rows)::BIGINT AS rows FROM read_parquet(${quotedSQL(shapesPath)}) GROUP BY ALL`
		)
	).getRowObjectsJson() as Array<{ country: string | null; shape: string | null; rows: string | number }>

	const { byCountry, rowsByCountry, unreadable, countedRows } = ingestGroupedCorpusRows(grouped)

	if (countedRows > record.train_rows) {
		throw new Error(
			`${shapesPath}: summed rows (${countedRows}) exceed SUPPORT_INDEX.json train_rows (${record.train_rows})`
		)
	}

	addUnreadable(unreadable, "unkeyedRows", record.train_rows - countedRows)

	return {
		sourceKind: "support-index",
		corpusVersion: record.corpus_version,
		manifestPath: record.manifest,
		artifactPath: shapesPath,
		takenAt: record.taken_at,
		filesListed: record.files_listed,
		filesRead: record.files_read,
		filesHeldOut: record.files_held_out,
		deletionsApplied: null,
		trainRows: record.train_rows,
		rowsByCountry,
		unreadable,
		byCountry,
	}
}

async function readCorpusFromManifest(
	manifestPath: string,
	limits?: DuckDBLimits,
	log?: (line: string) => void
): Promise<CorpusShapeAvailability> {
	const manifest = await readLocalJSONFile<{
		corpus_version?: string
		deletions?: CorpusDeletion[]
		files?: unknown
	}>(manifestPath)

	const files = baseManifestFiles<TrainManifestFile>(manifest)
	const deletions = manifest.deletions ?? []

	using db = await openDuckDB(limits)

	await db.run("CREATE TEMP TABLE excluded_ids (id VARCHAR)")
	await db.run("CREATE TEMP TABLE shapes (country VARCHAR, shape VARCHAR, n BIGINT)")

	let filesRead = 0
	let filesHeldOut = 0
	let trainRows = 0

	for (const [index, file] of files.entries()) {
		const rows = await stageTrainRows(db, manifestPath, file, deletions, "country, span_tags", limits)

		if (rows === null) {
			filesHeldOut++

			continue
		}

		trainRows += rows

		await db.run(
			"INSERT INTO shapes SELECT country, " +
				"CASE WHEN span_tags IS NULL THEN NULL ELSE array_to_string(span_tags, '|') END, " +
				"count(*)::BIGINT FROM r GROUP BY ALL"
		)

		filesRead++

		if (filesRead % MERGE_EVERY_FILES === 0) {
			await db.run(
				"CREATE TEMP TABLE shapes_merged AS SELECT country, shape, sum(n)::BIGINT AS n FROM shapes GROUP BY ALL"
			)

			await db.run("DROP TABLE shapes")
			await db.run("ALTER TABLE shapes_merged RENAME TO shapes")
			log?.(`[address-shapes] scanned ${index + 1}/${files.length} corpus manifest files (${trainRows} train rows)`)
		}
	}

	const grouped = (
		await db.runAndReadAll("SELECT country, shape, sum(n)::BIGINT AS rows FROM shapes GROUP BY ALL")
	).getRowObjectsJson() as Array<{ country: string | null; shape: string | null; rows: string | number }>

	const { byCountry, rowsByCountry, unreadable } = ingestGroupedCorpusRows(grouped)

	return {
		sourceKind: "manifest-train-split",
		corpusVersion: manifest.corpus_version ?? null,
		manifestPath,
		artifactPath: manifestPath,
		takenAt: null,
		filesListed: files.length,
		filesRead,
		filesHeldOut,
		deletionsApplied: deletions.length,
		trainRows,
		rowsByCountry,
		unreadable,
		byCountry,
	}
}

/**
 * Reads corpus train-split ordered shape counts from `support-index/shapes.parquet`
 * when present, falling back to `MANIFEST.json` via `stageTrainRows`.
 */
export async function readCorpusShapeAvailability(
	options: ReadCorpusShapeAvailabilityOptions
): Promise<CorpusShapeAvailability> {
	if (options.supportIndexDir) {
		return readCorpusFromSupportIndex(options.supportIndexDir, options.limits)
	}

	if (!options.manifestPath) {
		throw new Error("readCorpusShapeAvailability: pass supportIndexDir or manifestPath")
	}

	const siblingIndexDir = supportIndexDirectoryFor(options.manifestPath)
	const existingRecord = await readSupportIndexRecord(siblingIndexDir)

	if (existingRecord) {
		return readCorpusFromSupportIndex(siblingIndexDir, options.limits)
	}

	return readCorpusFromManifest(options.manifestPath, options.limits, options.log)
}
