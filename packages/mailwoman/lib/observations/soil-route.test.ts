// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The soil-capability route on the geocode path, exercised through `geocodeAddress`
 *   with mock classifier and resolver deps and a fixture-built layer.
 *
 *   The first test checks the rollback contract.
 *   With the layer absent, the geocode result must match a run where the field was never built.
 *   Rollback satisfies that contract by removing the argument.
 *
 *   A rated cell becomes one additive marker with the verdict's top kind
 *   and the share supporting its class.
 *   A mapped-but-unrated cell produces the same marker without a class
 *   and includes the shares that explain the absence.
 *   A location outside every survey area produces no marker.
 */

import type { QueryKind } from "@mailwoman/core/pipeline"
import type { Resolver } from "@mailwoman/core/resolver"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { buildSoilDatabase } from "@mailwoman/soil/sdk/build-soil"
import {
	FIXTURE_ORIGIN,
	FIXTURE_SIDE,
	fixtureAttributes,
	fixtureDelineations,
	fixtureOutline,
	fixtureSource,
} from "@mailwoman/soil/sdk/test-kit"
import type { PathBuilder } from "path-ts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { geocodeAddress, type GeocodeClassifier, type GeocodeDeps } from "#geocode"
import { createSoilCapabilityRoute } from "#observations"

function node(partial: Partial<AddressNode> & Pick<AddressNode, "tag" | "value">): AddressNode {
	return { start: 0, end: 0, confidence: 1, children: [], ...partial }
}

/**
 * The kind the mock classifier reports: a designation marker must name the verdict's
 * own top kind because a designation isn't raised by intent.
 */
const TEST_VERDICT_KIND: QueryKind = "locality_only"

/**
 * A minimal always-resolves engine answering at `latitude`/`longitude`,
 * so the coordinate the route is handed is the one the test chose.
 */
function testDeps(latitude: number, longitude: number): GeocodeDeps {
	const classifier: GeocodeClassifier = {
		parse: async (text) => ({ raw: text, roots: [node({ tag: "locality", value: "Testtown" })] }),
	}

	const resolver: Resolver = {
		resolveTree: async (tree) => ({
			raw: tree.raw,
			roots: [
				node({
					tag: "locality",
					value: "Testtown",
					lat: latitude,
					lon: longitude,
					placeID: "wof:999",
					metadata: { resolver_name: "Testtown", resolver_country: "US" },
				}),
			],
		}),
		artifactCoverage: null,
	}

	return {
		classifier,
		resolver,
		placeCountry: "none",
		classifyKind: async () => ({ kind: TEST_VERDICT_KIND, confidence: 1, alternatives: [], intentMarkers: null }),
	}
}

const INPUT = "Testtown"

/**
 * Inside the mixed map unit — 45/35/20 across three capability classes.
 */
const INSIDE_MIXED = {
	latitude: FIXTURE_ORIGIN.lat + FIXTURE_SIDE / 2,
	longitude: FIXTURE_ORIGIN.lon + 0.5 * FIXTURE_SIDE,
}

/**
 * Inside the unrated map unit — the survey mapped this ground and assigned no rating here.
 */
const INSIDE_UNRATED = {
	latitude: FIXTURE_ORIGIN.lat + FIXTURE_SIDE / 2,
	longitude: FIXTURE_ORIGIN.lon + 3.5 * FIXTURE_SIDE,
}

/**
 * Outside every built survey area.
 */
const OUTSIDE_SURVEY = { latitude: FIXTURE_ORIGIN.lat + 5, longitude: FIXTURE_ORIGIN.lon + 5 }

let scratch: TemporaryDirectory
let databasePath: PathBuilder

beforeAll(async () => {
	scratch = await temporaryDirectory("mw-soil-route-")
	databasePath = scratch.path("soil.db")

	const delineations = fixtureDelineations()

	await buildSoilDatabase({
		areas: [
			{
				attributes: fixtureAttributes(),
				outline: fixtureOutline(),
				source: fixtureSource(delineations),
				declaredFeatureCount: delineations.length,
			},
		],
		region: "xx",
		out: databasePath,
		sourceVintage: "2025-09-09",
		buildCmd: "vitest",
		buildSHA: "fixture",
		createdAt: "2026-08-28T00:00:00.000Z",
		indexResolution: 9,
		coverageResolution: 6,
		inProcess: true,
	})
})

afterAll(() => scratch[Symbol.asyncDispose]())

