// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact runtime lookup and identity binding for training shape-exposure indexes.
 *
 * Each index binds the canonical ordered component-label counts from a model's completed
 * realized training segments to that model's artifact identity.
 * At geocode time, lookups verify artifact compatibility first and fail closed (`unknown`)
 * whenever no matching index is bound or the inferred country is unavailable.
 */

import { z } from "zod"

import { parseCountryShapeKey } from "#decoder/tree/shape"
import { SHAPE_EXPOSURE_STATUS, type ShapeExposureDiagnostic } from "#geocode/result"

/**
 * Schema identifier written to every serialized shape-exposure index artifact.
 *
 * @public
 */
export const SHAPE_EXPOSURE_INDEX_SCHEMA = "mailwoman.shape-exposure-index/v1"

/**
 * Identity of a trained model artifact used to bind an exposure index to the served model.
 *
 * Any subset of fields may be recorded, provided at least one field is non-null.
 * Identity matching requires at least one overlapping non-null field to agree
 * and zero overlapping fields to disagree.
 */
export const ModelArtifactIdentitySchema = z
	.object({
		model_version: z.string().min(1).nullable(),
		run_id: z.string().min(1).nullable(),
		model_sha256: z
			.string()
			.regex(/^[0-9a-f]{64}$/u)
			.nullable(),
		model_md5: z
			.string()
			.regex(/^[0-9a-f]{32}$/u)
			.nullable(),
	})
	.meta({
		id: "ModelArtifactIdentity",
		description: "Artifact identity binding a training exposure index to a specific served model.",
	})

export type ModelArtifactIdentity = z.infer<typeof ModelArtifactIdentitySchema>

/**
 * Provenance for one contiguous realized training segment aggregated into an exposure index.
 */
export const ShapeExposureSegmentRecordSchema = z.object({
	counted_from_step: z.number().int().nonnegative(),
	counted_to_step: z.number().int().positive(),
	row_count: z.number().int().nonnegative(),
	source_file: z.string().min(1),
})

export type ShapeExposureSegmentRecord = z.infer<typeof ShapeExposureSegmentRecordSchema>

/**
 * Training run provenance stored inside a {@link ShapeExposureIndexArtifact}.
 */
export const ShapeExposureTrainingProvenanceSchema = z.object({
	corpus_dir: z.string().min(1).nullable(),
	corpus_manifest_sha256: z.string().min(1).nullable(),
	label_set: z.string().min(1).nullable(),
	final_step: z.number().int().positive(),
	total_consumed_rows: z.number().int().nonnegative(),
	counted_rows: z.number().int().nonnegative(),
	unkeyed_rows: z.number().int().nonnegative(),
	segments: z.array(ShapeExposureSegmentRecordSchema).min(1),
})

export type ShapeExposureTrainingProvenance = z.infer<typeof ShapeExposureTrainingProvenanceSchema>

/**
 * Compact serialized runtime lookup artifact for a model's training shape exposure.
 *
 * Shapes are interned in `shapes` (sorted lexicographically); `global_counts` runs parallel to
 * `shapes`, and each country entry in `by_country` stores flat `[shapeIndex, count, ...]` pairs.
 */
export const ShapeExposureIndexArtifactSchema = z.object({
	schema: z.literal(SHAPE_EXPOSURE_INDEX_SCHEMA),
	built_at: z.string().min(1),
	model: ModelArtifactIdentitySchema,
	training: ShapeExposureTrainingProvenanceSchema,
	shapes: z.array(z.string().min(1)),
	global_counts: z.array(z.number().int().positive()),
	by_country: z.record(z.string().min(1), z.array(z.number().int().nonnegative())),
})

export type ShapeExposureIndexArtifact = z.infer<typeof ShapeExposureIndexArtifactSchema>

/**
 * Returns whether `identity` records at least one non-null model identifier.
 */
export function hasModelIdentity(identity: ModelArtifactIdentity | null | undefined): boolean {
	if (!identity) return false

	return (
		identity.model_sha256 != null ||
		identity.model_md5 != null ||
		identity.run_id != null ||
		identity.model_version != null
	)
}

const IDENTITY_FIELDS = ["model_sha256", "model_md5", "run_id", "model_version"] as const

/**
 * Returns true when `indexIdentity` and `servedIdentity` refer to the same model artifact.
 *
 * This check fails closed (`false`) if either identity is absent or empty, if any overlapping
 * non-null field disagrees, or if no non-null field overlaps between the two identities.
 *
 * @public
 */
export function modelIdentitiesMatch(
	indexIdentity: ModelArtifactIdentity | null | undefined,
	servedIdentity: ModelArtifactIdentity | null | undefined
): boolean {
	if (!hasModelIdentity(indexIdentity) || !hasModelIdentity(servedIdentity)) return false

	let matched = 0

	for (const field of IDENTITY_FIELDS) {
		const indexValue = indexIdentity![field]
		const servedValue = servedIdentity![field]

		if (indexValue == null || servedValue == null) continue

		if (indexValue !== servedValue) return false

		matched++
	}

	return matched > 0
}

