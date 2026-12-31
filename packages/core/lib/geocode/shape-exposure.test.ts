// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { SHAPE_EXPOSURE_STATUS } from "#geocode/result"
import {
	buildShapeExposureArtifactFromCounts,
	createShapeExposureLookup,
	evaluateShapeExposure,
	hasModelIdentity,
	type ModelArtifactIdentity,
	modelIdentitiesMatch,
	parseShapeExposureIndex,
	SHAPE_EXPOSURE_INDEX_SCHEMA,
	type ShapeExposureIndexArtifact,
} from "#geocode/shape-exposure"

const MODEL_A: ModelArtifactIdentity = {
	model_version: "12.2.0",
	run_id: "mwrun_466cd8b5b531916388c4d76b",
	model_sha256: "bd0adb89882c2fffeae3367f7426af3f787c38d921acb0e3556c7e18e0bd2267",
	model_md5: "2eef55657e38234e7455e825d5cbc943",
}

const MODEL_B: ModelArtifactIdentity = {
	model_version: "12.1.0",
	run_id: "mwrun_9b35c62400d805c9e7a47c9f",
	model_sha256: "2356049307dadbf302e4ac21424da652751d6456cd1c3599f4aef6bf6ee743b4",
	model_md5: "8f7156992e442448cecb89bfdd462106",
}

function sampleArtifact(model: ModelArtifactIdentity = MODEL_A): ShapeExposureIndexArtifact {
	const counts = new Map<string, number>([
		["US|house_number -> street -> locality -> region -> postcode", 5000],
		["FR|house_number -> street_prefix -> street -> postcode -> locality", 3000],
		["FR|postcode -> locality", 420],
		["DE|postcode -> locality", 180],
	])

	return buildShapeExposureArtifactFromCounts(counts, {
		model,
		builtAt: "2026-12-05T18:00:00.000Z",
		training: {
			corpus_dir: "/data/corpus/v0.9.3-compact",
			corpus_manifest_sha256: "fe97101c260f2721abc825dc043fffaa441d98e29f0492a8281810ae49080728",
			label_set: "stage3-intl",
			final_step: 80_000,
			total_consumed_rows: 8600,
			counted_rows: 8600,
			unkeyed_rows: 0,
			segments: [
				{
					counted_from_step: 0,
					counted_to_step: 80_000,
					row_count: 8600,
					source_file: "exposure-realized-from-0.rows.jsonl.zst",
				},
			],
		},
	})
}

describe("modelIdentitiesMatch", () => {
	test("matches identical and partially overlapping consistent identities", () => {
		expect(hasModelIdentity(MODEL_A)).toBe(true)
		expect(modelIdentitiesMatch(MODEL_A, MODEL_A)).toBe(true)

		expect(
			modelIdentitiesMatch(
				{ model_version: null, run_id: MODEL_A.run_id, model_sha256: MODEL_A.model_sha256, model_md5: null },
				{ model_version: "12.2.0", run_id: MODEL_A.run_id, model_sha256: null, model_md5: null }
			)
		).toBe(true)
	})

	test("fails closed when any overlapping field disagrees or no field overlaps", () => {
		expect(modelIdentitiesMatch(MODEL_A, MODEL_B)).toBe(false)

		// Same version string but replaced binary digest must fail closed.
		expect(
			modelIdentitiesMatch(MODEL_A, {
				...MODEL_A,
				model_sha256: MODEL_B.model_sha256,
			})
		).toBe(false)

		// Zero overlapping non-null fields must fail closed.
		expect(
			modelIdentitiesMatch(
				{ model_version: null, run_id: MODEL_A.run_id, model_sha256: null, model_md5: null },
				{ model_version: "12.2.0", run_id: null, model_sha256: null, model_md5: null }
			)
		).toBe(false)

		const empty: ModelArtifactIdentity = {
			model_version: null,
			run_id: null,
			model_sha256: null,
			model_md5: null,
		}

		expect(hasModelIdentity(empty)).toBe(false)
		expect(modelIdentitiesMatch(MODEL_A, empty)).toBe(false)
		expect(modelIdentitiesMatch(MODEL_A, null)).toBe(false)
	})
})

