// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Direct deterministic coordinate, H3 cell, prefixed geohash, display-form DIGIPIN,
 * and standalone full plus-code resolution.
 */

import { GeocodeProfile, GeocodeResultKind, GeocodeResultSchema } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import type { Resolver } from "@mailwoman/core/resolver"
import { getDIGIPIN } from "@mailwoman/spatial/digipin"
import { describe, expect, it, vi } from "vitest"

import type { GeocodeClassifier } from "#geocode/classifier"
import { geocodeAddress } from "#geocode/core"
import { resolveDirectPointQuery } from "#geocode/result/point-query"

describe("resolveDirectPointQuery", () => {
	it("decodes decimal coordinate pairs directly with schema-valid results", () => {
		const cases = [
			{ input: "40.7533, -73.9753", lat: 40.7533, lon: -73.9753 },
			{ input: "-41.2865, 174.7762", lat: -41.2865, lon: 174.7762 },
			{ input: "52.5200, 13.4050", lat: 52.52, lon: 13.405 },
			{ input: "  48.8584, 2.2945  ", lat: 48.8584, lon: 2.2945 },
			{ input: "48.8584 2.2945", lat: 48.8584, lon: 2.2945 },
			{ input: "139.6917, 35.6895", lat: 35.6895, lon: 139.6917 },
		]

		for (const { input, lat, lon } of cases) {
			const result = resolveDirectPointQuery(input)

			expect(result, input).not.toBeNull()

			const parsed = GeocodeResultSchema.parse(result)

			expect(parsed.input, input).toBe(input)
			expect(parsed.lat, input).toBeCloseTo(lat, 6)
			expect(parsed.lon, input).toBeCloseTo(lon, 6)
			expect(parsed.resolution_tier, input).toBe("coordinate")
			expect(parsed.epistemic_status, input).toBe("derived")
			expect(parsed.uncertainty_m, input).toBe(0)
			expect(parsed.postcode, input).toBeNull()
			expect(parsed.components, input).toEqual({})
		}
	})

	it("decodes DMS coordinates, geo URIs with uncertainty, labeled pairs, Maps segments, and GeoJSON Points", () => {
		const dmsCases = [
			{ input: `52°31'12"N 13°24'18"E`, lat: 52.52, lon: 13.405 },
			{ input: `40°42'46"N 74°00'22"W`, lat: 40.712778, lon: -74.006111 },
			{ input: `41°17'11"S 174°46'34"E`, lat: -41.286389, lon: 174.776111 },
		]

		for (const { input, lat, lon } of dmsCases) {
			const result = resolveDirectPointQuery(input)

			expect(result, input).not.toBeNull()
			expect(result!.lat, input).toBeCloseTo(lat, 5)
			expect(result!.lon, input).toBeCloseTo(lon, 5)
			expect(result!.resolution_tier, input).toBe("coordinate")
			expect(result!.epistemic_status, input).toBe("derived")
			expect(result!.uncertainty_m, input).toBe(0)
		}

		const geoWithU = resolveDirectPointQuery("geo:48.8584,2.2945,35;u=10")

		expect(geoWithU).not.toBeNull()
		expect(geoWithU!.lat).toBeCloseTo(48.8584, 6)
		expect(geoWithU!.lon).toBeCloseTo(2.2945, 6)
		expect(geoWithU!.resolution_tier).toBe("coordinate")
		expect(geoWithU!.uncertainty_m).toBe(10)

		const labeled = resolveDirectPointQuery("lat 48.8584 lon 2.2945")

		expect(labeled).toMatchObject({ lat: 48.8584, lon: 2.2945, resolution_tier: "coordinate", uncertainty_m: 0 })

		const maps = resolveDirectPointQuery("@48.8584,2.2945,17z")

		expect(maps).toMatchObject({ lat: 48.8584, lon: 2.2945, resolution_tier: "coordinate", uncertainty_m: 0 })

		const geoJSON = resolveDirectPointQuery(`{"type":"Point","coordinates":[2.2945,48.8584]}`)

		expect(geoJSON).toMatchObject({ lat: 48.8584, lon: 2.2945, resolution_tier: "coordinate", uncertainty_m: 0 })
	})

	it("decodes valid bare and prefixed H3 cells and rejects invalid 15-hex strings", () => {
		const sfPrefixed = resolveDirectPointQuery("h3:8928308280fffff")
		const sfBare = resolveDirectPointQuery("8928308280fffff")
		const berlinPrefixed = resolveDirectPointQuery("h3:891f1d48973ffff")

		for (const result of [sfPrefixed, sfBare, berlinPrefixed]) {
			expect(result).not.toBeNull()
			GeocodeResultSchema.parse(result)
			expect(result!.resolution_tier).toBe("h3")
			expect(result!.epistemic_status).toBe("derived")
			expect(result!.uncertainty_m).toBeGreaterThan(100)
			expect(result!.uncertainty_m).toBeLessThan(300)
			expect(result!.postcode).toBeNull()
		}

		expect(sfPrefixed!.lat).toBeCloseTo(37.776702, 5)
		expect(sfPrefixed!.lon).toBeCloseTo(-122.418459, 5)
		expect(sfBare!.lat).toBe(sfPrefixed!.lat)
		expect(sfBare!.lon).toBe(sfPrefixed!.lon)
		expect(berlinPrefixed!.lat).toBeCloseTo(52.520842, 5)
		expect(berlinPrefixed!.lon).toBeCloseTo(13.409436, 5)

		// Invalid H3 indices that happen to match the 15-hex-character surface shape stay untouched.
		expect(resolveDirectPointQuery("890000000000000")).toBeNull()
		expect(resolveDirectPointQuery("h3:890000000000000")).toBeNull()
		expect(resolveDirectPointQuery("812345678901234")).toBeNull()
	})

	it("decodes prefixed geohashes only and never bare strings", () => {
		const cases = [
			{ input: "gh:dr5rudu", lat: 40.753098, lon: -73.975754 },
			{ input: "gh:u33dc1h", lat: 52.520828, lon: 13.4095 },
			{ input: "gh:rbsm1hh", lat: -41.285934, lon: 174.776688 },
			{ input: "geohash:dqcjqcp", lat: 38.8977, lon: -77.0365 },
		]

		for (const { input, lat, lon } of cases) {
			const result = resolveDirectPointQuery(input)

			expect(result, input).not.toBeNull()
			GeocodeResultSchema.parse(result)
			expect(result!.lat, input).toBeCloseTo(lat, 3)
			expect(result!.lon, input).toBeCloseTo(lon, 3)
			expect(result!.resolution_tier, input).toBe("geohash")
			expect(result!.epistemic_status, input).toBe("derived")
			expect(result!.uncertainty_m, input).toBeGreaterThan(0)
		}

		// Bare geohashes collide with ordinary words and postcodes, so they must never match.
		for (const bare of ["dr5rudu", "u33dc1h", "rbsm1hh", "ezs42", "berlin", "paris"]) {
			expect(resolveDirectPointQuery(bare), bare).toBeNull()
		}
	})

	it("decodes standalone full plus codes directly and leaves short or address-embedded plus codes to the cascade", () => {
		const full = resolveDirectPointQuery("87G8Q23F+8V")

		expect(full).not.toBeNull()
		GeocodeResultSchema.parse(full)
		expect(full!.lat).toBeCloseTo(40.753312, 4)
		expect(full!.lon).toBeCloseTo(-73.975313, 4)
		expect(full!.resolution_tier).toBe("plus_code")
		expect(full!.epistemic_status).toBe("derived")
		expect(full!.uncertainty_m).toBeGreaterThan(0)

		// Short plus codes and codes embedded beside an address need locality resolution + applyPlusCodeOverride.
		expect(resolveDirectPointQuery("Q23F+8V")).toBeNull()
		expect(resolveDirectPointQuery("Q23F+8V New York")).toBeNull()
		expect(resolveDirectPointQuery("VFQ6+92P Managua")).toBeNull()
		expect(resolveDirectPointQuery("El Sauce, 764MVFQ6+92P")).toBeNull()
	})

	it("decodes standalone display-form DIGIPINs with at least one letter and rejects compact, all-digit, or embedded forms", () => {
		const displayOf = (lat: number, lon: number): string => {
			const compact = getDIGIPIN(lat, lon)

			return `${compact.slice(0, 3)}-${compact.slice(3, 6)}-${compact.slice(6)}`
		}

		const cases = [
			{ input: "39J-49L-L8T4", lat: 28.622788, lon: 77.213033 },
			{ input: "  39j-49l-l8t4  ", lat: 28.622788, lon: 77.213033 },
			{ input: displayOf(19.076, 72.8777), lat: 19.076, lon: 72.8777 },
			{ input: displayOf(12.9716, 77.5946), lat: 12.9716, lon: 77.5946 },
			{ input: displayOf(13.0827, 80.2707), lat: 13.0827, lon: 80.2707 },
		]

		for (const { input, lat, lon } of cases) {
			const result = resolveDirectPointQuery(input)

			expect(result, input).not.toBeNull()

			const parsed = GeocodeResultSchema.parse(result)

			expect(parsed.input, input).toBe(input)
			expect(parsed.lat, input).toBeCloseTo(lat, 4)
			expect(parsed.lon, input).toBeCloseTo(lon, 4)
			expect(parsed.resolution_tier, input).toBe("digipin")
			expect(parsed.epistemic_status, input).toBe("derived")
			expect(parsed.uncertainty_m, input).toBeGreaterThanOrEqual(2)
			expect(parsed.uncertainty_m, input).toBeLessThanOrEqual(4)
			expect(parsed.postcode, input).toBeNull()
			expect(parsed.components, input).toEqual({})
		}

		// Compact 10-char tokens, all-digit phone-number lookalikes, invalid alphabet characters,
		// and DIGIPINs embedded beside address text must never match as standalone direct points.
		for (const rejected of [
			"39J49LL8T4",
			"234-567-8923",
			"19J-49L-L8T4",
			"39A-49L-L8T4",
			"39J-49L-L8T4 New Delhi",
			"Dak Bhawan, 39J-49L-L8T4, New Delhi 110001",
			"110001",
		]) {
			expect(resolveDirectPointQuery(rejected), rejected).toBeNull()
		}
	})

	it("decodes standalone bare and prefixed Spatial IDs with 3D altitude and bounds while rejecting slash collisions", () => {
		const cases = [
			{ input: "20/0/931389/412906", lat: 35.681236, lon: 139.767125, alt: 16, bounds: [0, 32] as const },
			{
				input: "spatial-id:20/118/928360/414053",
				lat: 35.3606,
				lon: 138.7274,
				alt: 3792,
				bounds: [3776, 3808] as const,
			},
			{ input: "zfxy:20/-2/931389/412906", lat: 35.681236, lon: 139.767125, alt: -48, bounds: [-64, -32] as const },
			{ input: "-20/0/524288/262144", lat: 89.9997, lon: 45, alt: 16, bounds: [0, 32] as const },
			{ input: "spatial-id:-20/-2/524288/786432", lat: -89.9997, lon: 45, alt: -48, bounds: [-64, -32] as const },
		]

		for (const { input, lat, alt, bounds } of cases) {
			const result = resolveDirectPointQuery(input)

			expect(result, input).not.toBeNull()

			const parsed = GeocodeResultSchema.parse(result)

			expect(parsed.input, input).toBe(input)
			expect(parsed.lat, input).toBeCloseTo(lat, 2)
			expect(parsed.altitude_m, input).toBe(alt)
			expect(parsed.altitude_bounds_m, input).toEqual([bounds[0], bounds[1]])
			expect(parsed.resolution_tier, input).toBe("spatial_id")
			expect(parsed.kind, input).toBe(GeocodeResultKind.GridReference)
			expect(parsed.epistemic_status, input).toBe("derived")
			expect(parsed.uncertainty_m, input).toBeGreaterThanOrEqual(1)
			expect(parsed.components, input).toEqual({})
		}

		// Two-dimensional tiers omit altitude_m and altitude_bounds_m without fabricating elevation.
		const digipin = resolveDirectPointQuery("39J-49L-L8T4")

		expect(digipin?.altitude_m).toBeUndefined()
		expect(digipin?.altitude_bounds_m).toBeUndefined()

		// Dates, fractions, lot numbers, and embedded Spatial IDs must not hijack address resolution.
		for (const rejected of [
			"12/05/2026",
			"2026/05/12/01",
			"10/0/12/2026",
			"02/0/1/1",
			"20/00/12/2026",
			"3/4",
			"Plot 10/2/3/4 Main St",
			"Tokyo 20/0/930992/413456",
			"Tokyo spatial-id:20/0/930992/413456",
			"12/34/56 Prague",
			"36/0/0/0",
		]) {
			expect(resolveDirectPointQuery(rejected), rejected).toBeNull()
		}
	})

	it("returns null for postal addresses, postcodes, grid numbers, out-of-range pairs, and spatial queries", () => {
		for (const input of [
			"",
			"   ",
			"1600 Pennsylvania Ave NW, Washington, DC 20500",
			"10 Downing Street, London SW1A 2AA",
			"5 Hauptstraße, 10115 Berlin",
			"Apt 4, 12 Main St",
			"W330N4361",
			"W330N4361 Main St, Pewaukee, WI",
			"90210",
			"SW1A 1AA",
			"10115",
			"12 34",
			"100, 200",
			"coffee shop near me",
			"sushi in london",
			"wof:85633793",
			"39J49LL8T4",
			"234-567-8923",
		]) {
			expect(resolveDirectPointQuery(input), input).toBeNull()
		}
	})
})