/**
 * Inputs evaluated by {@link ShapeExposureLookup.evaluate} and {@link evaluateShapeExposure}.
 */
export interface ShapeExposureEvaluationInput {
	orderedShape: string | null
	inferredCountry: string | null
	servedModel: ModelArtifactIdentity | null | undefined
}

/**
 * Runtime lookup over a model-bound {@link ShapeExposureIndexArtifact}.
 */
export interface ShapeExposureLookup {
	readonly model: Readonly<ModelArtifactIdentity>
	readonly training: Readonly<ShapeExposureTrainingProvenance>
	readonly totalConsumedRows: number
	readonly distinctShapes: number
	readonly distinctCountries: number
	matchesModel(served: ModelArtifactIdentity | null | undefined): boolean
	countryCount(country: string, orderedShape: string): number
	globalCount(orderedShape: string): number
	evaluate(input: ShapeExposureEvaluationInput): ShapeExposureDiagnostic
}

function normalizeCountryCode(country: string | null): string | null {
	if (country == null) return null
	const trimmed = country.trim().toUpperCase()

	return trimmed.length ? trimmed : null
}

/**
 * Validates a {@link ShapeExposureIndexArtifact} and builds an O(1) runtime {@link ShapeExposureLookup}.
 *
 * @throws When the artifact violates schema or structural invariants, including an unbound model
 * identity, mismatched global count length, out-of-range shape indices, or duplicate keys.
 *
 * @public
 */
// repo-health-ignore export-name-affix -- Runtime lookup, distinct from retention report.
export function createShapeExposureLookup(artifact: ShapeExposureIndexArtifact): ShapeExposureLookup {
	const parsed = ShapeExposureIndexArtifactSchema.parse(artifact)

	if (!hasModelIdentity(parsed.model)) {
		throw new Error("shape exposure index must bind at least one model identity field")
	}

	if (parsed.global_counts.length !== parsed.shapes.length) {
		throw new Error(
			`shape exposure index has ${parsed.global_counts.length} global_counts for ${parsed.shapes.length} shapes`
		)
	}

	const globalCounts = new Map<string, number>()

	for (let index = 0; index < parsed.shapes.length; index++) {
		const shape = parsed.shapes[index]!
		const count = parsed.global_counts[index]!

		if (globalCounts.has(shape)) {
			throw new Error(`shape exposure index lists duplicate shape "${shape}"`)
		}

		globalCounts.set(shape, count)
	}

	const countryCounts = new Map<string, Map<string, number>>()

	for (const [rawCountry, pairs] of Object.entries(parsed.by_country)) {
		const country = rawCountry.trim().toUpperCase()

		if (!country) {
			throw new Error("shape exposure index contains an empty country key")
		}

		if (pairs.length % 2 !== 0) {
			throw new Error(`shape exposure index entry for ${country} has odd pair array length ${pairs.length}`)
		}

		let perShape = countryCounts.get(country)

		if (!perShape) {
			perShape = new Map<string, number>()
			countryCounts.set(country, perShape)
		}

		for (let offset = 0; offset < pairs.length; offset += 2) {
			const shapeIndex = pairs[offset]!
			const count = pairs[offset + 1]!

			if (shapeIndex < 0 || shapeIndex >= parsed.shapes.length) {
				throw new RangeError(
					`shape exposure index entry for ${country} references out-of-range shape index ${shapeIndex}`
				)
			}

			if (count <= 0) {
				throw new RangeError(`shape exposure index entry for ${country} has non-positive count ${count}`)
			}

			const shape = parsed.shapes[shapeIndex]!

			if (perShape.has(shape)) {
				throw new Error(`shape exposure index entry for ${country} repeats shape "${shape}"`)
			}

			perShape.set(shape, count)
		}
	}

	const model: Readonly<ModelArtifactIdentity> = Object.freeze({ ...parsed.model })

	const training: Readonly<ShapeExposureTrainingProvenance> = Object.freeze({
		...parsed.training,
		segments: parsed.training.segments.map((segment) => Object.freeze({ ...segment })),
	})

	const matchesModel = (served: ModelArtifactIdentity | null | undefined): boolean =>
		modelIdentitiesMatch(model, served)

	const countryCount = (country: string, orderedShape: string): number => {
		const normalized = normalizeCountryCode(country)

		if (!normalized) return 0

		return countryCounts.get(normalized)?.get(orderedShape) ?? 0
	}

	const globalCount = (orderedShape: string): number => globalCounts.get(orderedShape) ?? 0

	const lookup: ShapeExposureLookup = {
		model,
		training,
		totalConsumedRows: training.total_consumed_rows,
		distinctShapes: globalCounts.size,
		distinctCountries: countryCounts.size,
		matchesModel,
		countryCount,
		globalCount,
		evaluate: (input) => evaluateShapeExposure(lookup, input),
	}

	return lookup
}

/**
 * Parses an unknown JSON value as a {@link ShapeExposureIndexArtifact} and returns its runtime lookup.
 *
 * @throws When the payload doesn't match {@link SHAPE_EXPOSURE_INDEX_SCHEMA} or fails structural checks.
 */
