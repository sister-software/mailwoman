// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { describe, expect, test } from "vitest"

import { BinaryFSTMatcher } from "#fst/binary-matcher"
import { HEADER_FLAG_SLIM, HEADER_FLAG_SORTED_EDGES, PLACETYPE_ORDER, VERSION_SLIM_DECODER } from "#fst/format"
import { FSTMatcher, type FSTNode } from "#fst/matcher"
import { deserializeFST, readFSTProvenance, serializeFST } from "#fst/serialize"
import type { PlaceEntry } from "#fst/types"

import { expectMatcherParity } from "../../test/fst-parity.ts"

const VOCABULARY = [
	"saint",
	"san",
	"new",
	"york",
	"paris",
	"springfield",
	"東京",
	"são",
	"paulo",
	"köln",
	"north",
	"1st",
]

/**
 * Builds a seeded random trie of `stateCount` states whose tokens repeat across states,
 * so the token table and the edge table both see collisions.
 */
function randomMatcher(seed: number, stateCount: number, withAmbiguity: boolean): FSTMatcher {
	const random = mulberry32(seed)
	const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!
	// A fifth of the ids come from the `mailwoman` fork range, above the u32 maximum.
	const randomID = () => (random() < 0.2 ? 9_895_000_000 + Math.floor(random() * 1e6) : Math.floor(random() * 2 ** 31))
	const nodes: FSTNode[] = [{ edges: new Map(), places: [] }]

	for (let stateID = 1; stateID < stateCount; stateID++) {
		let parent: FSTNode
		let token: string

		do {
			parent = nodes[Math.floor(random() * nodes.length)]!
			token = random() < 0.7 ? pick(VOCABULARY) : `${pick(VOCABULARY)}${Math.floor(random() * 500)}`
		} while (parent.edges.has(token))

		parent.edges.set(token, stateID)

		const places: PlaceEntry[] = []
		const placeCount = random() < 0.4 ? 0 : Math.floor(random() * 4)

		for (let index = 0; index < placeCount; index++) {
			places.push({
				wofID: randomID(),
				placetype: pick(PLACETYPE_ORDER),
				name: `${token} ${index}`,
				parentChain: Array.from({ length: Math.floor(random() * 6) }, randomID),
				referential: Math.fround(random()),
				encyclopedic: random() < 0.5 ? Math.fround(random()) : null,
				lat: Math.fround(random() * 180 - 90),
				lon: Math.fround(random() * 360 - 180),
				crossCountryBranches: withAmbiguity ? Math.floor(random() * 255) : null,
			})
		}

		nodes.push({ edges: new Map(), places })
	}

	return FSTMatcher.fromNodes(nodes)
}

