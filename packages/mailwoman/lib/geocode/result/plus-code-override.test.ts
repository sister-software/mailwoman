// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A plus code is a coordinate claim, never a component: the override evicts the token from the slot the parse
 *   gave it and the next span of that tag takes the slot, in both projections.
 */

import type { BIOLabel } from "@mailwoman/codex/component"
import { buildAddressTree, firstNodeWhere, type DecoderToken } from "@mailwoman/core/decoder"
import { GeocodeProfile, type GeocodeResult, GeocodeResultKind } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { EMPTY_PLACE_FIELDS, type ResolvedPlace, type ResolverBackend } from "@mailwoman/core/resolver"
import { describe, expect, it, vi } from "vitest"

import { applyPlusCodeOverride } from "#geocode/result/plus-code-override"

function tok(piece: string, start: number, end: number, label: BIOLabel): DecoderToken {
	return { piece, start, end, label, confidence: 0.9 }
}

const RAW = "Simpson's Field, 5G8H+8F5, Douglas, Isle of Man IM2 4RE, Isle of Man"

describe("applyPlusCodeOverride", () => {
	it("evicts the code from the postcode slot and seats the real postcode in both projections", async () => {
		const tree = buildAddressTree(RAW, [
			tok("Simpson's Field", 0, 15, "B-venue"),
			tok("5G8H+8F5", 17, 25, "B-postcode"),
			tok("Douglas", 27, 34, "B-locality"),
			tok("Isle of Man", 36, 47, "B-region"),
			tok("IM2 4RE", 48, 55, "B-postcode"),
			tok("Isle of Man", 57, 68, "B-country"),
		])

		const result = {
			components: { venue: "Simpson's Field", postcode: "5G8H+8F5", locality: "Douglas" },
			lat: 54.15,
			lon: -4.48,
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: "Douglas",
			region: "Isle of Man",
			postcode: "5G8H+8F5",
			house_number: null,
			street: null,
			venue: "Simpson's Field",
			dependent_locality: null,
			unit: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, RAW, tree)

		expect(result.postcode).toBe("IM2 4RE")
		expect(result.components.postcode).toBe("IM2 4RE")
		expect(result.venue).toBe("Simpson's Field")
	})

	it("clears the register row's stamp once the plus code replaces its coordinate", async () => {
		const tree = buildAddressTree(RAW, [
			tok("Simpson's Field", 0, 15, "B-venue"),
			tok("5G8H+8F5", 17, 25, "B-postcode"),
			tok("Douglas", 27, 34, "B-locality"),
		])

		const result = {
			components: { venue: "Simpson's Field", postcode: "5G8H+8F5", locality: "Douglas" },
			lat: 54.15,
			lon: -4.48,
			resolution_tier: "address_point",
			epistemic_status: "observed",
			coordinate_source: { source: "openstreetmap:im", release: "2026-08-06" },
			uncertainty_m: 1,
		} as GeocodeResult

		await applyPlusCodeOverride(result, RAW, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.coordinate_source).toBeNull()
	})

	function resultFor(postcode: string): GeocodeResult {
		return {
			components: { postcode, locality: "El Sauce" },
			lat: 12.9,
			lon: -86.5,
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: "El Sauce",
			postcode,
			coordinate_source: null,
		} as GeocodeResult
	}

	it("decodes a full code beside punctuation, which the specification reads as a code", async () => {
		for (const [input, start] of [
			["El Sauce, (764MVFQ6+92P)", 11],
			["El Sauce 764MVFQ6+92P.", 9],
			["El Sauce, 764MVFQ6+92P", 10],
		] as const) {
			const tree = buildAddressTree(input, [
				tok("El Sauce", 0, 8, "B-locality"),
				tok("764MVFQ6+92P", start, start + 12, "B-postcode"),
			])

			const result = resultFor("764MVFQ6+92P")

			await applyPlusCodeOverride(result, input, tree)

			expect(result.resolution_tier, input).toBe("plus_code")
			expect(result.lat, input).toBeCloseTo(12.8884, 3)
			expect(result.lon, input).toBeCloseTo(-86.5399, 3)
			expect(result.postcode, input).toBeNull()
		}
	})

	it("removes a token with an odd count of digits before the separator and decodes nothing", async () => {
		// The validator rejects 3, 5 and 7 digits with `invalid_prefix_length`; the override still evicts the token.
		for (const code of ["VFQ+92P", "VFQ6M+92", "VFQ6M7X+92"]) {
			const input = `El Sauce, ${code}`

			const tree = buildAddressTree(input, [
				tok("El Sauce", 0, 8, "B-locality"),
				tok(code, 10, 10 + code.length, "B-postcode"),
			])

			const result = resultFor(code)

			await applyPlusCodeOverride(result, input, tree)

			expect(result.postcode, code).toBeNull()
			expect(result.resolution_tier, code).toBe("admin")
			expect(result.lat, code).toBe(12.9)
		}
	})

	it("leaves a result alone when the input holds no plus code", async () => {
		const input = "El Sauce, 11001"
		const tree = buildAddressTree(input, [tok("El Sauce", 0, 8, "B-locality"), tok("11001", 10, 15, "B-postcode")])
		const result = resultFor("11001")

		await applyPlusCodeOverride(result, input, tree)

		expect(result.postcode).toBe("11001")
		expect(result.resolution_tier).toBe("admin")
	})

	function place(id: number, name: string, country: string, lat: number, lon: number): ResolvedPlace {
		return {
			...EMPTY_PLACE_FIELDS,
			id,
			name,
			placetype: "locality",
			country,
			lat,
			lon,
			score: 1,
		}
	}

	it("strips a short plus code from a merged venue span and resolves the locality reference", async () => {
		const input = "GV2G+75 London, United Kingdom"

		const tree = buildAddressTree(input, [
			tok("GV2G+75 London", 0, 14, "B-venue"),
			tok("United Kingdom", 16, 30, "B-country"),
		])

		const countryNode = tree.roots.find((n) => n.tag === "country")!
		countryNode.lat = 54
		countryNode.lon = -2
		countryNode.metadata = { resolver_country: "GB" }

		const result = {
			components: { venue: "GV2G+75 London", country: "United Kingdom" },
			lat: 54,
			lon: -2,
			countryCode: "GB",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: null,
			region: null,
			postcode: null,
			house_number: null,
			street: null,
			venue: "GV2G+75 London",
			dependent_locality: null,
			unit: null,
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async (query) => {
			if (query.text === "London" && query.country === "GB") {
				return [place(101_750_367, "London", "GB", 51.5074, -0.1278)]
			}

			return []
		})

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(findPlace).toHaveBeenCalledWith(expect.objectContaining({ text: "London", country: "GB" }))
		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(51.5006875, 5)
		expect(result.lon).toBeCloseTo(-0.1245625, 5)
		expect(result.venue).toBe("London")
		expect(result.components.venue).toBe("London")
	})

	it("recovers a short plus code merged into an unresolved locality span using region context", async () => {
		const input = "QHFJ+X6 San Francisco, CA"

		const tree = buildAddressTree(input, [
			tok("QHFJ+X6 San Francisco", 0, 21, "B-locality"),
			tok("CA", 23, 25, "B-region"),
		])

		const regionNode = firstNodeWhere(tree.roots, (n) => n.tag === "region")!
		regionNode.sourceID = "region:85688637"
		regionNode.lat = 37.1661
		regionNode.lon = -119.4494
		regionNode.metadata = { resolver_country: "US" }

		const result = {
			components: { locality: "QHFJ+X6 San Francisco", region: "CA" },
			lat: 37.1661,
			lon: -119.4494,
			countryCode: "US",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: "QHFJ+X6 San Francisco",
			region: "CA",
			postcode: null,
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: null,
			unit: null,
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async (query) => {
			// Simulate county-parented locality: strict parentID misses, regionQualifier retry hits.
			if (query.parentID != null) return []

			if (query.text === "San Francisco" && query.country === "US" && query.regionQualifier === "CA") {
				return [
					{
						...place(85_922_583, "San Francisco", "US", 37.7749, -122.4194),
						containedByQualifier: true,
					},
				]
			}

			return []
		})

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(37.7749375, 5)
		expect(result.lon).toBeCloseTo(-122.4194375, 5)
		expect(result.locality).toBe("San Francisco")
		expect(result.components.locality).toBe("San Francisco")
	})

	it("decodes a full global plus code without consulting findPlace", async () => {
		const input = "87G8Q23F+8V"
		const tree = buildAddressTree(input, [tok("87G8Q23F+8V", 0, 11, "B-postcode")])

		const result = {
			components: { postcode: "87G8Q23F+8V" },
			lat: null,
			lon: null,
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: null,
			postcode: "87G8Q23F+8V",
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async () => [])

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(findPlace).not.toHaveBeenCalled()
		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(40.7533125, 5)
		expect(result.lon).toBeCloseTo(-73.9753125, 5)
	})

	it("recovers a short plus code against a county reference when locality lookup misses", async () => {
		const input = "Jl. Lintas Flores No. 5jr4+7gg, Kabupaten Manggarai Timur, Indonesia"

		const tree = buildAddressTree(input, [
			tok("Jl. Lintas Flores No. 5jr4", 0, 26, "B-street"),
			tok("7gg", 27, 30, "B-house_number"),
			tok("Kabupaten Manggarai Timur", 32, 57, "B-locality"),
			tok("Indonesia", 59, 68, "B-country"),
		])

		const countryNode = tree.roots.find((n) => n.tag === "country")!
		countryNode.lat = -1.003189
		countryNode.lon = 101.972332

		countryNode.metadata = {
			resolver_country: "ID",
			resolver_bbox: { minLat: -11.0076, maxLat: 5.9012, minLon: 95.0112, maxLon: 141.025 },
		}

		const result = {
			components: {
				country: "Indonesia",
				locality: "Kabupaten Manggarai Timur",
				street: "Jl. Lintas Flores No. 5jr4",
				house_number: "7gg",
			},
			lat: -1.003189,
			lon: 101.972332,
			countryCode: "ID",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: "Kabupaten Manggarai Timur",
			region: null,
			postcode: null,
			house_number: "7gg",
			street: "Jl. Lintas Flores No. 5jr4",
			venue: null,
			dependent_locality: null,
			unit: null,
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async (query) => {
			if (query.text === "Kabupaten Manggarai Timur" && query.placetype === "county" && query.country === "ID") {
				return [
					{
						...place(1_108_796_849, "Manggarai Timur", "ID", -8.570159, 120.691208),
						placetype: "county",
						bbox: { minLat: -8.87862, maxLat: -8.24812, minLon: 120.498485, maxLon: 120.949989 },
					},
				]
			}

			return []
		})

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(findPlace).toHaveBeenCalledWith(
			expect.objectContaining({ text: "Kabupaten Manggarai Timur", placetype: "county", country: "ID" })
		)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(-8.8093125, 5)
		expect(result.lon).toBeCloseTo(120.606328125, 5)
		expect(result.street).toBe("Jl. Lintas Flores No.")
		expect(result.components.street).toBe("Jl. Lintas Flores No.")
		expect(result.house_number).toBeNull()
		expect(result.components.house_number).toBeUndefined()
	})

	it("prefers a locality match on a later segment over a county match on an earlier segment", async () => {
		const input = "5JR4+7GG, EarlyCounty, Ruteng, Indonesia"

		const tree = buildAddressTree(input, [
			tok("5JR4+7GG", 0, 8, "B-postcode"),
			tok("EarlyCounty", 10, 21, "B-venue"),
			tok("Ruteng", 23, 29, "B-locality"),
			tok("Indonesia", 31, 40, "B-country"),
		])

		const countryNode = tree.roots.find((n) => n.tag === "country")!
		countryNode.lat = -1.003189
		countryNode.lon = 101.972332

		countryNode.metadata = {
			resolver_country: "ID",
			resolver_bbox: { minLat: -11.0076, maxLat: 5.9012, minLon: 95.0112, maxLon: 141.025 },
		}

		const result = {
			components: { postcode: "5JR4+7GG", venue: "EarlyCounty", locality: "Ruteng", country: "Indonesia" },
			lat: -1.003189,
			lon: 101.972332,
			countryCode: "ID",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: "Ruteng",
			postcode: "5JR4+7GG",
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async (query) => {
			if (query.text === "EarlyCounty" && query.placetype === "county") {
				return [{ ...place(1, "EarlyCounty", "ID", -6.2, 106.8), placetype: "county" }]
			}

			if (query.text === "Ruteng" && query.placetype === "locality") {
				return [place(2, "Ruteng", "ID", -8.6136, 120.4644)]
			}

			return []
		})

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(-8.8093125, 5)
		expect(result.lon).toBeCloseTo(120.606328125, 5)
	})

	it("refuses a large country centroid when a short plus code has no resolved locality or county", async () => {
		const input = "Lake 2, H7WF+2H8, Tanubada Central Province, Papua New Guinea"

		const tree = buildAddressTree(input, [
			tok("Lake 2", 0, 6, "B-locality"),
			tok("H7WF+2H8", 8, 16, "B-postcode"),
			tok("Tanubada Central Province", 18, 43, "B-region"),
			tok("Papua New Guinea", 45, 61, "B-country"),
		])

		const countryNode = tree.roots.find((n) => n.tag === "country")!
		countryNode.lat = -5.695438
		countryNode.lon = 143.910495

		countryNode.metadata = {
			resolver_country: "PG",
			resolver_bbox: { minLat: -11.654, maxLat: -1.3115, minLon: 140.842, maxLon: 155.9679 },
		}

		const result = {
			components: {
				locality: "Lake 2",
				postcode: "H7WF+2H8",
				region: "Tanubada Central Province",
				country: "Papua New Guinea",
			},
			lat: -5.695438,
			lon: 143.910495,
			countryCode: "PG",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: "Lake 2",
			region: "Tanubada Central Province",
			postcode: "H7WF+2H8",
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async () => [])

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBe(-5.695438)
		expect(result.lon).toBe(143.910495)
		expect(result.uncertainty_m).toBeNull()
		expect(result.postcode).toBeNull()
		expect(result.components.postcode).toBeUndefined()
	})

	it("refuses a multi-degree region centroid and an oversized county bounding box", async () => {
		const input = "H7WF+2H8, Central Province, Papua New Guinea"

		const tree = buildAddressTree(input, [
			tok("H7WF+2H8", 0, 8, "B-postcode"),
			tok("Central Province", 10, 26, "B-region"),
			tok("Papua New Guinea", 28, 44, "B-country"),
		])

		const regionNode = firstNodeWhere(tree.roots, (n) => n.tag === "region")!
		regionNode.lat = -8.5336
		regionNode.lon = 146.9302

		regionNode.metadata = {
			resolver_country: "PG",
			resolver_bbox: { minLat: -10.35, maxLat: -7.75, minLon: 146.1, maxLon: 149.4 },
		}

		const result = {
			components: { postcode: "H7WF+2H8", region: "Central Province", country: "Papua New Guinea" },
			lat: -8.5336,
			lon: 146.9302,
			countryCode: "PG",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: null,
			region: "Central Province",
			postcode: "H7WF+2H8",
			coordinate_source: null,
		} as GeocodeResult

		const findPlace = vi.fn<ResolverBackend["findPlace"]>(async (query) => {
			if (query.placetype === "county") {
				return [
					{
						...place(99, "Oversized County", "PG", -8.5, 146.9),
						placetype: "county",
						bbox: { minLat: -10.5, maxLat: -6.5, minLon: 145, maxLon: 149 },
					},
				]
			}

			return []
		})

		await applyPlusCodeOverride(result, input, tree, { findPlace })

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBe(-8.5336)
		expect(result.lon).toBe(146.9302)
	})

	it("recovers a short plus code against a microstate country whose bounding box fits the prefix window", async () => {
		const input = "5G8H+8F5, Isle of Man"

		const tree = buildAddressTree(input, [tok("5G8H+8F5", 0, 8, "B-postcode"), tok("Isle of Man", 10, 21, "B-country")])

		const countryNode = tree.roots.find((n) => n.tag === "country")!
		countryNode.lat = 54.255204
		countryNode.lon = -4.49708

		countryNode.metadata = {
			resolver_country: "IM",
			resolver_bbox: { minLat: 54.045, maxLat: 54.42, minLon: -4.82, maxLon: -4.2967 },
		}

		const result = {
			components: { postcode: "5G8H+8F5", country: "Isle of Man" },
			lat: 54.255204,
			lon: -4.49708,
			countryCode: "IM",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: null,
			postcode: "5G8H+8F5",
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, input, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(54.1657625, 5)
		expect(result.lon).toBeCloseTo(-4.471265625, 5)
	})

	it("recovers a short plus code against a resolved subregion node whose bounding box fits the prefix window", async () => {
		const input = "5JR4+7GG, Kabupaten Manggarai Timur, Indonesia"

		const tree = buildAddressTree(input, [
			tok("5JR4+7GG", 0, 8, "B-postcode"),
			tok("Kabupaten Manggarai Timur", 10, 35, "B-subregion"),
			tok("Indonesia", 37, 46, "B-country"),
		])

		const subregionNode = firstNodeWhere(tree.roots, (n) => n.tag === "subregion")!
		subregionNode.lat = -8.570159
		subregionNode.lon = 120.691208

		subregionNode.metadata = {
			resolver_country: "ID",
			resolver_bbox: { minLat: -8.87862, maxLat: -8.24812, minLon: 120.498485, maxLon: 120.949989 },
		}

		const result = {
			components: { postcode: "5JR4+7GG", subregion: "Kabupaten Manggarai Timur", country: "Indonesia" },
			lat: -8.570159,
			lon: 120.691208,
			countryCode: "ID",
			resolution_tier: "admin",
			epistemic_status: "derived",
			uncertainty_m: null,
			locality: null,
			postcode: "5JR4+7GG",
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, input, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(-8.8093125, 5)
		expect(result.lon).toBeCloseTo(120.606328125, 5)
	})

	it("evicts a full plus code split across venue and street while preserving Block A and Unit 3", async () => {
		const input = "7JVW52GR+2V Block A Unit 3"

		const tree = buildAddressTree(input, [
			tok("7JVW", 0, 4, "B-venue"),
			tok("52GR+2V Block A", 4, 19, "B-street"),
			tok("Unit 3", 20, 26, "B-unit"),
		])

		const result = {
			components: { venue: "7JVW", street: "52GR+2V Block A", unit: "Unit 3" },
			dropped_components: null,
			lat: null,
			lon: null,
			resolution_tier: "admin",
			epistemic_status: "unresolved",
			uncertainty_m: null,
			locality: null,
			region: null,
			postcode: null,
			house_number: null,
			street: "52GR+2V Block A",
			venue: "7JVW",
			dependent_locality: null,
			unit: "Unit 3",
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, input, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.epistemic_status).toBe("derived")
		expect(result.lat).toBeCloseTo(27.1750625, 5)
		expect(result.lon).toBeCloseTo(78.0421875, 5)
		expect(result.venue).toBeNull()
		expect(result.components.venue).toBeUndefined()
		expect(result.street).toBe("Block A")
		expect(result.components.street).toBe("Block A")
		expect(result.unit).toBe("Unit 3")
		expect(result.components.unit).toBe("Unit 3")
	})

	it("preserves house_number and building_name suffixes on hybrid short plus-code inputs", async () => {
		const input = "89XJ+8MM House 2B, Many Farms, AZ"

		const tree = buildAddressTree(input, [
			tok("89XJ+8MM", 0, 8, "B-house_number"),
			tok("House", 9, 14, "B-building_name"),
			tok("2B", 15, 17, "B-house_number"),
			tok("Many Farms", 19, 29, "B-locality"),
			tok("AZ", 31, 33, "B-region"),
		])

		const localityNode = firstNodeWhere(tree.roots, (n) => n.tag === "locality")!
		localityNode.lat = 36.350689
		localityNode.lon = -109.62659

		const result = {
			components: {
				house_number: "89XJ+8MM",
				building_name: "House",
				locality: "Many Farms",
				region: "AZ",
			},
			dropped_components: [{ tag: "house_number", value: "2B", kept: "89XJ+8MM" }],
			lat: 36.350689,
			lon: -109.62659,
			countryCode: "US",
			resolution_tier: "admin",
			epistemic_status: "observed",
			uncertainty_m: null,
			locality: "Many Farms",
			region: "AZ",
			postcode: null,
			house_number: "89XJ+8MM",
			street: null,
			venue: null,
			dependent_locality: null,
			unit: null,
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, input, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(36.3483375, 5)
		expect(result.lon).toBeCloseTo(-109.618328125, 5)
		expect(result.house_number).toBe("2B")
		expect(result.components.house_number).toBe("2B")
		expect(result.components.building_name).toBe("House")
		expect(result.dropped_components).toBeNull()
	})

	it("preserves unit and building_name when a plus code is merged into their spans", async () => {
		const unitInput = "849VCWC8+R9 Apt 4B, Mountain View, CA"

		const unitTree = buildAddressTree(unitInput, [
			tok("849VCWC8+R9 Apt 4B", 0, 18, "B-unit"),
			tok("Mountain View", 20, 33, "B-locality"),
			tok("CA", 35, 37, "B-region"),
		])

		const unitResult = {
			components: { unit: "849VCWC8+R9 Apt 4B", locality: "Mountain View", region: "CA" },
			dropped_components: null,
			lat: 37.413921,
			lon: -122.085078,
			countryCode: "US",
			resolution_tier: "admin",
			epistemic_status: "observed",
			uncertainty_m: null,
			locality: "Mountain View",
			region: "CA",
			postcode: null,
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: null,
			unit: "849VCWC8+R9 Apt 4B",
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(unitResult, unitInput, unitTree)

		expect(unitResult.resolution_tier).toBe("plus_code")
		expect(unitResult.lat).toBeCloseTo(37.4220625, 5)
		expect(unitResult.lon).toBeCloseTo(-122.0840625, 5)
		expect(unitResult.unit).toBe("Apt 4B")
		expect(unitResult.components.unit).toBe("Apt 4B")

		const buildingInput = "7JVW52GR+2V Block A Unit 3"

		const buildingTree = buildAddressTree(buildingInput, [
			tok("7JVW52GR+2V Block A", 0, 19, "B-building_name"),
			tok("Unit 3", 20, 26, "B-unit"),
		])

		const buildingResult = {
			components: { building_name: "7JVW52GR+2V Block A", unit: "Unit 3" },
			dropped_components: null,
			lat: null,
			lon: null,
			resolution_tier: "admin",
			epistemic_status: "unresolved",
			uncertainty_m: null,
			locality: null,
			region: null,
			postcode: null,
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: null,
			unit: "Unit 3",
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(buildingResult, buildingInput, buildingTree)

		expect(buildingResult.resolution_tier).toBe("plus_code")
		expect(buildingResult.components.building_name).toBe("Block A")
		expect(buildingResult.unit).toBe("Unit 3")
		expect(buildingResult.components.unit).toBe("Unit 3")
	})

	it("reassembles result.street without a plus-code fragment placed in street_prefix", async () => {
		const input = "7JVW52GR+2V Block A Unit 3"

		const tree = buildAddressTree(input, [
			tok("7JVW52GR+2V", 0, 11, "B-street_prefix"),
			tok("Block A", 12, 19, "B-street"),
			tok("Unit 3", 20, 26, "B-unit"),
		])

		const result = {
			components: { street_prefix: "7JVW52GR+2V", street: "Block A", unit: "Unit 3" },
			dropped_components: null,
			lat: null,
			lon: null,
			resolution_tier: "admin",
			epistemic_status: "unresolved",
			uncertainty_m: null,
			locality: null,
			region: null,
			postcode: null,
			house_number: null,
			street: "7JVW52GR+2V Block A",
			venue: null,
			dependent_locality: null,
			unit: "Unit 3",
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, input, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.kind).toBe(GeocodeResultKind.GridReference)
		expect(result.street).toBe("Block A")
		expect(result.components.street).toBe("Block A")
		expect(result.components.street_prefix).toBeUndefined()
		expect(result.unit).toBe("Unit 3")
		expect(result.components.unit).toBe("Unit 3")
	})

	it("under profile=legal, keeps resolved address coordinates and withholds coordinates when no address resolved", async () => {
		const hybridInput = "849VCWC8+R9 Apt 4B, Mountain View, CA"

		const hybridTree = buildAddressTree(hybridInput, [
			tok("849VCWC8+R9 Apt 4B", 0, 18, "B-unit"),
			tok("Mountain View", 20, 33, "B-locality"),
			tok("CA", 35, 37, "B-region"),
		])

		const hybridResult: GeocodeResult = {
			input: hybridInput,
			components: { unit: "849VCWC8+R9 Apt 4B", locality: "Mountain View", region: "CA" },
			dropped_components: null,
			unfollowed_components: null,
			lat: 37.413921,
			lon: -122.085078,
			countryCode: "US",
			resolution_tier: "admin",
			kind: GeocodeResultKind.Address,
			epistemic_status: "observed",
			uncertainty_m: null,
			locality: "Mountain View",
			region: "CA",
			postcode: null,
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: null,
			unit: "849VCWC8+R9 Apt 4B",
			hierarchy: [],
			candidates: [],
			rooftop: null,
			coordinate_source: null,
			postcode_country_scope: null,
			capital_promotion: null,
			variant_alias_exemption: "not_applied",
			intent_markers: [],
			admin_coherence: null,
			derivation: null,
			entity: null,
			authoritative: null,
		}

		await applyPlusCodeOverride(hybridResult, hybridInput, hybridTree, { profile: GeocodeProfile.Legal })

		// Evicts the plus code token from components while keeping the resolved address coordinate.
		expect(hybridResult.resolution_tier).toBe("admin")
		expect(hybridResult.kind).toBe(GeocodeResultKind.Address)
		expect(hybridResult.lat).toBeCloseTo(37.413921, 5)
		expect(hybridResult.lon).toBeCloseTo(-122.085078, 5)
		expect(hybridResult.unit).toBe("Apt 4B")

		const unanchoredInput = "7JVW52GR+2V Unit 3"

		const unanchoredTree = buildAddressTree(unanchoredInput, [
			tok("7JVW52GR+2V", 0, 11, "B-postcode"),
			tok("Unit 3", 12, 18, "B-unit"),
		])

		const unanchoredResult: GeocodeResult = {
			input: unanchoredInput,
			components: { postcode: "7JVW52GR+2V", unit: "Unit 3" },
			dropped_components: null,
			unfollowed_components: null,
			lat: null,
			lon: null,
			countryCode: null,
			resolution_tier: "admin",
			kind: GeocodeResultKind.Address,
			epistemic_status: "unresolved",
			uncertainty_m: null,
			locality: null,
			region: null,
			postcode: "7JVW52GR+2V",
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: null,
			unit: "Unit 3",
			hierarchy: [],
			candidates: [],
			rooftop: null,
			coordinate_source: null,
			postcode_country_scope: null,
			capital_promotion: null,
			variant_alias_exemption: "not_applied",
			intent_markers: [],
			admin_coherence: null,
			derivation: null,
			entity: null,
			authoritative: null,
		}

		await applyPlusCodeOverride(unanchoredResult, unanchoredInput, unanchoredTree, { profile: GeocodeProfile.Legal })

		expect(unanchoredResult.lat).toBeNull()
		expect(unanchoredResult.lon).toBeNull()
		expect(unanchoredResult.resolution_tier).toBe("admin")
		expect(unanchoredResult.kind).toBe(GeocodeResultKind.GridReference)
		expect(unanchoredResult.epistemic_status).toBe("unresolved")
		expect(unanchoredResult.postcode).toBeNull()

		expect(unanchoredResult.intent_markers).toEqual([
			expect.objectContaining({
				code: QueryIntentCode.GridReferenceWithheld,
				mechanism: "profile:legal",
			}),
		])
	})

	it("prefers a resolved locality node over an earlier out-of-lineage dependent_locality namesake", async () => {
		const input = "WW99+93, 6-r khoroo, Sukhbaatar District, Ulaanbaatar 14200, Mongolia"

		const tree = buildAddressTree(input, [
			tok("WW99+93", 0, 7, "B-street"),
			tok("Sukhbaatar District", 21, 40, "B-dependent_locality"),
			tok("Ulaanbaatar", 42, 53, "B-locality"),
			tok("14200", 54, 59, "B-postcode"),
			tok("Mongolia", 61, 69, "B-country"),
		])

		const depNode = firstNodeWhere(tree.roots, (n) => n.tag === "dependent_locality")!
		depNode.lat = 50.23139
		depNode.lon = 106.20778

		const locNode = firstNodeWhere(tree.roots, (n) => n.tag === "locality")!
		locNode.lat = 47.90771
		locNode.lon = 106.88324

		const result = {
			input,
			components: {
				dependent_locality: "Sukhbaatar District",
				locality: "Ulaanbaatar",
				postcode: "14200",
				country: "Mongolia",
			},
			lat: 47.90771,
			lon: 106.88324,
			countryCode: "MN",
			resolution_tier: "admin",
			uncertainty_m: 15_000,
			locality: "Ulaanbaatar",
			region: null,
			postcode: "14200",
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: "Sukhbaatar District",
			unit: null,
			coordinate_source: null,
		} as GeocodeResult

		await applyPlusCodeOverride(result, input, tree)

		expect(result.resolution_tier).toBe("plus_code")
		expect(result.lat).toBeCloseTo(47.9184375, 5)
		expect(result.lon).toBeCloseTo(106.9176875, 5)
	})
})
