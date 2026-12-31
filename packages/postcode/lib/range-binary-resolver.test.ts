// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { describe, expect, it } from "vitest"

import { PostcodeBinaryLookup, serializePostcodeBinary, type PostcodeBinaryEntry } from "#binary-resolver"
import {
	httpPostcodeRangeReader,
	RangePostcodeBinaryLookup,
	type PostcodeByteRangeReader,
} from "#range-binary-resolver"

function memoryRangeReader(bytes: Uint8Array): {
	reader: PostcodeByteRangeReader
	ranges: Array<[number, number]>
} {
	const ranges: Array<[number, number]> = []

	const reader: PostcodeByteRangeReader = async (start, end) => {
		ranges.push([start, end])

		return bytes.subarray(start, Math.min(end, bytes.byteLength))
	}

	return { reader, ranges }
}

describe("RangePostcodeBinaryLookup", () => {
	it("matches PostcodeBinaryLookup across single, duplicate, boundary, and absent keys", async () => {
		const entries: PostcodeBinaryEntry[] = [
			{ postcode: "1012LM", country: "NL", lat: 52.375, lon: 4.9 },
			{ postcode: "75001", country: "FR", lat: 48.859, lon: 2.342 },
			{ postcode: "75001", country: "US", lat: 32.96, lon: -96.839 },
			{ postcode: "80144", country: "IT", lat: 0, lon: 0 },
			{ postcode: "94105", country: "US", lat: 37.789, lon: -122.396 },
		]

		const bytes = serializePostcodeBinary(entries)
		const full = new PostcodeBinaryLookup(bytes)
		const { reader } = memoryRangeReader(bytes)
		const rangeLookup = new RangePostcodeBinaryLookup(reader)

		for (const key of ["1012LM", "75001", "80144", "94105", "00000", "99999", "THISISWAYTOOLONG"]) {
			expect(await rangeLookup.lookup(key)).toEqual(full.lookup(key))
		}
	})

	it("collects multi-country duplicates even when they straddle a tiny range window boundary", async () => {
		const entries: PostcodeBinaryEntry[] = []

		for (let i = 0; i < 40; i++) {
			const code = String(10_000 + i)
			entries.push({ postcode: code, country: "FR", lat: 48.8, lon: 2.3 })
			entries.push({ postcode: code, country: "US", lat: 33, lon: -96.8 })
			entries.push({ postcode: code, country: "DE", lat: 52.5, lon: 13.4 })
		}

		const bytes = serializePostcodeBinary(entries)
		const full = new PostcodeBinaryLookup(bytes)
		const { reader } = memoryRangeReader(bytes)
		// Tiny 64-byte window (~6 records) forces duplicate runs to straddle window edges.
		const rangeLookup = new RangePostcodeBinaryLookup(reader, { windowBytes: 64, maxCachedPivots: 0 })

		for (let i = 0; i < 40; i++) {
			const code = String(10_000 + i)
			expect(await rangeLookup.lookup(code)).toEqual(full.lookup(code))
		}
	})

	it("resolves keys in 2–3 range reads over a 25,000-record binary with header read once", async () => {
		const random = mulberry32(99)
		const entries: PostcodeBinaryEntry[] = []

		for (let i = 0; i < 25_000; i++) {
			entries.push({
				postcode: `SW${String(10_000 + i).slice(1)}A`,
				country: "GB",
				lat: 51.4 + random() * 0.2,
				lon: -0.2 + random() * 0.2,
			})
		}

		const bytes = serializePostcodeBinary(entries)
		const full = new PostcodeBinaryLookup(bytes)
		const { reader } = memoryRangeReader(bytes)
		const rangeLookup = new RangePostcodeBinaryLookup(reader, { windowBytes: 65_536 })

		const header = await rangeLookup.header()
		expect(header.count).toBe(25_000)
		expect(rangeLookup.rangeReads).toBe(1)

		// Each lookup over 25k records (~300 KiB) with a 64 KiB window takes at most 3 range reads.
		for (const sampleIndex of [0, 6250, 12_500, 18_750, 24_999]) {
			const before = rangeLookup.rangeReads
			const key = `SW${String(10_000 + sampleIndex).slice(1)}A`

			expect(await rangeLookup.lookup(key)).toEqual(full.lookup(key))
			expect(rangeLookup.rangeReads - before).toBeLessThanOrEqual(3)
		}

		// Absent key also finishes within 3 range reads.
		const beforeMiss = rangeLookup.rangeReads
		expect(await rangeLookup.lookup("SW5555Z")).toEqual([])
		expect(rangeLookup.rangeReads - beforeMiss).toBeLessThanOrEqual(3)
	})

	it("works with httpPostcodeRangeReader over HTTP 206 Partial Content responses", async () => {
		const bytes = serializePostcodeBinary([
			{ postcode: "SW1A1AA", country: "GB", lat: 51.501, lon: -0.142 },
			{ postcode: "W1A1AA", country: "GB", lat: 51.518, lon: -0.143 },
		])

		const headersSeen: string[] = []

		const fetchStub: typeof fetch = async (_input, init) => {
			const rangeHeader = new Headers(init?.headers).get("range") ?? ""
			headersSeen.push(rangeHeader)
			const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader)

			if (!match) return new Response(null, { status: 400 })
			const start = Number(match[1])
			const end = Math.min(Number(match[2]), bytes.byteLength - 1)

			return new Response(bytes.slice(start, end + 1), { status: 206 })
		}

		const lookup = new RangePostcodeBinaryLookup(
			httpPostcodeRangeReader("https://cdn.example/postcode-gb.bin", fetchStub)
		)

		const hit = await lookup.lookup("SW1A1AA")

		expect(hit).toHaveLength(1)
		expect(hit[0]!.country).toBe("GB")
		expect(hit[0]!.lat).toBeCloseTo(51.501, 2)
		expect(headersSeen[0]).toBe("bytes=0-519")
	})
})