describe("geocodeAddress direct point short-circuit", () => {
	it("resolves coordinates, H3 cells, prefixed geohashes, display-form DIGIPINs, and full plus codes without calling the neural parser or resolver", async () => {
		const parse = vi.fn<GeocodeClassifier["parse"]>(() => {
			throw new Error("neural parser must not run for direct point inputs")
		})

		const resolveTree = vi.fn<Resolver["resolveTree"]>(() => {
			throw new Error("gazetteer resolver must not run for direct point inputs")
		})

		const classifyKind = vi.fn(() => {
			throw new Error("POI kind classifier must not run for direct point inputs")
		})

		const classifier: GeocodeClassifier = { parse }
		const resolver: Resolver = { resolveTree, artifactCoverage: null }

		for (const [input, expectedTier] of [
			["40.7533, -73.9753", "coordinate"],
			[`52°31'12"N 13°24'18"E`, "coordinate"],
			["h3:8928308280fffff", "h3"],
			["8928308280fffff", "h3"],
			["gh:dr5rudu", "geohash"],
			["39J-49L-L8T4", "digipin"],
			["87G8Q23F+8V", "plus_code"],
			["20/0/930992/413456", "spatial_id"],
			["spatial-id:-20/0/524288/262144", "spatial_id"],
		] as const) {
			const result = await geocodeAddress(input, {
				classifier,
				resolver,
				placeCountry: "none",
				classifyKind,
			})

			expect(result.resolution_tier, input).toBe(expectedTier)
			expect(result.kind, input).toBe(GeocodeResultKind.GridReference)
			expect(result.epistemic_status, input).toBe("derived")
			expect(result.lat, input).not.toBeNull()
			expect(result.lon, input).not.toBeNull()
		}

		expect(parse).not.toHaveBeenCalled()
		expect(resolveTree).not.toHaveBeenCalled()
		expect(classifyKind).not.toHaveBeenCalled()
	})

	it("withholds coordinates under profile=legal for every standalone grid reference without running the parser", async () => {
		const parse = vi.fn<GeocodeClassifier["parse"]>(() => {
			throw new Error("neural parser must not run for standalone grid references under legal profile")
		})

		const resolveTree = vi.fn<Resolver["resolveTree"]>(() => {
			throw new Error("gazetteer resolver must not run for standalone grid references under legal profile")
		})

		const classifier: GeocodeClassifier = { parse }
		const resolver: Resolver = { resolveTree, artifactCoverage: null }

		for (const [input, suppressedTier] of [
			["39J-49L-L8T4", "digipin"],
			["87G8Q23F+8V", "plus_code"],
			["20/0/930992/413456", "spatial_id"],
			["h3:8928308280fffff", "h3"],
			["gh:dr5rudu", "geohash"],
			["40.7533, -73.9753", "coordinate"],
		] as const) {
			const result = await geocodeAddress(input, {
				classifier,
				resolver,
				placeCountry: "none",
				profile: GeocodeProfile.Legal,
			})

			const parsed = GeocodeResultSchema.parse(result)

			expect(parsed.lat, input).toBeNull()
			expect(parsed.lon, input).toBeNull()
			expect(parsed.resolution_tier, input).toBe("admin")
			expect(parsed.kind, input).toBe(GeocodeResultKind.GridReference)
			expect(parsed.epistemic_status, input).toBe("unresolved")
			expect(parsed.uncertainty_m, input).toBeNull()

			expect(parsed.intent_markers, input).toEqual([
				expect.objectContaining({
					code: QueryIntentCode.GridReferenceWithheld,
					mechanism: "profile:legal",
					evidence: { profile: GeocodeProfile.Legal, suppressed_tier: suppressedTier },
				}),
			])
		}

		expect(parse).not.toHaveBeenCalled()
		expect(resolveTree).not.toHaveBeenCalled()
	})
})
