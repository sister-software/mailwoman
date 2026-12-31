// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests round-trip fidelity, canonical byte stability across add orders, header validation,
 *   payload and metadata encoding, plus empty and single-entry cases.
 */

import { describe, expect, it } from "vitest"

import { AncestrieBuilder } from "#builder"
import { ANCESTRIE_FORMAT_VERSION, ancestrieLayout, computeSections, readHeader, readID, writeID } from "#format"
import { Ancestrie } from "#reader"
import type { AncestrieEntry } from "#types"

/**
 * Re-encodes a sealed current-version artifact as version `1` or `2`, dropping metadata.
 */
function downgradeToVersion(current: Uint8Array, targetVersion: 1 | 2): Uint8Array {
	const source = new DataView(current.buffer, current.byteOffset, current.byteLength)
	const header = readHeader(source)
	const from = ancestrieLayout(header.version)
	const to = ancestrieLayout(targetVersion)
	const fromSections = computeSections(header, from)
	const toSections = computeSections(header, to)
	const out = new Uint8Array(toSections.end)
	const target = new DataView(out.buffer)

	// Header and string tables are identical across versions.
	out.set(current.subarray(0, fromSections.stateTable))
	target.setUint16(4, targetVersion, true)
	target.setUint32(40, 0, true)

	// State table shrinks from 20 bytes (v3) to 16 bytes (v1/v2) by dropping `maxSubtreeRank`.
	for (let si = 0; si < header.stateCount; si++) {
		const srcPos = fromSections.stateTable + si * from.stateEntrySize
		const dstPos = toSections.stateTable + si * to.stateEntrySize

		out.set(current.subarray(srcPos, srcPos + to.stateEntrySize), dstPos)
	}

	// Edge and entry-ref tables copy verbatim into their shifted offsets.
	out.set(current.subarray(fromSections.edgeTable, fromSections.entryTable), toSections.edgeTable)

	const fields = ["pre", "post", "rank", "parentStart", "payloadStart", "payloadLength"] as const

	for (let ordinal = 0; ordinal < header.entryCount; ordinal++) {
		const a = fromSections.entryTable + ordinal * from.recordSize
		const b = toSections.entryTable + ordinal * to.recordSize

		writeID(target, b, readID(source, a, from), to)

		for (const field of fields) {
			target.setUint32(b + to[field], source.getUint32(a + from[field], true), true)
		}

		target.setUint16(b + to.parentCount, source.getUint16(a + from.parentCount, true), true)
		target.setUint16(b + to.flags, source.getUint16(a + from.flags, true), true)

		const fromIndex = fromSections.idIndex + ordinal * from.idIndexEntrySize
		const toIndex = toSections.idIndex + ordinal * to.idIndexEntrySize

		writeID(target, toIndex, readID(source, fromIndex, from), to)
		target.setUint32(toIndex + to.idIndexOrdinal, source.getUint32(fromIndex + from.idIndexOrdinal, true), true)
	}

	for (let index = 0; index < header.parentIDCount; index++) {
		const parent = readID(source, fromSections.parentTable + index * from.idBytes, from)

		writeID(target, toSections.parentTable + index * to.idBytes, parent, to)
	}

	out.set(current.subarray(fromSections.payloadBlob, fromSections.end), toSections.payloadBlob)

	return out
}

const FIXTURE: AncestrieEntry[] = [
	{ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.75, payload: { name: "United States" } },
	{ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.5 },
	{ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.875, payload: { name: "New York City" } },
	{ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.875, payload: { name: "New York City" } },
	{ tokens: ["albany"], id: 12, parentIDs: [10], rank: 0.25, payload: new Uint8Array([1, 2, 3]) },
]

function sealFixture(entries: readonly AncestrieEntry[] = FIXTURE): Uint8Array {
	const builder = new AncestrieBuilder()

	for (const entry of entries) {
		builder.add(entry)
	}

	return builder.seal()
}

