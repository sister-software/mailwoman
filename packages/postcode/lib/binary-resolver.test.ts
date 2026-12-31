// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Round-trip tests for the browser flat-binary postcode resolver: serialize entries, load the bytes.
 *
 *   Assert exact-match, multi-country runs, coordinate-less membership, grouping and quantization fidelity.
 */

import { mulberry32 } from "@mailwoman/core/math/random"
import { describe, expect, it } from "vitest"

import {
	aggregateCompactPostcodeEntries,
	aggregateGBSectorEntries,
	gbSectorKey,
	PostcodeBinaryLookup,
	serializePostcodeBinary,
	type PostcodeBinaryEntry,
} from "#binary-resolver"

const ENTRIES: PostcodeBinaryEntry[] = [
	{ postcode: "94105", country: "US", lat: 37.789, lon: -122.396 },
	// 75001 is the 1st arrondissement of Paris and Addison, Texas.
	{ postcode: "75001", country: "FR", lat: 48.859, lon: 2.342 },
	{ postcode: "75001", country: "US", lat: 32.96, lon: -96.839 },
	{ postcode: "1012LM", country: "NL", lat: 52.375, lon: 4.9 },
	{ postcode: "80144", country: "IT", lat: 0, lon: 0 },
]

function resolver(): PostcodeBinaryLookup {
	return new PostcodeBinaryLookup(serializePostcodeBinary(ENTRIES))
}

describe("PostcodeBinaryLookup", () => {
	it("rejects a buffer with a bad magic", () => {
		expect(() => new PostcodeBinaryLookup(new Uint8Array(16))).toThrow(/bad magic/)
	})

	it("exact-matches a single-country postcode and round-trips the centroid within quantization", () => {
		const [hit, ...rest] = resolver().lookup("94105")
		expect(rest).toHaveLength(0)
		expect(hit!.country).toBe("US")
		expect(hit!.lat).toBeCloseTo(37.789, 2)
		expect(hit!.lon).toBeCloseTo(-122.396, 2)
	})

	it("returns every country for a postcode shared across borders", () => {
		const hits = resolver().lookup("75001")
		expect(hits.map((h) => h.country).toSorted()).toEqual(["FR", "US"])
	})

	it("returns coordinate-less rows so membership survives without a centroid", () => {
		expect(resolver().lookup("80144")).toEqual([{ country: "IT", lat: 0, lon: 0 }])
	})

	it("handles keys of different lengths (US 5-digit vs NL 6-char)", () => {
		expect(
			resolver()
				.lookup("1012LM")
				.map((h) => h.country)
		).toEqual(["NL"])

		expect(
			resolver()
				.lookup("94105")
				.map((h) => h.country)
		).toEqual(["US"])
	})

	it("returns [] for an unknown postcode and for an over-long query", () => {
		expect(resolver().lookup("00000")).toEqual([])
		expect(resolver().lookup("THISISWAYTOOLONG")).toEqual([])
	})

	it("groups every place under its postcode, in key order", () => {
		const groups = [...resolver().groups()]

		expect(groups.map((g) => g.postcode)).toEqual(["1012LM", "75001", "80144", "94105"])
		expect(groups.find((g) => g.postcode === "75001")!.places.map((p) => p.country)).toEqual(["FR", "US"])
		expect(groups.find((g) => g.postcode === "80144")!.places).toEqual([{ country: "IT", lat: 0, lon: 0 }])
	})

	it("handles an empty PCB1 binary without throwing", () => {
		const empty = new PostcodeBinaryLookup(serializePostcodeBinary([]))

		expect(empty.count).toBe(0)
		expect(empty.lookup("94105")).toEqual([])
		expect([...empty.groups()]).toEqual([])
	})

	it("matches exact lookup parity over a large sorted table with duplicates and boundary keys", () => {
		const random = mulberry32(42)
		const countries = ["US", "FR", "DE", "IT"]
		const generated: PostcodeBinaryEntry[] = []

		for (let i = 0; i < 10_000; i++) {
			generated.push({
				postcode: String(10_000 + Math.floor(random() * 5000)),
				country: countries[Math.floor(random() * countries.length)]!,
				lat: random() * 80 - 40,
				lon: random() * 200 - 100,
			})
		}

		const bytes = serializePostcodeBinary(generated)
		const lookup = new PostcodeBinaryLookup(bytes)
		const groups = [...lookup.groups()]

		expect(lookup.count).toBe(generated.length)
		// Boundary keys: first, last, before-first, after-last.
		expect(lookup.lookup(groups[0]!.postcode)).toEqual(groups[0]!.places)
		expect(lookup.lookup(groups.at(-1)!.postcode)).toEqual(groups.at(-1)!.places)
		expect(lookup.lookup("00000")).toEqual([])
		expect(lookup.lookup("99999")).toEqual([])

		for (const group of groups) {
			expect(lookup.lookup(group.postcode)).toEqual(group.places)
		}
	})
})

