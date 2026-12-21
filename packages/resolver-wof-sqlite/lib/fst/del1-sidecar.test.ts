// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { BinaryFSTMatcher } from "#fst/binary-matcher"
import {
	BinaryFSTDel1Lookup,
	buildFSTDel1Sidecar,
	DEL1_FORMAT_VERSION,
	DEL1_MAGIC_BYTES,
	del1SidecarPathFor,
} from "#fst/del1-sidecar"
import { deserializeFSTWeb } from "#fst/deserialize-web"
import { FSTMatcher, type FSTNode } from "#fst/matcher"
import { serializeFST } from "#fst/serialize"
import type { PlaceEntry } from "#fst/types"

function makePlace(
	wofID: number,
	name: string,
	referential: number,
	placetype: PlaceEntry["placetype"] = "locality"
): PlaceEntry {
	return {
		wofID,
		placetype,
		name,
		parentChain: [],
		referential,
		encyclopedic: null,
		lat: 0,
		lon: 0,
		crossCountryBranches: null,
	}
}

function buildTestMatcher(entries: Array<{ tokens: string[]; place: PlaceEntry }>): FSTMatcher {
	const nodes: FSTNode[] = [{ edges: new Map(), places: [] }]

	for (const { tokens, place } of entries) {
		let stateID = 0

		for (const token of tokens) {
			const node = nodes[stateID]!
			let next = node.edges.get(token)

			if (!next) {
				next = nodes.length
				nodes.push({ edges: new Map(), places: [] })
				node.edges.set(token, next)
			}

			stateID = next
		}

		nodes[stateID]!.places.push(place)
	}

	return FSTMatcher.fromNodes(nodes)
}