describe("wide ids", () => {
	const fork: AncestrieEntry[] = [
		{ tokens: ["akron"], id: 101_713_359, parentIDs: [], rank: 0.5 },
		{
			tokens: ["five", "points"],
			id: 9_895_000_000,
			parentIDs: [101_713_359],
			rank: 0.25,
			payload: { name: "Five Points" },
		},
		{ tokens: ["grace"], id: 9_895_000_001, parentIDs: [9_895_000_000], rank: 0.125 },
	]

	it("keeps an id above the u32 maximum, as an entry, a parent and an index key", () => {
		const trie = Ancestrie.from(sealFixture(fork))

		expect(trie.getEntry(9_895_000_000)).toMatchObject({ id: 9_895_000_000, parentIDs: [101_713_359] })
		expect(trie.getEntry(9_895_000_001)!.parentIDs).toEqual([9_895_000_000])
		expect(trie.ancestorsOf(9_895_000_001)).toEqual([9_895_000_000, 101_713_359])
		expect(trie.descendantsOf(101_713_359)).toEqual([9_895_000_000, 9_895_000_001])
	})

	it("still reads version 1 and version 2 artifacts without subtree max-rank", () => {
		for (const version of [1, 2] as const) {
			const trie = Ancestrie.from(downgradeToVersion(sealFixture(), version))

			expect(trie.getEntry(11)).toMatchObject({
				id: 11,
				rank: 0.875,
				parentIDs: [10],
				payload: { name: "New York City" },
			})

			expect(trie.ancestorsOf(11)).toEqual([10, 100])
			expect(trie.maxSubtreeRank(0)).toBeUndefined()
			expect(trie.continuations(0)[0]?.maxSubtreeRank).toBeUndefined()
		}
	})

	it("stores maxSubtreeRank per state on format version 3", () => {
		const trie = Ancestrie.from(sealFixture())

		expect(trie.maxSubtreeRank(0)).toBeCloseTo(0.875, 5)
		const rootConts = new Map(trie.continuations(0).map((c) => [c.token, c.maxSubtreeRank]))
		expect(rootConts.get("new")).toBeCloseTo(0.875, 5)
		expect(rootConts.get("albany")).toBeCloseTo(0.25, 5)
		expect(rootConts.get("united")).toBeCloseTo(0.75, 5)
	})

	it("refuses an id the version 1 layout cannot hold rather than storing another id", () => {
		const view = new DataView(new ArrayBuffer(8))

		expect(() => writeID(view, 0, 9_895_000_000, ancestrieLayout(1))).toThrow(/does not fit a 32-bit id field/)
	})
})

describe("serialize round-trip", () => {
	it("round-trips entries, ranks, parents, and payloads", () => {
		const trie = Ancestrie.from(sealFixture())

		expect(trie.entryCount).toBe(4)

		const us = trie.getEntry(100)!
		expect(us.id).toBe(100)
		expect(us.rank).toBe(0.75)
		expect(us.parentIDs).toEqual([])
		expect(us.payload).toEqual({ name: "United States" })

		const city = trie.getEntry(11)!
		expect(city.rank).toBe(0.875)
		expect(city.parentIDs).toEqual([10])
		expect(city.payload).toEqual({ name: "New York City" })

		// A bytes payload comes back verbatim as bytes rather than JSON.
		const albany = trie.getEntry(12)!
		expect(albany.payload).toBeInstanceOf(Uint8Array)
		expect([...(albany.payload as Uint8Array)]).toEqual([1, 2, 3])

		// An absent payload stays absent, never an empty stand-in.
		expect(trie.getEntry(10)!.payload).toBeUndefined()
	})

	it("round-trips the trie shape: walks, aliases, continuations", () => {
		const trie = Ancestrie.from(sealFixture())

		expect(trie.walk(["new", "york"])).toMatchObject({ accepted: true, depth: 2 })
		expect(trie.walk(["nyc"])).toMatchObject({ accepted: true, depth: 1 })
		expect(trie.walk(["new"])).toMatchObject({ accepted: false, depth: 1 })
		expect(trie.walk(["missing"])).toBeNull()

		// Both same-surface entries accept at the "new york" state, highest rank first.
		const atNewYork = trie.entriesAt(trie.walk(["new", "york"])!.stateID)
		expect(atNewYork.map((r) => r.id)).toEqual([11, 10])

		const rootTokens = trie.continuations(0).map((c) => c.token)
		expect(rootTokens).toEqual(["albany", "new", "nyc", "united"])
	})

	it("walkFrom matches a fresh walk, one token at a time", () => {
		const trie = Ancestrie.from(sealFixture())
		const first = trie.walk(["new"])!
		const second = trie.walkFrom(first, "york")

		expect(second).toEqual(trie.walk(["new", "york"]))
		expect(trie.walkFrom(first, "zealand")).toBeNull()
	})

	it("is byte-stable across add orders (canonical output)", () => {
		const forward = sealFixture()
		const reversed = sealFixture(FIXTURE.toReversed())

		expect(forward).toEqual(reversed)
	})

	it("is byte-stable across repeated seals of one builder", () => {
		const builder = new AncestrieBuilder()

		for (const entry of FIXTURE) {
			builder.add(entry)
		}

		expect(builder.seal()).toEqual(builder.seal())
	})

	it("round-trips metadata, and reads null when none was sealed", () => {
		const builder = new AncestrieBuilder()
		builder.add(FIXTURE[0]!)

		const stamped = Ancestrie.from(builder.seal({ metadata: { source: "fixture", count: 1 } }))
		expect(stamped.metadata()).toEqual({ source: "fixture", count: 1 })

		const bare = Ancestrie.from(builder.seal())
		expect(bare.metadata()).toBeNull()
	})
})

