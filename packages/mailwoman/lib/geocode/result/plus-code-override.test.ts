// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A plus code is a coordinate claim, never a component: the override evicts the token from the slot the parse
 *   gave it and the next span of that tag takes the slot, in both projections.
 */

import type { BIOLabel } from "@mailwoman/codex/component"
import { buildAddressTree, type DecoderToken } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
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

		const regionNode = tree.roots.find((n) => n.tag === "region")!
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
})
