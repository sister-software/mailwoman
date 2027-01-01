// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds a compact runtime training shape-exposure index (`mailwoman.shape-exposure-index/v1`)
 * from a completed training run's realized segments and binds it to the model's artifact identity.
 *
 * Every recorded segment from step 0 through the final step must be present,
 * closed, contiguous, and non-overlapping.
 * Any missing, unclosed, partial, or overlapping segment throws rather than producing
 * an index that could misreport missing training data as zero exposure.
 */

import { orderedShapeOf, parseCountryShapeKey, shapeKeyOf } from "@mailwoman/core/decoder"
import {
	buildShapeExposureArtifactFromCounts,
	hasModelIdentity,
	type ModelArtifactIdentity,
	type ShapeExposureIndexArtifact,
	type ShapeExposureSegmentRecord,
} from "@mailwoman/core/geocode/shape-exposure"
import { readModelArtifactIdentity } from "@mailwoman/neural/weights/identity"
import { readLocalJSONFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { basename, dirname, type PathBuilderLike, resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

/**
 * Schema identifier written by `trainer-loop/src/realized.rs` for realized row descriptions.
 */
export const REALIZED_ROWS_SCHEMA = "mailwoman.realized-rows/v1"

/**
 * Schema identifier written by `trainer-loop/src/realized.rs` for per-checkpoint shape counts.
 */
export const SHAPE_COUNTS_SCHEMA = "mailwoman.exposure-shapes/v1"

/**
 * Description file written at the end of one realized training segment.
 */
export interface RealizedRowsDescription {
	schema: string
	rows: string
	row_count: number
	label_set?: string
	inputs: {
		output_dir?: string
		corpus_dir?: string
		counted_from_step: string | number
		counted_to_step: string | number
	}
}

/**
 * One consumed row in an `exposure-realized-from-<step>.rows.jsonl[.zst]` stream.
 */
interface RealizedRowRecord {
	country?: string | null
	span_tags?: string[] | null
}

/**
 * Checkpoint shape-counts file written by `trainer-loop/src/realized.rs`.
 */
export interface ShapeCountsFile {
	schema: string
	counted_from_step: number
	counted_to_step: number
	row_count: number
	shapes: Record<string, number>
}

/**
 * One validated realized training segment discovered on disk.
 */
export interface DiscoveredRealizedSegment {
	descriptionPath: string
	rowsPath: string
	countedFromStep: number
	countedToStep: number
	rowCount: number
	corpusDir: string | null
	labelSet: string | null
}

/**
 * Source selection when building from a run directory.
 *
 * - `"auto"`: uses verified per-segment `exposure-shapes-<to>.json` summaries when every realized
 *   segment has an exact matching summary, and otherwise streams the realized row files.
 * - `"realized-rows"`: always streams every `exposure-realized-from-<step>.rows.jsonl[.zst]` file.
 * - `"shape-counts"`: requires an exact matching `exposure-shapes-<to>.json` for every realized segment.
 */
export type ShapeExposureBuildSource = "auto" | "realized-rows" | "shape-counts"

/**
 * Options for building a shape-exposure index from segment files.
 */
export interface BuildShapeExposureOptions {
	model: ModelArtifactIdentity
	corpusDir?: string | null
	corpusManifestSHA256?: string | null
	labelSet?: string | null
	expectedStartStep?: number
	expectedFinalStep?: number
	builtAt?: string
}

/**
 * Options for {@link buildShapeExposureIndexFromRunDir}.
 */
export interface BuildShapeExposureFromRunDirOptions {
	source?: ShapeExposureBuildSource
	model?: Partial<ModelArtifactIdentity>
	modelPath?: PathBuilderLike
	modelCardPath?: PathBuilderLike
	expectedStartStep?: number
	expectedFinalStep?: number
	builtAt?: string
}

function parseNonNegativeStep(value: unknown, field: string, source: string): number {
	const numeric =
		typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN

	if (!Number.isSafeInteger(numeric) || numeric < 0) {
		throw new Error(`${source}: invalid ${field} ${String(value)}; expected a non-negative integer`)
	}

	return numeric
}

function validateSegmentCoverage<T extends { countedFromStep: number; countedToStep: number; rowCount: number }>(
	segments: readonly T[],
	options: { expectedStartStep?: number; expectedFinalStep?: number; label: string }
): T[] {
	if (!segments.length) {
		throw new Error(`${options.label}: found zero realized training segments`)
	}

	const sorted = segments.toSorted((a, b) => a.countedFromStep - b.countedFromStep || a.countedToStep - b.countedToStep)

	const expectedStart = options.expectedStartStep ?? 0

	for (const segment of sorted) {
		if (!Number.isSafeInteger(segment.rowCount) || segment.rowCount < 0) {
			throw new Error(`${options.label}: segment has invalid row_count ${segment.rowCount}`)
		}

		if (segment.countedToStep <= segment.countedFromStep) {
			throw new Error(
				`${options.label}: segment step range [${segment.countedFromStep}, ${segment.countedToStep}) isn't positive`
			)
		}
	}

	const first = sorted[0]!

	if (first.countedFromStep !== expectedStart) {
		throw new Error(`${options.label}: missing initial training segment [${expectedStart}, ${first.countedFromStep})`)
	}

	for (let index = 1; index < sorted.length; index++) {
		const previous = sorted[index - 1]!
		const current = sorted[index]!

		if (current.countedFromStep > previous.countedToStep) {
			throw new Error(
				`${options.label}: missing training segment gap [${previous.countedToStep}, ${current.countedFromStep})`
			)
		}

		if (current.countedFromStep < previous.countedToStep) {
			throw new Error(
				`${options.label}: overlapping training segments [${previous.countedFromStep}, ${previous.countedToStep}) ` +
					`and [${current.countedFromStep}, ${current.countedToStep})`
			)
		}
	}

	const last = sorted.at(-1)!

	if (options.expectedFinalStep != null && last.countedToStep !== options.expectedFinalStep) {
		throw new Error(
			`${options.label}: segments end at step ${last.countedToStep}, expected final step ${options.expectedFinalStep}`
		)
	}

	return sorted
}

async function readRealizedSegmentDescription(descriptionPath: PathBuilderLike): Promise<DiscoveredRealizedSegment> {
	const pathString = resolvePath(descriptionPath)
	const description = await readLocalJSONFile<RealizedRowsDescription>(pathString)

	if (description.schema !== REALIZED_ROWS_SCHEMA) {
		throw new Error(`${pathString}: schema "${description.schema}", expected "${REALIZED_ROWS_SCHEMA}"`)
	}

	if (typeof description.rows !== "string" || !description.rows.trim()) {
		throw new Error(`${pathString}: missing \`rows\` filename`)
	}

	if (!Number.isSafeInteger(description.row_count) || description.row_count < 0) {
		throw new Error(`${pathString}: invalid \`row_count\` ${String(description.row_count)}`)
	}

	const countedFromStep = parseNonNegativeStep(description.inputs?.counted_from_step, "counted_from_step", pathString)
	const countedToStep = parseNonNegativeStep(description.inputs?.counted_to_step, "counted_to_step", pathString)
	const rowsPath = resolvePath(dirname(pathString), description.rows)

	if (!(await pathExists(rowsPath))) {
		throw new Error(`${pathString}: referenced realized rows stream is missing at ${rowsPath}`)
	}

	return {
		descriptionPath: pathString,
		rowsPath,
		countedFromStep,
		countedToStep,
		rowCount: description.row_count,
		corpusDir: typeof description.inputs?.corpus_dir === "string" ? description.inputs.corpus_dir : null,
		labelSet: typeof description.label_set === "string" ? description.label_set : null,
	}
}

/**
 * Discovers and validates all completed realized training segments under `runDir`.
 *
 * Refuses directories with unclosed `.partial` streams, orphan `.rows.jsonl[.zst]`
 * streams lacking a completion `.rows.json` description, step gaps, step overlaps,
 * or incomplete coverage short of `expectedFinalStep`.
 */
export async function discoverRealizedSegments(
	runDir: PathBuilderLike,
	options: { expectedStartStep?: number; expectedFinalStep?: number } = {}
): Promise<DiscoveredRealizedSegment[]> {
	const dirString = resolvePath(runDir)

	const [partialFiles, descriptionPaths, streamFiles] = await Promise.all([
		sortedGlob(dirString, "exposure-realized-from-*.partial"),
		sortedGlob(dirString, "exposure-realized-from-*.rows.json"),
		sortedGlob(dirString, "exposure-realized-from-*.rows.jsonl*"),
	])

	if (partialFiles.length) {
		throw new Error(
			`${dirString}: found incomplete realized segment file(s): ${partialFiles.map((file) => basename(file)).join(", ")}`
		)
	}

	const segments: DiscoveredRealizedSegment[] = []

	for (const descriptionPath of descriptionPaths) {
		segments.push(await readRealizedSegmentDescription(descriptionPath))
	}

	const referencedStreams = new Set(segments.map((segment) => segment.rowsPath))
	const orphanStreams = streamFiles.filter((file) => !referencedStreams.has(resolvePath(file)))

	if (orphanStreams.length) {
		throw new Error(
			`${dirString}: found unclosed realized segment stream(s) without a completion .rows.json: ` +
				orphanStreams.map((file) => basename(file)).join(", ")
		)
	}

	return validateSegmentCoverage(segments, {
		expectedStartStep: options.expectedStartStep,
		expectedFinalStep: options.expectedFinalStep,
		label: dirString,
	})
}

/**
 * Builds a {@link ShapeExposureIndexArtifact} by streaming every consumed row across all
 * supplied realized segment description files (`exposure-realized-from-<step>.rows.json`).
 *
 * Every segment's streamed row count must equal its description's `row_count`, and every row's
 * `span_tags` is formatted through `@mailwoman/core/decoder`'s shared {@link orderedShapeOf}.
 */
export async function buildShapeExposureIndexFromRealizedSegments(
	descriptionPaths: readonly PathBuilderLike[],
	options: BuildShapeExposureOptions
): Promise<ShapeExposureIndexArtifact> {
	if (!hasModelIdentity(options.model)) {
		throw new Error("cannot build shape exposure index without at least one model identity field")
	}

	const parsedSegments: DiscoveredRealizedSegment[] = []

	for (const path of descriptionPaths) {
		parsedSegments.push(await readRealizedSegmentDescription(path))
	}

	const segments = validateSegmentCoverage(parsedSegments, {
		expectedStartStep: options.expectedStartStep,
		expectedFinalStep: options.expectedFinalStep,
		label: "realized segments",
	})

	const counts = new Map<string, number>()
	const segmentRecords: ShapeExposureSegmentRecord[] = []
	let totalConsumedRows = 0
	let countedRows = 0
	let unkeyedRows = 0

	for (const segment of segments) {
		let rowsRead = 0

		for await (const row of JSONSpliterator.fromAsync<RealizedRowRecord>(segment.rowsPath)) {
			rowsRead++

			const country = typeof row.country === "string" ? row.country.trim().toUpperCase() : ""
			const spanTags = Array.isArray(row.span_tags) ? row.span_tags : null
			const shape = spanTags ? orderedShapeOf(spanTags) : null

			if (country && shape) {
				const key = shapeKeyOf(country, spanTags!)

				counts.set(key, (counts.get(key) ?? 0) + 1)

				countedRows++
			} else {
				unkeyedRows++
			}
		}

		if (rowsRead !== segment.rowCount) {
			throw new Error(
				`${segment.rowsPath}: read ${rowsRead} rows, but ${segment.descriptionPath} records ${segment.rowCount}`
			)
		}

		totalConsumedRows += rowsRead

		segmentRecords.push({
			counted_from_step: segment.countedFromStep,
			counted_to_step: segment.countedToStep,
			row_count: rowsRead,
			source_file: basename(segment.rowsPath),
		})
	}

	const finalSegment = segments.at(-1)!

	return buildShapeExposureArtifactFromCounts(counts, {
		model: options.model,
		builtAt: options.builtAt,
		training: {
			corpus_dir: options.corpusDir ?? finalSegment.corpusDir,
			corpus_manifest_sha256: options.corpusManifestSHA256 ?? null,
			label_set: options.labelSet ?? finalSegment.labelSet,
			final_step: finalSegment.countedToStep,
			total_consumed_rows: totalConsumedRows,
			counted_rows: countedRows,
			unkeyed_rows: unkeyedRows,
			segments: segmentRecords,
		},
	})
}

interface ParsedShapeCountsSegment {
	path: string
	countedFromStep: number
	countedToStep: number
	rowCount: number
	shapes: Record<string, number>
}

async function readShapeCountsSegment(path: PathBuilderLike): Promise<ParsedShapeCountsSegment> {
	const pathString = resolvePath(path)
	const data = await readLocalJSONFile<ShapeCountsFile>(pathString)

	if (data.schema !== SHAPE_COUNTS_SCHEMA) {
		throw new Error(`${pathString}: schema "${data.schema}", expected "${SHAPE_COUNTS_SCHEMA}"`)
	}

	const countedFromStep = parseNonNegativeStep(data.counted_from_step, "counted_from_step", pathString)
	const countedToStep = parseNonNegativeStep(data.counted_to_step, "counted_to_step", pathString)

	if (!Number.isSafeInteger(data.row_count) || data.row_count < 0) {
		throw new Error(`${pathString}: invalid row_count ${String(data.row_count)}`)
	}

	if (!data.shapes || typeof data.shapes !== "object" || Array.isArray(data.shapes)) {
		throw new Error(`${pathString}: missing \`shapes\` map`)
	}

	return {
		path: pathString,
		countedFromStep,
		countedToStep,
		rowCount: data.row_count,
		shapes: data.shapes,
	}
}

/**
 * Builds a {@link ShapeExposureIndexArtifact} from contiguous checkpoint shape-count
 * files (`exposure-shapes-<step>.json`, schema `mailwoman.exposure-shapes/v1`).
 */
export async function buildShapeExposureIndexFromShapeCountSegments(
	shapeCountPaths: readonly PathBuilderLike[],
	options: BuildShapeExposureOptions
): Promise<ShapeExposureIndexArtifact> {
	if (!hasModelIdentity(options.model)) {
		throw new Error("cannot build shape exposure index without at least one model identity field")
	}

	const parsed: ParsedShapeCountsSegment[] = []

	for (const path of shapeCountPaths) {
		parsed.push(await readShapeCountsSegment(path))
	}

	const segments = validateSegmentCoverage(parsed, {
		expectedStartStep: options.expectedStartStep,
		expectedFinalStep: options.expectedFinalStep,
		label: "shape-count segments",
	})

	const counts = new Map<string, number>()
	const segmentRecords: ShapeExposureSegmentRecord[] = []
	let totalConsumedRows = 0
	let countedRows = 0

	for (const segment of segments) {
		let segmentCounted = 0

		for (const [rawKey, rawCount] of Object.entries(segment.shapes)) {
			if (!Number.isSafeInteger(rawCount) || rawCount <= 0) {
				throw new Error(`${segment.path}: count for "${rawKey}" must be a positive integer; received ${rawCount}`)
			}

			const parsedKey = parseCountryShapeKey(rawKey)

			if (!parsedKey) {
				throw new Error(`${segment.path}: invalid country-shape key "${rawKey}"`)
			}

			const normalizedKey = `${parsedKey.country}|${parsedKey.shape}`

			counts.set(normalizedKey, (counts.get(normalizedKey) ?? 0) + rawCount)
			segmentCounted += rawCount
		}

		if (segmentCounted > segment.rowCount) {
			throw new Error(
				`${segment.path}: summed shape counts (${segmentCounted}) exceed recorded row_count (${segment.rowCount})`
			)
		}

		totalConsumedRows += segment.rowCount
		countedRows += segmentCounted

		segmentRecords.push({
			counted_from_step: segment.countedFromStep,
			counted_to_step: segment.countedToStep,
			row_count: segment.rowCount,
			source_file: basename(segment.path),
		})
	}

	const finalSegment = segments.at(-1)!

	return buildShapeExposureArtifactFromCounts(counts, {
		model: options.model,
		builtAt: options.builtAt,
		training: {
			corpus_dir: options.corpusDir ?? null,
			corpus_manifest_sha256: options.corpusManifestSHA256 ?? null,
			label_set: options.labelSet ?? null,
			final_step: finalSegment.countedToStep,
			total_consumed_rows: totalConsumedRows,
			counted_rows: countedRows,
			unkeyed_rows: totalConsumedRows - countedRows,
			segments: segmentRecords,
		},
	})
}

async function resolveRunDirectoryMetadata(
	runDir: string,
	options: BuildShapeExposureFromRunDirOptions
): Promise<{
	model: ModelArtifactIdentity
	corpusManifestSHA256: string | null
	expectedFinalStep: number | undefined
}> {
	let runID: string | null = null
	let corpusManifestSHA256: string | null = null
	let expectedFinalStep = options.expectedFinalStep

	const trainingPath = resolvePath(runDir, "TRAINING.json")

	if (await pathExists(trainingPath)) {
		const record = await readLocalJSONFile<{ run_id?: unknown; corpus_manifest_sha256?: unknown }>(trainingPath)

		if (typeof record.run_id === "string" && record.run_id.trim()) {
			runID = record.run_id.trim()
		}

		if (typeof record.corpus_manifest_sha256 === "string" && record.corpus_manifest_sha256.trim()) {
			corpusManifestSHA256 = record.corpus_manifest_sha256.trim()
		}
	}

	const completePath = resolvePath(runDir, "training-complete.json")

	if (expectedFinalStep == null && (await pathExists(completePath))) {
		const record = await readLocalJSONFile<{ step?: unknown }>(completePath)

		if (typeof record.step === "number" && Number.isSafeInteger(record.step) && record.step > 0) {
			expectedFinalStep = record.step
		}
	}

	let resolvedModelPath = options.modelPath ? resolvePath(options.modelPath) : null

	if (!resolvedModelPath) {
		const candidates = [resolvePath(runDir, "export", "model-int8.onnx"), resolvePath(runDir, "export", "model.onnx")]

		for (const candidate of candidates) {
			if (await pathExists(candidate)) {
				resolvedModelPath = candidate

				break
			}
		}
	}

	const fileIdentity: ModelArtifactIdentity = resolvedModelPath
		? await readModelArtifactIdentity(resolvedModelPath, options.modelCardPath ?? null)
		: { model_version: null, run_id: null, model_sha256: null, model_md5: null }

	const model: ModelArtifactIdentity = {
		model_version: options.model?.model_version ?? fileIdentity.model_version ?? null,
		run_id: options.model?.run_id ?? runID ?? fileIdentity.run_id ?? null,
		model_sha256: options.model?.model_sha256 ?? fileIdentity.model_sha256 ?? null,
		model_md5: options.model?.model_md5 ?? fileIdentity.model_md5 ?? null,
	}

	return { model, corpusManifestSHA256, expectedFinalStep }
}

/**
 * Builds a {@link ShapeExposureIndexArtifact} from a completed training run directory.
 *
 * Validates that every realized segment from step 0 through the final step is present
 * and closed, binds the model identity from `TRAINING.json`, exported ONNX artifacts,
 * and any caller overrides, and aggregates shape counts either from verified per-segment
 * `exposure-shapes-<step>.json` files or directly by streaming the realized row streams.
 */
export async function buildShapeExposureIndexFromRunDir(
	runDir: PathBuilderLike,
	options: BuildShapeExposureFromRunDirOptions = {}
): Promise<ShapeExposureIndexArtifact> {
	const dirString = resolvePath(runDir)
	const { model, corpusManifestSHA256, expectedFinalStep } = await resolveRunDirectoryMetadata(dirString, options)

	if (!hasModelIdentity(model)) {
		throw new Error(
			`${dirString}: could not determine any model identity field; pass --model-version, --model-path, or ensure TRAINING.json / export/model-int8.onnx is present`
		)
	}

	const realizedSegments = await discoverRealizedSegments(dirString, {
		expectedStartStep: options.expectedStartStep,
		expectedFinalStep,
	})

	const source = options.source ?? "auto"
	const finalSegment = realizedSegments.at(-1)!

	const baseOptions: BuildShapeExposureOptions = {
		model,
		corpusDir: finalSegment.corpusDir,
		corpusManifestSHA256,
		labelSet: finalSegment.labelSet,
		expectedStartStep: options.expectedStartStep,
		expectedFinalStep: finalSegment.countedToStep,
		builtAt: options.builtAt,
	}

	if (source === "realized-rows") {
		return buildShapeExposureIndexFromRealizedSegments(
			realizedSegments.map((segment) => segment.descriptionPath),
			baseOptions
		)
	}

	const matchedShapeCountPaths: string[] = []
	const missingOrMismatched: string[] = []

	for (const segment of realizedSegments) {
		const candidate = resolvePath(dirString, `exposure-shapes-${segment.countedToStep}.json`)

		if (!(await pathExists(candidate))) {
			missingOrMismatched.push(
				`missing ${basename(candidate)} for segment [${segment.countedFromStep}, ${segment.countedToStep})`
			)

			continue
		}

		const parsed = await readShapeCountsSegment(candidate)

		if (
			parsed.countedFromStep !== segment.countedFromStep ||
			parsed.countedToStep !== segment.countedToStep ||
			parsed.rowCount !== segment.rowCount
		) {
			missingOrMismatched.push(
				`${basename(candidate)} covers [${parsed.countedFromStep}, ${parsed.countedToStep}) ` +
					`with ${parsed.rowCount} rows, expected [${segment.countedFromStep}, ${segment.countedToStep}) ` +
					`with ${segment.rowCount} rows`
			)

			continue
		}

		matchedShapeCountPaths.push(candidate)
	}

	if (!missingOrMismatched.length) {
		return buildShapeExposureIndexFromShapeCountSegments(matchedShapeCountPaths, baseOptions)
	}

	if (source === "shape-counts") {
		throw new Error(`${dirString}: shape-counts verification failed: ${missingOrMismatched.join("; ")}`)
	}

	return buildShapeExposureIndexFromRealizedSegments(
		realizedSegments.map((segment) => segment.descriptionPath),
		baseOptions
	)
}