describe("gbSectorKey and aggregateGBSectorEntries", () => {
	it("extracts unspaced outward+sector keys from spaced and unspaced GB unit postcodes", () => {
		expect(gbSectorKey("SW1A 1AA")).toBe("SW1A1")
		expect(gbSectorKey("SW1A1AA")).toBe("SW1A1")
		expect(gbSectorKey("m1 1ae")).toBe("M11")
		expect(gbSectorKey("EC1A 1BB")).toBe("EC1A1")
		expect(gbSectorKey("SW1A")).toBeNull()
		expect(gbSectorKey("94105")).toBeNull()
		expect(gbSectorKey("")).toBeNull()
	})

	it("aggregates GB unit postcodes into sectors with mean non-zero centroids while keeping outward and non-GB rows", () => {
		const aggregated = aggregateGBSectorEntries([
			{ postcode: "SW1A1AA", country: "GB", lat: 51.5, lon: -0.14 },
			{ postcode: "SW1A1AB", country: "GB", lat: 51.52, lon: -0.12 },
			{ postcode: "SW1A1AC", country: "GB", lat: 0, lon: 0 },
			{ postcode: "SW1A2AA", country: "GB", lat: 51.503, lon: -0.127 },
			{ postcode: "SW1A", country: "GB", lat: 51.505, lon: -0.132 },
			{ postcode: "94105", country: "US", lat: 37.789, lon: -122.396 },
		])

		const lookup = new PostcodeBinaryLookup(serializePostcodeBinary(aggregated))

		expect(lookup.count).toBe(4)

		const sw1a1 = lookup.lookup("SW1A1")
		expect(sw1a1).toHaveLength(1)
		expect(sw1a1[0]!.country).toBe("GB")
		expect(sw1a1[0]!.lat).toBeCloseTo(51.51, 2)
		expect(sw1a1[0]!.lon).toBeCloseTo(-0.13, 2)

		expect(lookup.lookup("SW1A2")).toHaveLength(1)
		expect(lookup.lookup("SW1A")).toHaveLength(1)
		expect(lookup.lookup("94105")).toHaveLength(1)
		expect(lookup.lookup("SW1A1AA")).toEqual([])
	})

	it("omits outward GB entries when includeOutward is false", () => {
		const aggregated = aggregateGBSectorEntries(
			[
				{ postcode: "SW1A1AA", country: "GB", lat: 51.5, lon: -0.14 },
				{ postcode: "SW1A", country: "GB", lat: 51.505, lon: -0.132 },
			],
			{ includeOutward: false }
		)

		expect(aggregated.map((entry) => entry.postcode)).toEqual(["SW1A1"])
	})
})

describe("aggregateCompactPostcodeEntries", () => {
	it("aggregates unit-grade postcodes across GB, NL, CA, IE, and SG while leaving non-compactable countries intact", () => {
		const aggregated = aggregateCompactPostcodeEntries([
			{ postcode: "1012LM", country: "NL", lat: 52.37, lon: 4.89 },
			{ postcode: "1012AB", country: "NL", lat: 52.39, lon: 4.91 },
			{ postcode: "M5V3L9", country: "CA", lat: 43.64, lon: -79.38 },
			{ postcode: "M5V2T6", country: "CA", lat: 43.66, lon: -79.4 },
			{ postcode: "D02AF30", country: "IE", lat: 53.34, lon: -6.26 },
			{ postcode: "D02X285", country: "IE", lat: 53.36, lon: -6.24 },
			{ postcode: "238823", country: "SG", lat: 1.3, lon: 103.83 },
			{ postcode: "238899", country: "SG", lat: 1.32, lon: 103.85 },
			{ postcode: "94105", country: "US", lat: 37.789, lon: -122.396 },
		])

		const lookup = new PostcodeBinaryLookup(serializePostcodeBinary(aggregated))

		expect(lookup.count).toBe(5)
		expect(lookup.lookup("1012")[0]?.country).toBe("NL")
		expect(lookup.lookup("1012")[0]?.lat).toBeCloseTo(52.38, 2)
		expect(lookup.lookup("M5V")[0]?.country).toBe("CA")
		expect(lookup.lookup("D02")[0]?.country).toBe("IE")
		expect(lookup.lookup("23")[0]?.country).toBe("SG")
		expect(lookup.lookup("94105")[0]?.country).toBe("US")
	})
})
