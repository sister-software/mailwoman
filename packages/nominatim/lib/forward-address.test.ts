// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The forward address block reads the JP tiers into Nominatim's keys from the resolved ancestry. It leaves a
 *   slot the parse filled by itself.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { describe, expect, it } from "vitest"

import { forwardToResolved, searchWithCountryCodes } from "#forward-address"

function result(partial: Partial<GeocodeResult>): GeocodeResult {
	return {
		input: "",
		components: {},
		lat: 31.732839,
		lon: 131.083374,
		resolution_tier: "admin",
		locality: null,
		region: null,
		postcode: null,
		hierarchy: [],
		...partial,
	} as GeocodeResult
}

describe("forwardToResolved", () => {
	it("labels a JP result's municipality as city and prefecture as state from the hierarchy", () => {
		const r = result({
			input: "〒885-0061 宮崎県都城市下長飯町1867-2",
			postcode: "885-0061",
			hierarchy: [
				{ tag: "municipality", value: "都城市", name: "Miyakonojō", lat: 31.732839, lon: 131.083374 },
				{ tag: "prefecture", value: "宮崎県", name: "Miyazaki", lat: 32.277512, lon: 131.337844 },
			] as GeocodeResult["hierarchy"],
		})

		const resolved = forwardToResolved(r)

		expect(resolved.address).toEqual({ city: "Miyakonojō", state: "Miyazaki", postcode: "885-0061" })
		expect(resolved.displayName).toBe("Miyakonojō, Miyazaki, 885-0061")
	})

	it("keeps the parse's own slot over the ancestry, and takes the first name per key", () => {
		const r = result({
			locality: "London",
			region: "England",
			hierarchy: [
				{ tag: "dependent_locality", value: "Nine Elms", name: "Nine Elms" },
				{ tag: "locality", value: "London", name: "Greater London" },
				{ tag: "country", value: "United Kingdom", name: "United Kingdom" },
			] as GeocodeResult["hierarchy"],
		})

		expect(forwardToResolved(r).address).toEqual({
			city: "London",
			state: "England",
			suburb: "Nine Elms",
			country: "United Kingdom",
		})
	})

	it("carries the register row behind the coordinate, verbatim", () => {
		const osm = result({
			resolution_tier: "address_point",
			coordinate_source: { source: "openstreetmap:jp", release: "2026-08-06" },
		})

		expect(forwardToResolved(osm).coordinateSource).toEqual({ source: "openstreetmap:jp", release: "2026-08-06" })
		expect(forwardToResolved(result({ coordinate_source: null })).coordinateSource).toBeNull()
	})
})

describe("searchWithCountryCodes", () => {
	it("forwards all comma-separated countrycodes, deduplicates, and honors limit", async () => {
		const seen: Array<string | undefined> = []

		const hits = await searchWithCountryCodes("Paris", ["us", "ca", "US", "fr"], 2, async (_query, country) => {
			seen.push(country)

			return { lat: 48.85, lon: 2.35, country }
		})

		expect(seen).toEqual(["US", "CA"])
		expect(hits).toHaveLength(2)
		expect(hits.map((h) => h.country)).toEqual(["US", "CA"])
	})

	it("returns immediately with an empty array when limit is 0", async () => {
		let calls = 0

		const hits = await searchWithCountryCodes("Paris", ["fr"], 0, async () => {
			calls += 1

			return { lat: 48.85, lon: 2.35 }
		})

		expect(calls).toBe(0)
		expect(hits).toEqual([])
	})
})