describe("del1-sidecar", () => {
	test("round-trips FD1 binary and verifies Damerau-Levenshtein <= 1 across all four edit operations", () => {
		const matcher = buildTestMatcher([
			{ tokens: ["auckland"], place: makePlace(1, "Auckland", 0.88) },
			{ tokens: ["pennsylvania"], place: makePlace(2, "Pennsylvania", 0.96, "region") },
			{ tokens: ["paris"], place: makePlace(3, "Paris", 0.92) },
			{ tokens: ["münchen"], place: makePlace(4, "München", 0.85) },
			{ tokens: ["san", "francisco"], place: makePlace(5, "San Francisco", 0.9) },
			{ tokens: ["abcdef"], place: makePlace(6, "Abcdef", 0.6) },
		])

		const { bytes, stats } = buildFSTDel1Sidecar(matcher)

		expect([...bytes.subarray(0, 4)]).toEqual(DEL1_MAGIC_BYTES)
		expect(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(4, true)).toBe(DEL1_FORMAT_VERSION)
		expect(stats.tokenCount).toBe(6) // `san` excluded (length 3 < 5); `francisco` included via multi-word place
		expect(stats.byteLength).toBe(bytes.byteLength)

		const lookup = new BinaryFSTDel1Lookup(bytes)
		expect(lookup.tokenCount).toBe(6)
		expect(lookup.hasToken("auckland")).toBe(true)
		expect(lookup.hasToken("francisco")).toBe(true)
		expect(lookup.hasToken("san")).toBe(false)

		// Deletion (query is 1 char shorter than canonical)
		expect(lookup.lookupFuzzyToken("pennsylv" + "nia")).toEqual(["pennsylvania"])
		expect(lookup.lookupFuzzyToken("pari")).toEqual(["paris"])

		// Insertion (query is 1 char longer than canonical)
		expect(lookup.lookupFuzzyToken("aucklland")).toEqual(["auckland"])
		expect(lookup.lookupFuzzyToken("pennsylvan" + "nia")).toEqual(["pennsylvania"])

		// Substitution (1 char replaced)
		expect(lookup.lookupFuzzyToken("aucklend")).toEqual(["auckland"])
		expect(lookup.lookupFuzzyToken("munchen")).toEqual(["münchen"])

		// Adjacent transposition (2 adjacent chars swapped)
		expect(lookup.lookupFuzzyToken("aucklnad")).toEqual(["auckland"])
		expect(lookup.lookupFuzzyToken("müncehn")).toEqual(["münchen"])
		expect(lookup.lookupFuzzyToken("frnacisco")).toEqual(["francisco"])

		// Distance >= 2 rejected even when sharing a 1-deletion (`bcdef`)
		expect(lookup.lookupFuzzyToken("bcdefg")).toEqual([])
		expect(lookup.lookupFuzzyToken("auckxxxx")).toEqual([])
		expect(lookup.lookupFuzzyToken("pnnsylvna")).toEqual([])
	})

	test("excludes numeric, short, over-long, and low-referential tokens", () => {
		const matcher = buildTestMatcher([
			{ tokens: ["york"], place: makePlace(1, "York", 0.9) }, // length 4 < 5
			{ tokens: ["12345"], place: makePlace(2, "12345", 0.9, "postalcode") }, // numeric
			{ tokens: ["sw1a1aa"], place: makePlace(3, "SW1A 1AA", 0.9, "postalcode") }, // contains digits
			{ tokens: ["hamletville"], place: makePlace(4, "Hamletville", 0.1) }, // referential < 0.2
			{ tokens: ["a".repeat(41)], place: makePlace(5, "A".repeat(41), 0.9) }, // length > 40
			{ tokens: ["portland"], place: makePlace(6, "Portland", 0.72) }, // eligible
		])

		const { bytes, stats } = buildFSTDel1Sidecar(matcher)
		const lookup = new BinaryFSTDel1Lookup(bytes)

		expect(stats.tokenCount).toBe(1)
		expect(lookup.hasToken("portland")).toBe(true)
		expect(lookup.hasToken("york")).toBe(false)
		expect(lookup.hasToken("12345")).toBe(false)
		expect(lookup.hasToken("sw1a1aa")).toBe(false)
		expect(lookup.hasToken("hamletville")).toBe(false)

		expect(lookup.lookupFuzzyToken("12345")).toEqual([])
		expect(lookup.lookupFuzzyToken("portlnd1")).toEqual([])
		expect(lookup.lookupFuzzyToken("yrok")).toEqual([])
		expect(lookup.lookupFuzzyToken("portlnad")).toEqual(["portland"])
	})

	test("caps buckets cleanly and retains higher-referential tokens first", () => {
		const matcher = buildTestMatcher([
			{ tokens: ["aaalow"], place: makePlace(1, "Aaalow", 0.25) },
			{ tokens: ["aaamid"], place: makePlace(2, "Aaamid", 0.55) },
			{ tokens: ["aaatop"], place: makePlace(3, "Aaatop", 0.95) },
			{ tokens: ["baatop"], place: makePlace(4, "Baatop", 0.85) },
			{ tokens: ["caatop"], place: makePlace(5, "Caatop", 0.75) },
			{ tokens: ["daatop"], place: makePlace(6, "Daatop", 0.35) },
		])

		const { bytes } = buildFSTDel1Sidecar(matcher, { maxBucketSize: 2 })
		const lookup = new BinaryFSTDel1Lookup(bytes)

		// All four `*aatop` tokens share the 1-deletion key `aatop`; cap=2 retains `aaatop` (0.95) and `baatop` (0.85).
		expect(lookup.lookupFuzzyToken("aatop")).toEqual(["aaatop", "baatop"])
	})

	test("produces identical lookup behavior when built from BinaryFSTMatcher or loaded at a non-zero offset", () => {
		const matcher = buildTestMatcher([
			{ tokens: ["seattle"], place: makePlace(1, "Seattle", 0.8) },
			{ tokens: ["chicago"], place: makePlace(2, "Chicago", 0.85) },
		])

		const fstBytes = serializeFST(matcher)
		const binaryMatcher = new BinaryFSTMatcher(fstBytes)
		expect(binaryMatcher.del1Sidecar).toBeNull()

		const fromObject = buildFSTDel1Sidecar(matcher)
		const fromBinary = buildFSTDel1Sidecar(binaryMatcher)
		expect(fromBinary.bytes).toEqual(fromObject.bytes)

		// Load from a non-zero byteOffset subarray to confirm alignment safety.
		const padded = new Uint8Array(fromBinary.bytes.byteLength + 7)
		padded.set(fromBinary.bytes, 7)

		const webMatcher = deserializeFSTWeb(fstBytes, padded.subarray(7))
		expect(webMatcher.del1Sidecar?.lookupFuzzyToken("chciago")).toEqual(["chicago"])
		expect(webMatcher.del1Sidecar?.lookupFuzzyToken("seattl")).toEqual(["seattle"])
	})

	test("handles an empty FST and rejects malformed sidecar buffers", () => {
		const emptyMatcher = FSTMatcher.fromNodes([{ edges: new Map(), places: [] }])
		const { bytes, stats } = buildFSTDel1Sidecar(emptyMatcher)

		expect(stats.tokenCount).toBe(0)
		expect(stats.bucketCount).toBe(0)

		const emptyLookup = new BinaryFSTDel1Lookup(bytes)
		expect(emptyLookup.lookupFuzzyToken("aucklnad")).toEqual([])

		expect(() => new BinaryFSTDel1Lookup(new Uint8Array(8))).toThrow(/too small/i)

		const badMagic = bytes.slice()
		badMagic[0] = 0x00
		expect(() => new BinaryFSTDel1Lookup(badMagic)).toThrow(/magic/i)

		const badVersion = bytes.slice()
		new DataView(badVersion.buffer).setUint16(4, 99, true)
		expect(() => new BinaryFSTDel1Lookup(badVersion)).toThrow(/version/i)
	})

	test("maps FST paths to sibling .del1.bin paths", () => {
		expect(del1SidecarPathFor("/mnt/mw/db/wof/fst-en-us.bin")).toBe("/mnt/mw/db/wof/fst-en-us.del1.bin")

		expect(del1SidecarPathFor("/mnt/mw/db/wof/fst-street-morphology.bin")).toBe(
			"/mnt/mw/db/wof/fst-street-morphology.del1.bin"
		)
	})

	test("serializes optional v2 skeleton buckets and recovers multi-edit phonetic and orthographic tokens", () => {
		const matcher = buildTestMatcher([
			{ tokens: ["münchen"], place: makePlace(1, "München", 0.92) },
			{ tokens: ["københavn"], place: makePlace(2, "København", 0.9) },
			{ tokens: ["düsseldorf"], place: makePlace(3, "Düsseldorf", 0.86) },
			{ tokens: ["霞が関"], place: makePlace(4, "霞が関", 0.8) },
			{ tokens: ["الإسماعيلية"], place: makePlace(5, "الإسماعيلية", 0.82) },
		])

		const { bytes, stats } = buildFSTDel1Sidecar(matcher, { minTokenLength: 3, includeSkeletons: true })
		const lookup = new BinaryFSTDel1Lookup(bytes)

		expect(lookup.version).toBe(2)
		expect(lookup.hasSkeletons).toBe(true)
		expect(stats.skelBucketCount).toBeGreaterThan(0)
		expect(stats.skelPostingCount).toBeGreaterThan(0)

		expect(lookup.lookupSkeletonToken("muenchen")).toEqual(["münchen"])
		expect(lookup.lookupSkeletonToken("koebenhavn")).toEqual(["københavn"])
		expect(lookup.lookupSkeletonToken("duesseldorf")).toEqual(["düsseldorf"])
		expect(lookup.lookupSkeletonToken("霞ヶ関")).toEqual(["霞が関"])
		expect(lookup.lookupSkeletonToken("الاسماعيليه")).toEqual(["الإسماعيلية"])
		// 1-delete lookup still remains strictly DL <= 1.
		expect(lookup.lookupFuzzyToken("duesseldorf")).toEqual([])
	})

	test("loads v2 zero-copy sidecar with 2,000 tokens in under 5 ms and rejects invalid exactSlotCount", () => {
		const alphabet = "abcdefghijklmnopqrstuvwxyz"

		const alphaTag = (n: number): string => {
			let v = n
			let s = ""

			for (let d = 0; d < 4; d++) {
				s = alphabet[v % 26]! + s
				v = Math.floor(v / 26)
			}

			return `place${s}`
		}

		const entries: Array<{ tokens: string[]; place: PlaceEntry }> = []

		for (let i = 0; i < 2000; i++) {
			const token = alphaTag(i)

			entries.push({ tokens: [token], place: makePlace(i + 1, token, 0.5) })
		}

		const matcher = buildTestMatcher(entries)
		const { bytes } = buildFSTDel1Sidecar(matcher, { includeSkeletons: true })

		const start = performance.now()
		const lookup = new BinaryFSTDel1Lookup(bytes)
		const elapsedMs = performance.now() - start

		expect(lookup.tokenCount).toBe(2000)
		expect(lookup.hasToken(alphaTag(42))).toBe(true)
		expect(elapsedMs).toBeLessThan(5)

		const badSlots = bytes.slice()
		new DataView(badSlots.buffer).setUint32(32, 300, true) // not a power of 2
		expect(() => new BinaryFSTDel1Lookup(badSlots)).toThrow(/exactSlotCount/i)
	})

	test("reads legacy v1 FD1 sidecar buffers cleanly", () => {
		// Construct a minimal valid v1 FD1 buffer containing one token ("paris") and its 5 delete hashes.
		const token = "paris"
		const tokenBytes = new TextEncoder().encode(token)

		// Compute the 5 distinct 1-delete FNV-1a hashes sorted ascending.
		const fnv1a = (str: string): number => {
			let hash = 0x81_1c_9d_c5

			for (let i = 0; i < str.length; i++) {
				hash ^= str.charCodeAt(i)
				hash = Math.imul(hash, 0x01_00_01_93)
			}

			return hash >>> 0
		}

		const delHashes = Array.from({ length: token.length }, (_, i) => token.slice(0, i) + token.slice(i + 1))
			.map(fnv1a)
			.toSorted((a, b) => a - b)

		const totalBytes = 32 + 8 + tokenBytes.byteLength + delHashes.length * 4 + delHashes.length + delHashes.length * 2
		const buf = new Uint8Array(totalBytes)
		const view = new DataView(buf.buffer)

		buf.set(DEL1_MAGIC_BYTES, 0)
		view.setUint16(4, 1, true) // version 1
		view.setUint16(6, 1, true) // u16 postings
		view.setUint32(8, 1, true) // tokenCount
		view.setUint32(12, tokenBytes.byteLength, true)
		view.setUint32(16, delHashes.length, true) // bucketCount
		view.setUint32(20, delHashes.length, true) // postingCount
		view.setUint16(24, 5, true)
		view.setUint16(26, 40, true)
		view.setUint16(28, 16, true)

		let pos = 32
		view.setUint32(pos, 0, true)
		pos += 4
		view.setUint32(pos, tokenBytes.byteLength, true)
		pos += 4
		buf.set(tokenBytes, pos)
		pos += tokenBytes.byteLength

		for (const hash of delHashes) {
			view.setUint32(pos, hash, true)
			pos += 4
		}

		buf.fill(1, pos, pos + delHashes.length)
		pos += delHashes.length

		for (const _hash of delHashes) {
			view.setUint16(pos, 0, true)
			pos += 2
		}

		const lookup = new BinaryFSTDel1Lookup(buf)

		expect(lookup.version).toBe(1)
		expect(lookup.hasSkeletons).toBe(false)
		expect(lookup.hasToken("paris")).toBe(true)
		expect(lookup.lookupFuzzyToken("parsi")).toEqual(["paris"])
		expect(lookup.lookupSkeletonToken("paris")).toEqual([])
	})
})