describe("#1991: the soil-capability route on the geocode path", () => {
	it("with the layer absent, the result is byte-identical to a run with the route attached minus its marker", async () => {
		const route = createSoilCapabilityRoute({ databasePath })

		try {
			const bare = await geocodeAddress(INPUT, testDeps(INSIDE_MIXED.latitude, INSIDE_MIXED.longitude))

			const withRoute = await geocodeAddress(INPUT, {
				...testDeps(INSIDE_MIXED.latitude, INSIDE_MIXED.longitude),
				soilCapabilityRoute: route,
			})

			expect(bare.intent_markers).toEqual([])
			expect(withRoute.intent_markers).toHaveLength(1)

			const { intent_markers: withMarker, ...restWithRoute } = withRoute
			const { intent_markers: withoutMarker, ...restBare } = bare

			expect(withMarker).toHaveLength(1)
			expect(withoutMarker).toEqual([])
			expect(restWithRoute).toEqual(restBare)
		} finally {
			route[Symbol.dispose]()
		}
	})

	it("carries the class WITH the share it rests on, and never the class alone", async () => {
		const route = createSoilCapabilityRoute({ databasePath })

		try {
			const result = await geocodeAddress(INPUT, {
				...testDeps(INSIDE_MIXED.latitude, INSIDE_MIXED.longitude),
				soilCapabilityRoute: route,
			})

			const marker = result.intent_markers![0]!

			expect(marker.code).toBe("authority_designation")
			expect(marker.mechanism).toBe("layer:soil_capability")
			expect(marker.kind).toBe(TEST_VERDICT_KIND)

			const evidence = marker.evidence as Record<string, unknown>

			expect(evidence.topClass).toBe("2")
			// A 45% plurality: reporting the class without this number would manufacture
			// certainty nrcs itself declines to manufacture.
			expect(evidence.topClassShare as number).toBeLessThan(0.5)
			expect(marker.message).toMatch(/not whether the land can be farmed/u)
			expect(marker.message).toMatch(/% of the cell/u)
		} finally {
			route[Symbol.dispose]()
		}
	})

	it("carries the survey vintage beside the refresh, so a 2025 date never reads as the survey's currency", async () => {
		const route = createSoilCapabilityRoute({ databasePath })

		try {
			const result = await geocodeAddress(INPUT, {
				...testDeps(INSIDE_MIXED.latitude, INSIDE_MIXED.longitude),
				soilCapabilityRoute: route,
			})

			const evidence = result.intent_markers![0]!.evidence as Record<string, Record<string, unknown>>

			expect(evidence.surveyArea!.saverest).toBe("2025-09-09")
			expect(evidence.surveyArea!.surveySourceDate).toBe("1960")
			expect(evidence.layer!.attribution).toMatch(/Natural Resources Conservation Service/u)
		} finally {
			route[Symbol.dispose]()
		}
	})

	it("reports a mapped-but-unrated cell as a reading with no class rather than as a low one", async () => {
		const route = createSoilCapabilityRoute({ databasePath })

		try {
			const result = await geocodeAddress(INPUT, {
				...testDeps(INSIDE_UNRATED.latitude, INSIDE_UNRATED.longitude),
				soilCapabilityRoute: route,
			})

			const evidence = result.intent_markers![0]!.evidence as Record<string, unknown>
			const distribution = evidence.distribution as Record<string, number>

			expect(evidence.reading).toBe("designated_no_rating")
			expect(evidence.topClass).toBeNull()
			expect(distribution.unratedShare).toBeGreaterThan(0.9)
		} finally {
			route[Symbol.dispose]()
		}
	})

	it("raises NOTHING outside every built survey area", async () => {
		const route = createSoilCapabilityRoute({ databasePath })

		try {
			const result = await geocodeAddress(INPUT, {
				...testDeps(OUTSIDE_SURVEY.latitude, OUTSIDE_SURVEY.longitude),
				soilCapabilityRoute: route,
			})

			// An advisory here would report an unmeasured survey.
			expect(result.intent_markers).toEqual([])

			expect(route.observe(OUTSIDE_SURVEY.latitude, OUTSIDE_SURVEY.longitude)).toEqual({
				fired: false,
				refusal: "outside_surveyed_area",
			})
		} finally {
			route[Symbol.dispose]()
		}
	})

	it("names its silence when the geocode reached no coordinate", () => {
		const route = createSoilCapabilityRoute({ databasePath })

		try {
			expect(route.observe(null, null)).toEqual({ fired: false, refusal: "no_coordinate" })
		} finally {
			route[Symbol.dispose]()
		}
	})
})
