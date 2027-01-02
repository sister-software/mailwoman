// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { GeocodeResultSchema, SHAPE_EXPOSURE_STATUS } from "@mailwoman/core/geocode"
import {
	buildShapeExposureArtifactFromCounts,
	createShapeExposureLookup,
	type ModelArtifactIdentity,
} from "@mailwoman/core/geocode/shape-exposure"
import { EMPTY_PLACE_FIELDS, type ResolvedPlace, type Resolver } from "@mailwoman/core/resolver"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { createWOFResolver } from "@mailwoman/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import type { GeocodeClassifier } from "#geocode/classifier"
import { geocodeAddress } from "#geocode/core"
import { createGeocodeSessionOptions } from "#geocode/options"
import { readShapeExposureIndex, resolveShapeExposureCountry } from "#geocode/result/shape-exposure"

const SERVED_MODEL: ModelArtifactIdentity = {
	model_version: "12.2.0",
	run_id: "mwrun_466cd8b5b531916388c4d76b",
	model_sha256: "bd0adb89882c2fffeae3367f7426af3f787c38d921acb0e3556c7e18e0bd2267",
	model_md5: "2eef55657e38234e7455e825d5cbc943",
}

const OTHER_MODEL: ModelArtifactIdentity = {
	model_version: "12.1.0",
	run_id: "mwrun_9b35c62400d805c9e7a47c9f",
	model_sha256: "2356049307dadbf302e4ac21424da652751d6456cd1c3599f4aef6bf6ee743b4",
	model_md5: "8f7156992e442448cecb89bfdd462106",
}

function makeExposureIndex(model: ModelArtifactIdentity = SERVED_MODEL) {
	const counts = new Map<string, number>([
		["US|house_number -> street -> locality -> region", 12_000],
		["FR|postcode -> locality", 8500],
	])

	const artifact = buildShapeExposureArtifactFromCounts(counts, {
		model,
		builtAt: "2026-12-05T18:00:00.000Z",
		training: {
			corpus_dir: "/data/corpus/v0.9.3-compact",
			corpus_manifest_sha256: null,
			label_set: "stage3-intl",
			final_step: 80_000,
			total_consumed_rows: 20_500,
			counted_rows: 20_500,
			unkeyed_rows: 0,
			segments: [
				{
					counted_from_step: 0,
					counted_to_step: 80_000,
					row_count: 20_500,
					source_file: "exposure-realized-from-0.rows.jsonl.zst",
				},
			],
		},
	})

	return { artifact, lookup: createShapeExposureLookup(artifact) }
}

function makeResolver(places: Readonly<Record<string, ResolvedPlace[]>>): Resolver {
	return createWOFResolver({
		findPlace: async (query) => (places[query.text.trim().toLowerCase()] ?? []).map((place) => ({ ...place })),
	})
}

function usAddressTree(): AddressTree {
	return {
		raw: "123 Main St, Austin, TX",
		roots: [
			{
				tag: "region",
				value: "TX",
				start: 21,
				end: 23,
				confidence: 0.99,
				children: [
					{
						tag: "locality",
						value: "Austin",
						start: 13,
						end: 19,
						confidence: 0.99,
						children: [
							{
								tag: "street",
								value: "Main St",
								start: 4,
								end: 11,
								confidence: 0.98,
								children: [
									{
										tag: "house_number",
										value: "123",
										start: 0,
										end: 3,
										confidence: 0.99,
										children: [],
									},
								],
							},
						],
					},
				],
			},
		],
	}
}

function usPostcodeFirstTree(): AddressTree {
	return {
		raw: "78701 Austin",
		roots: [
			{
				tag: "locality",
				value: "Austin",
				start: 6,
				end: 12,
				confidence: 0.98,
				children: [
					{
						tag: "postcode",
						value: "78701",
						start: 0,
						end: 5,
						confidence: 0.97,
						children: [],
					},
				],
			},
		],
	}
}

function stubClassifier(
	tree: AddressTree,
	modelIdentity: ModelArtifactIdentity | null = SERVED_MODEL
): GeocodeClassifier {
	return {
		encoder: "byte-stem",
		modelIdentity,
		parse: async () => structuredClone(tree),
	}
}