describe("BinaryFSTMatcher", () => {
	test.each([
		{ seed: 1, stateCount: 2000, withAmbiguity: true },
		{ seed: 7, stateCount: 5000, withAmbiguity: false },
	])("answers like the object matcher over a random trie (seed $seed)", ({ seed, stateCount, withAmbiguity }) => {
		const bytes = serializeFST(randomMatcher(seed, stateCount, withAmbiguity))
		const compared = expectMatcherParity(deserializeFST(bytes), new BinaryFSTMatcher(bytes), ["absent", "", "Paris"])

		expect(compared).toEqual({ states: stateCount, edges: stateCount - 1 })
	})

	test("reads a buffer at a non-zero offset", () => {
		const bytes = serializeFST(randomMatcher(3, 200, true))
		const padded = new Uint8Array(bytes.byteLength + 5)

		padded.set(bytes, 5)

		expectMatcherParity(deserializeFST(bytes), new BinaryFSTMatcher(padded.subarray(5)), ["absent"])
	})

	test("query walks as far as the tokens match", () => {
		const nodes: FSTNode[] = [
			{ edges: new Map([["new", 1]]), places: [] },
			{ edges: new Map([["york", 2]]), places: [] },
			{ edges: new Map(), places: [] },
		]

		const bytes = serializeFST(FSTMatcher.fromNodes(nodes))
		const matcher = new BinaryFSTMatcher(bytes)

		expect(matcher.query("New York")).toEqual(deserializeFST(bytes).query("New York"))
		expect(matcher.query("new jersey")).toMatchObject({ path: ["new"], stateID: 1 })
	})

	test("keeps a WOF id above the u32 maximum, and its parent ids, through both readers", () => {
		const fivePoints: PlaceEntry = {
			wofID: 9_895_000_000,
			placetype: "neighbourhood",
			name: "five points",
			parentChain: [9_895_000_001, 101_713_359],
			referential: 0,
			encyclopedic: null,
			lat: Math.fround(41.084779),
			lon: Math.fround(-81.53583),
			crossCountryBranches: null,
		}

		const bytes = serializeFST(
			FSTMatcher.fromNodes([
				{ edges: new Map([["five", 1]]), places: [] },
				{ edges: new Map([["points", 2]]), places: [] },
				{ edges: new Map(), places: [fivePoints] },
			])
		)

		expect(deserializeFST(bytes).query("five points").accepting).toEqual([fivePoints])
		expect(new BinaryFSTMatcher(bytes).query("five points").accepting).toEqual([fivePoints])
	})

	test("slim v7 shrinks the place table while preserving decoder fields, provenance, and co-located region parents", () => {
		const nodes: FSTNode[] = [
			{
				edges: new Map([
					["new", 1],
					["portland", 3],
				]),
				places: [],
			},
			{ edges: new Map([["york", 2]]), places: [] },
			{
				edges: new Map(),
				places: [
					{
						wofID: 85_977_539,
						placetype: "locality",
						name: "New York",
						parentChain: [85_688_543, 85_633_793],
						referential: Math.fround(0.95),
						encyclopedic: Math.fround(0.99),
						lat: Math.fround(40.7128),
						lon: Math.fround(-74.006),
						crossCountryBranches: 2,
					},
					{
						wofID: 85_688_543,
						placetype: "region",
						name: "New York",
						parentChain: [85_633_793],
						referential: Math.fround(0.85),
						encyclopedic: null,
						lat: Math.fround(42.1657),
						lon: Math.fround(-74.9481),
						crossCountryBranches: 2,
					},
				],
			},
			{
				edges: new Map(),
				places: [
					{
						wofID: 85_688_735,
						placetype: "locality",
						name: "Portland",
						parentChain: [85_688_513, 85_633_793],
						referential: Math.fround(0.72),
						encyclopedic: Math.fround(0.6),
						lat: Math.fround(45.5152),
						lon: Math.fround(-122.6784),
						crossCountryBranches: 3,
					},
				],
			},
		]

		const provenance = {
			builtAt: "2026-12-04T00:00:00Z",
			countries: ["US"],
			stateCount: 4,
			placeCount: 3,
			edgeCount: 3,
			nameInsertions: 3,
			importanceMatches: 3,
			encyclopedicMatches: 0,
			importanceSource: null,
			sourceDB: null,
			sourceDBMD5: null,
			sourceDBBytes: null,
			modelCardVersion: null,
			exclusionPolicy: null,
			excludedInsertions: null,
		}

		const fullBytes = serializeFST(FSTMatcher.fromNodes(nodes), provenance)
		const slimBytes = serializeFST(FSTMatcher.fromNodes(nodes), provenance, { slim: true })

		expect(slimBytes.readUInt16LE(4)).toBe(VERSION_SLIM_DECODER)
		expect(slimBytes.readUInt16LE(6) & HEADER_FLAG_SLIM).toBe(HEADER_FLAG_SLIM)
		expect(slimBytes.readUInt16LE(6) & HEADER_FLAG_SORTED_EDGES).toBe(HEADER_FLAG_SORTED_EDGES)
		expect(slimBytes.byteLength).toBeLessThan(fullBytes.byteLength)
		expect(readFSTProvenance(slimBytes)).toEqual(provenance)

		const slimBinary = new BinaryFSTMatcher(slimBytes)
		const slimObject = deserializeFST(slimBytes)
		expect(slimBinary.isSlim).toBe(true)

		expectMatcherParity(slimObject, slimBinary, ["new", "york", "portland", "absent"])

		// New York locality retains the co-located New York region parent id so anchor-region boost stays exact.
		const nyPlaces = slimBinary.query("New York").accepting
		const nyc = nyPlaces.find((p) => p.placetype === "locality")!
		expect(nyc.wofID).toBe(85_977_539)
		expect(nyc.name).toBe("New York")
		expect(nyc.referential).toBeCloseTo(0.95, 5)
		expect(nyc.crossCountryBranches).toBe(2)
		expect(nyc.parentChain).toEqual([85_688_543])
		expect(nyc.lat).toBe(0)
		expect(nyc.lon).toBe(0)
		expect(nyc.encyclopedic).toBeNull()

		// Portland has no co-located region at its state, so its slim parentChain is empty.
		const portland = slimBinary.query("Portland").accepting[0]!
		expect(portland.wofID).toBe(85_688_735)
		expect(portland.parentChain).toEqual([])
	})

	test("handles unsorted legacy v6 edges safely across both small (<=16) and large (>16) fan-out states", () => {
		const nodes: FSTNode[] = [{ edges: new Map(), places: [] }]

		for (let i = 30; i >= 1; i--) {
			const token = `tok${String(i).padStart(2, "0")}`
			nodes[0]!.edges.set(token, nodes.length)

			nodes.push({
				edges: new Map(),
				places: [
					{
						wofID: 1000 + i,
						placetype: "locality",
						name: token,
						parentChain: [],
						referential: Math.fround(0.5),
						encyclopedic: null,
						lat: 0,
						lon: 0,
						crossCountryBranches: null,
					},
				],
			})
		}

		// Serialize, then simulate a legacy v6 file with reversed/unsorted edges and HEADER_FLAG_SORTED_EDGES cleared.
		const bytes = Buffer.from(serializeFST(FSTMatcher.fromNodes(nodes)))
		bytes.writeUInt16LE(6, 4) // version 6
		bytes.writeUInt16LE(bytes.readUInt16LE(6) & ~HEADER_FLAG_SORTED_EDGES, 6)

		const stateCount = bytes.readUInt32LE(8)
		const stringCount = bytes.readUInt32LE(20)
		const stringBytes = bytes.readUInt32LE(24)
		const edgeTableStart = 32 + (stringCount + 1) * 4 + stringBytes + stateCount * 16

		// Reverse root's 30 edges in place so they're strictly descending.
		for (let left = 0, right = 29; left < right; left++, right--) {
			const a = edgeTableStart + left * 8
			const b = edgeTableStart + right * 8
			const tmp = Buffer.from(bytes.subarray(a, a + 8))
			bytes.copy(bytes, a, b, b + 8)
			tmp.copy(bytes, b)
		}

		const legacyMatcher = new BinaryFSTMatcher(bytes)
		expectMatcherParity(deserializeFST(bytes), legacyMatcher, ["absent", "tok00", "tok99"])
	})

	test("root first-byte jump table handles empty, ASCII, multi-byte UTF-8, and absent buckets", () => {
		const tokens = ["", "0", "90210", "a", "alpha", "s", "são", "z", "köln", "東京", "서울", "𐐷"]
		const nodes: FSTNode[] = [{ edges: new Map(), places: [] }]

		for (const token of tokens) {
			nodes[0]!.edges.set(token, nodes.length)
			nodes.push({ edges: new Map(), places: [] })
		}

		const bytes = serializeFST(FSTMatcher.fromNodes(nodes))
		const binary = new BinaryFSTMatcher(bytes)
		const reference = deserializeFST(bytes)

		for (const token of [...tokens, "1", "b", "m", "sao", "zz", "大阪", "!", "\u0000"]) {
			expect(binary.walk([token])).toEqual(reference.walk([token]))
		}
	})
})