describe("edge cases", () => {
	it("an empty build seals and reads: one root state, zero entries", () => {
		const trie = Ancestrie.from(new AncestrieBuilder().seal())

		expect(trie.stateCount).toBe(1)
		expect(trie.entryCount).toBe(0)
		expect(trie.walk([])).toMatchObject({ stateID: 0, accepted: false, depth: 0 })
		expect(trie.continuations(0)).toEqual([])
		expect(trie.getEntry(1)).toBeNull()
	})

	it("a single entry seals and answers every read", () => {
		const builder = new AncestrieBuilder()
		builder.add({ tokens: ["solo"], id: 7, parentIDs: [], rank: 0.5 })
		const trie = Ancestrie.from(builder.seal())

		expect(trie.entryCount).toBe(1)
		expect(trie.walk(["solo"])).toMatchObject({ accepted: true })
		expect(trie.getEntry(7)!.rank).toBe(0.5)
		expect(trie.ancestorsOf(7)).toEqual([])
		expect(trie.descendantsOf(7)).toEqual([])
		expect(trie.contains(7, 7)).toBe(true)
	})

	it("reads its artifact through a non-zero byteOffset view", () => {
		// A reader handed a subarray of a larger buffer (a file mmap, a network frame) must not assume byteOffset 0.
		const bytes = sealFixture()
		const shifted = new Uint8Array(bytes.length + 6)
		shifted.set(bytes, 6)
		const trie = Ancestrie.from(shifted.subarray(6))

		expect(trie.entryCount).toBe(4)
		expect(trie.walk(["nyc"])).toMatchObject({ accepted: true })
	})

	it("continuationsWithPrefix matches continuations().filter(startsWith) across ASCII, UTF-16, and boundary prefixes", () => {
		const builder = new AncestrieBuilder()

		const tokens = [
			"a",
			"albany",
			"s",
			"san",
			"santa",
			"santiago",
			"sao",
			"springfield",
			"são",
			"s\uFFFF",
			"s\uFFFFa",
			"東京",
			"東京都",
			"𐐷a",
			"𐐷b",
		]

		for (const [idx, token] of tokens.entries()) {
			builder.add({ tokens: [token], id: idx + 1, parentIDs: [], rank: (idx + 1) * 0.1 })
		}

		const trie = Ancestrie.from(builder.seal())
		const all = trie.continuations(0)

		const prefixes = [
			"",
			"0",
			"a",
			"al",
			"b",
			"s",
			"sa",
			"san",
			"sant",
			"spr",
			"sã",
			"s\uFFFF",
			"t",
			"z",
			"東",
			"東京",
			"𐐷",
		]

		for (const prefix of prefixes) {
			expect(trie.continuationsWithPrefix(0, prefix)).toEqual(all.filter((c) => c.token.startsWith(prefix)))
		}

		expect(trie.continuationsWithPrefix(-1, "s")).toEqual([])
		expect(trie.continuationsWithPrefix(trie.stateCount, "s")).toEqual([])
	})
})

describe("validation", () => {
	it("rejects a magic mismatch", () => {
		const bytes = sealFixture()
		bytes[0] = 0x46

		expect(() => Ancestrie.from(bytes)).toThrow(/magic mismatch/)
	})

	it("rejects an unsupported version", () => {
		const bytes = sealFixture()
		const view = new DataView(bytes.buffer)
		view.setUint16(4, ANCESTRIE_FORMAT_VERSION + 1, true)

		expect(() => Ancestrie.from(bytes)).toThrow(/unsupported/)
	})

	it("rejects a truncated buffer", () => {
		const bytes = sealFixture()

		expect(() => Ancestrie.from(bytes.subarray(0, 40))).toThrow(/too small/)
		expect(() => Ancestrie.from(bytes.subarray(0, 60))).toThrow(/truncated/)
	})

	it("rejects an entry with no tokens, an empty token, or an out-of-range id", () => {
		const builder = new AncestrieBuilder()

		expect(() => builder.add({ tokens: [], id: 1, parentIDs: [], rank: 0 })).toThrow(/at least one token/)
		expect(() => builder.add({ tokens: [""], id: 1, parentIDs: [], rank: 0 })).toThrow(/empty token/)
		expect(() => builder.add({ tokens: ["x"], id: -1, parentIDs: [], rank: 0 })).toThrow(/integer/)
		expect(() => builder.add({ tokens: ["x"], id: 1.5, parentIDs: [], rank: 0 })).toThrow(/integer/)
		expect(() => builder.add({ tokens: ["x"], id: 1, parentIDs: [], rank: Number.NaN })).toThrow(/finite/)
	})

	it("accepts an alias re-add with identical metadata and rejects a diverging one", () => {
		const builder = new AncestrieBuilder()
		builder.add({ tokens: ["new", "york"], id: 1, parentIDs: [9], rank: 0.5 })

		expect(() => builder.add({ tokens: ["nyc"], id: 1, parentIDs: [9], rank: 0.5 })).not.toThrow()
		expect(() => builder.add({ tokens: ["big", "apple"], id: 1, parentIDs: [9], rank: 0.75 })).toThrow(/diverging/)
		expect(() => builder.add({ tokens: ["gotham"], id: 1, parentIDs: [8], rank: 0.5 })).toThrow(/diverging/)
	})
})