const AUSTIN_PLACE: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 85_922_583,
	name: "Austin",
	placetype: "locality",
	lat: 30.2672,
	lon: -97.7431,
	country: "US",
	population: 964_254,
	score: 1,
}

const TEXAS_PLACE: ResolvedPlace = {
	...EMPTY_PLACE_FIELDS,
	id: 85_688_753,
	name: "Texas",
	placetype: "region",
	lat: 31.4638,
	lon: -99.3331,
	country: "US",
	population: 29_145_505,
	score: 1,
}

describe("resolveShapeExposureCountry", () => {
	test("prefers resolved countryCode, then localeCountry, then placedCountry, then caller defaultCountry", () => {
		expect(
			resolveShapeExposureCountry({ countryCode: "FR" }, { localeCountry: { country: "US", confidence: 0.99 } }, "DE", {
				country: "GB",
				source: "caller",
			})
		).toBe("FR")

		expect(
			resolveShapeExposureCountry({ countryCode: null }, { localeCountry: { country: "JP", confidence: 0.95 } }, "DE", {
				country: "GB",
				source: "caller",
			})
		).toBe("JP")

		expect(resolveShapeExposureCountry({ countryCode: null }, {}, "de", { country: "GB", source: "caller" })).toBe("DE")

		expect(resolveShapeExposureCountry({ countryCode: null }, {}, null, { country: "gb", source: "caller" })).toBe("GB")

		// Locale-inferred default country must not mask an unresolvable unknown country.
		expect(
			resolveShapeExposureCountry({ countryCode: null }, {}, null, { country: "US", source: "inferred" })
		).toBeNull()
	})
})