// repo-health-ignore export-name-affix -- Runtime parser, distinct from retention report.
export function parseShapeExposureIndex(raw: unknown): ShapeExposureLookup {
	return createShapeExposureLookup(ShapeExposureIndexArtifactSchema.parse(raw))
}

/**
 * Evaluates shape-exposure diagnostics for one predicted ordered shape and inferred country.
 *
 * Returns `status: "unknown"` with `consumed_rows: null` whenever no lookup is provided,
 * the lookup's model identity doesn't match `servedModel`, the predicted shape is empty,
 * or `inferredCountry` is unavailable.
 */
// repo-health-ignore export-name-affix -- Runtime evaluator, distinct from retention report.
export function evaluateShapeExposure(
	lookup: ShapeExposureLookup | null | undefined,
	input: ShapeExposureEvaluationInput
): ShapeExposureDiagnostic {
	const orderedShape = input.orderedShape?.trim() || null
	const inferredCountry = normalizeCountryCode(input.inferredCountry)

	if (!lookup) {
		return {
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: orderedShape,
			inferred_country: inferredCountry,
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "no_exposure_index",
		}
	}

	if (!lookup.matchesModel(input.servedModel)) {
		return {
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: orderedShape,
			inferred_country: inferredCountry,
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "artifact_mismatch",
		}
	}

	if (!orderedShape) {
		return {
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: null,
			inferred_country: inferredCountry,
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "empty_shape",
		}
	}

	const globalRows = lookup.globalCount(orderedShape)
	const observedGlobally = globalRows > 0

	if (!inferredCountry) {
		return {
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: orderedShape,
			inferred_country: null,
			consumed_rows: null,
			observed_globally: observedGlobally,
			global_consumed_rows: globalRows,
			unknown_reason: "missing_country",
		}
	}

	const countryRows = lookup.countryCount(inferredCountry, orderedShape)

	return {
		status: countryRows > 0 ? SHAPE_EXPOSURE_STATUS.Observed : SHAPE_EXPOSURE_STATUS.Unseen,
		ordered_shape: orderedShape,
		inferred_country: inferredCountry,
		consumed_rows: countryRows,
		observed_globally: observedGlobally,
		global_consumed_rows: globalRows,
	}
}

/**
 * Builds a canonical {@link ShapeExposureIndexArtifact} from `country|shape -> consumed_rows` counts.
 *
 * Counts are aggregated by normalized uppercase country code and canonical ordered shape,
 * and every non-positive or unparseable entry raises an error rather than being silently dropped.
 */
// repo-health-ignore export-name-affix -- Runtime serializer, distinct from retention report.
export function buildShapeExposureArtifactFromCounts(
	counts: ReadonlyMap<string, number>,
	options: {
		model: ModelArtifactIdentity
		training: ShapeExposureTrainingProvenance
		builtAt?: string
	}
): ShapeExposureIndexArtifact {
	const model = ModelArtifactIdentitySchema.parse(options.model)

	if (!hasModelIdentity(model)) {
		throw new Error("cannot build shape exposure index without at least one model identity field")
	}

	const training = ShapeExposureTrainingProvenanceSchema.parse(options.training)

	const globalMap = new Map<string, number>()
	const countryMap = new Map<string, Map<string, number>>()

	for (const [key, count] of counts) {
		if (!Number.isSafeInteger(count) || count <= 0) {
			throw new RangeError(`shape exposure count for "${key}" must be a positive safe integer; received ${count}`)
		}

		const parsed = parseCountryShapeKey(key)

		if (!parsed) {
			throw new Error(`invalid country-shape key "${key}" — expected "<COUNTRY>|<ordered_shape>"`)
		}

		globalMap.set(parsed.shape, (globalMap.get(parsed.shape) ?? 0) + count)

		let perShape = countryMap.get(parsed.country)

		if (!perShape) {
			perShape = new Map<string, number>()
			countryMap.set(parsed.country, perShape)
		}

		perShape.set(parsed.shape, (perShape.get(parsed.shape) ?? 0) + count)
	}

	const shapes = [...globalMap.keys()].toSorted()
	const shapeIDByString = new Map<string, number>(shapes.map((shape, index) => [shape, index]))
	const globalCounts = shapes.map((shape) => globalMap.get(shape)!)

	const byCountry: Record<string, number[]> = {}

	for (const country of [...countryMap.keys()].toSorted()) {
		const perShape = countryMap.get(country)!
		const pairs: number[] = []

		for (const shape of [...perShape.keys()].toSorted()) {
			pairs.push(shapeIDByString.get(shape)!, perShape.get(shape)!)
		}

		byCountry[country] = pairs
	}

	return {
		schema: SHAPE_EXPOSURE_INDEX_SCHEMA,
		built_at: options.builtAt ?? new Date().toISOString(),
		model,
		training,
		shapes,
		global_counts: globalCounts,
		by_country: byCountry,
	}
}