describe("ShapeExposureLookup and evaluateShapeExposure", () => {
	test("serializes compactly and distinguishes observed, country-unseen/globally-observed, and globally-unseen", () => {
		const artifact = sampleArtifact()

		expect(artifact.schema).toBe(SHAPE_EXPOSURE_INDEX_SCHEMA)
		expect(artifact.shapes).toHaveLength(3)
		expect(artifact.by_country["FR"]?.length).toBe(4)

		const lookup = parseShapeExposureIndex(artifact)

		expect(lookup.distinctCountries).toBe(3)
		expect(lookup.distinctShapes).toBe(3)
		expect(lookup.totalConsumedRows).toBe(8600)

		// Observed in US.
		expect(
			lookup.evaluate({
				orderedShape: "house_number -> street -> locality -> region -> postcode",
				inferredCountry: "us",
				servedModel: MODEL_A,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Observed,
			ordered_shape: "house_number -> street -> locality -> region -> postcode",
			inferred_country: "US",
			consumed_rows: 5000,
			observed_globally: true,
			global_consumed_rows: 5000,
		})

		// Unseen in US, but observed globally (420 FR + 180 DE = 600).
		expect(
			lookup.evaluate({
				orderedShape: "postcode -> locality",
				inferredCountry: "US",
				servedModel: MODEL_A,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unseen,
			ordered_shape: "postcode -> locality",
			inferred_country: "US",
			consumed_rows: 0,
			observed_globally: true,
			global_consumed_rows: 600,
		})

		// Unseen in US and globally.
		expect(
			lookup.evaluate({
				orderedShape: "unit -> venue -> postcode",
				inferredCountry: "US",
				servedModel: MODEL_A,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unseen,
			ordered_shape: "unit -> venue -> postcode",
			inferred_country: "US",
			consumed_rows: 0,
			observed_globally: false,
			global_consumed_rows: 0,
		})
	})

	test("emits unknown with null consumed_rows on artifact mismatch, missing index, missing country, or empty shape", () => {
		const lookup = createShapeExposureLookup(sampleArtifact(MODEL_A))

		// Mismatched served model must emit unknown rather than false unseen.
		expect(
			lookup.evaluate({
				orderedShape: "unit -> venue -> postcode",
				inferredCountry: "US",
				servedModel: MODEL_B,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: "unit -> venue -> postcode",
			inferred_country: "US",
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "artifact_mismatch",
		})

		// A missing exposure index emits unknown.
		expect(
			evaluateShapeExposure(null, {
				orderedShape: "postcode -> locality",
				inferredCountry: "FR",
				servedModel: MODEL_A,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: "postcode -> locality",
			inferred_country: "FR",
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "no_exposure_index",
		})

		// An absent inferred country preserves country uncertainty while surfacing global observation.
		expect(
			lookup.evaluate({
				orderedShape: "postcode -> locality",
				inferredCountry: null,
				servedModel: MODEL_A,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: "postcode -> locality",
			inferred_country: null,
			consumed_rows: null,
			observed_globally: true,
			global_consumed_rows: 600,
			unknown_reason: "missing_country",
		})

		// Empty predicted shape emits unknown.
		expect(
			lookup.evaluate({
				orderedShape: null,
				inferredCountry: "US",
				servedModel: MODEL_A,
			})
		).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: null,
			inferred_country: "US",
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "empty_shape",
		})
	})

	test("rejects malformed or unbound artifacts on load", () => {
		const valid = sampleArtifact()

		expect(() =>
			createShapeExposureLookup({
				...valid,
				model: { model_version: null, run_id: null, model_sha256: null, model_md5: null },
			})
		).toThrow(/at least one model identity field/u)

		expect(() =>
			createShapeExposureLookup({
				...valid,
				global_counts: valid.global_counts.slice(0, -1),
			})
		).toThrow(/global_counts/u)

		expect(() =>
			createShapeExposureLookup({
				...valid,
				by_country: { US: [0] },
			})
		).toThrow(/odd pair array/u)

		expect(() =>
			createShapeExposureLookup({
				...valid,
				by_country: { US: [999, 1] },
			})
		).toThrow(/out-of-range/u)
	})
})