describe("geocodeAddress diagnostics.shape_exposure", () => {
	test("omits diagnostics by default and leaves geocode output unchanged when enabled", async () => {
		const resolver = makeResolver({ austin: [AUSTIN_PLACE], tx: [TEXAS_PLACE] })
		const { lookup } = makeExposureIndex(SERVED_MODEL)

		const baseline = await geocodeAddress("123 Main St, Austin, TX", {
			classifier: stubClassifier(usAddressTree()),
			resolver,
			placeCountry: "none",
		})

		expect(baseline.diagnostics).toBeUndefined()

		const withDiag = await geocodeAddress("123 Main St, Austin, TX", {
			classifier: stubClassifier(usAddressTree()),
			resolver,
			placeCountry: "none",
			shapeExposureIndex: lookup,
		})

		expect(GeocodeResultSchema.parse(withDiag)).toBeTruthy()

		expect(withDiag.diagnostics?.shape_exposure).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Observed,
			ordered_shape: "house_number -> street -> locality -> region",
			inferred_country: "US",
			consumed_rows: 12_000,
			observed_globally: true,
			global_consumed_rows: 12_000,
		})

		// Non-behavioral guarantee: coordinates, components, hierarchy, and tier remain identical.
		const { diagnostics: _ignored, ...rest } = withDiag

		expect(rest).toEqual(baseline)
	})

	test("reports unseen in country while surfacing observed_globally: true", async () => {
		const resolver = makeResolver({ austin: [AUSTIN_PLACE] })
		const { lookup } = makeExposureIndex(SERVED_MODEL)

		const result = await geocodeAddress("78701 Austin", {
			classifier: stubClassifier(usPostcodeFirstTree()),
			resolver,
			placeCountry: "none",
			shapeExposureIndex: lookup,
		})

		expect(result.diagnostics?.shape_exposure).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unseen,
			ordered_shape: "postcode -> locality",
			inferred_country: "US",
			consumed_rows: 0,
			observed_globally: true,
			global_consumed_rows: 8500,
		})
	})

	test("reports unknown on model artifact mismatch instead of false unseen", async () => {
		const resolver = makeResolver({ austin: [AUSTIN_PLACE] })
		const { lookup } = makeExposureIndex(OTHER_MODEL)

		const result = await geocodeAddress("78701 Austin", {
			classifier: stubClassifier(usPostcodeFirstTree(), SERVED_MODEL),
			resolver,
			placeCountry: "none",
			shapeExposureIndex: lookup,
		})

		expect(result.diagnostics?.shape_exposure).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: "postcode -> locality",
			inferred_country: "US",
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "artifact_mismatch",
		})
	})

	test("reports unknown when includeShapeExposure is set with no bound index or missing country", async () => {
		const emptyResolver = makeResolver({})
		const { lookup } = makeExposureIndex(SERVED_MODEL)

		const noIndex = await geocodeAddress("78701 Austin", {
			classifier: stubClassifier(usPostcodeFirstTree()),
			resolver: emptyResolver,
			placeCountry: "none",
			includeShapeExposure: true,
		})

		expect(noIndex.diagnostics?.shape_exposure).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: "postcode -> locality",
			inferred_country: null,
			consumed_rows: null,
			observed_globally: null,
			global_consumed_rows: null,
			unknown_reason: "no_exposure_index",
		})

		const missingCountry = await geocodeAddress("78701 Austin", {
			classifier: stubClassifier(usPostcodeFirstTree()),
			resolver: emptyResolver,
			placeCountry: "none",
			shapeExposureIndex: lookup,
		})

		expect(missingCountry.diagnostics?.shape_exposure).toEqual({
			status: SHAPE_EXPOSURE_STATUS.Unknown,
			ordered_shape: "postcode -> locality",
			inferred_country: null,
			consumed_rows: null,
			observed_globally: true,
			global_consumed_rows: 8500,
			unknown_reason: "missing_country",
		})
	})

	test("uses the routed classifier's own modelIdentity when a router switches models", async () => {
		const resolver = makeResolver({ austin: [AUSTIN_PLACE] })
		const { lookup } = makeExposureIndex(SERVED_MODEL)
		const secondary = stubClassifier(usPostcodeFirstTree(), OTHER_MODEL)

		const routed: GeocodeClassifier = {
			encoder: "sentencepiece",
			modelIdentity: SERVED_MODEL,
			forInput: async () => secondary,
			parse: (text, opts) => secondary.parse(text, opts),
		}

		const result = await geocodeAddress("78701 Austin", {
			classifier: routed,
			resolver,
			placeCountry: "none",
			shapeExposureIndex: lookup,
		})

		expect(result.diagnostics?.shape_exposure?.status).toBe(SHAPE_EXPOSURE_STATUS.Unknown)
		expect(result.diagnostics?.shape_exposure?.unknown_reason).toBe("artifact_mismatch")
	})

	test("readShapeExposureIndex loads a serialized JSON artifact from disk", async () => {
		await using dir = await temporaryDirectory("mw-shape-exposure-file-")
		const { artifact } = makeExposureIndex(SERVED_MODEL)
		const path = dir.path("shape-exposure-index.json")

		await writeLocalJSONFile(artifact, path)

		const loaded = await readShapeExposureIndex(path)

		expect(loaded.matchesModel(SERVED_MODEL)).toBe(true)
		expect(loaded.countryCount("US", "house_number -> street -> locality -> region")).toBe(12_000)
		expect(loaded.globalCount("postcode -> locality")).toBe(8500)
	})

	test("createGeocodeSessionOptions defaults shapeExposure to false and accepts shapeExposureIndex and lookup", () => {
		const defaults = createGeocodeSessionOptions()

		expect(defaults.shapeExposure).toBe(false)
		expect(defaults.shapeExposureIndex).toBeUndefined()
		expect(defaults.shapeExposureLookup).toBeUndefined()

		const { lookup } = makeExposureIndex(SERVED_MODEL)

		const configured = createGeocodeSessionOptions({
			shapeExposure: true,
			shapeExposureIndex: "/tmp/shape-exposure-index.json",
			shapeExposureLookup: lookup,
		})

		expect(configured.shapeExposure).toBe(true)
		expect(configured.shapeExposureIndex).toBe("/tmp/shape-exposure-index.json")
		expect(configured.shapeExposureLookup).toBe(lookup)
	})
})
