// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ComponentTag } from "@mailwoman/codex/component"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	MASK_PROFILE_HISTOGRAM_BUCKETS,
	MASK_PROFILE_MAX_LABEL_SEQUENCES,
	MaskProfile,
	type MaskProfileRecordInput,
	mergeMaskProfileSnapshots,
	UNMASKED_SHAPE_KEY,
} from "#pipeline/mask/profile"
import type { QueryShapeLite } from "#pipeline/types"

function makeShape(
	tokens: ReadonlyArray<{ body: string; class: string; segment?: number }>,
	generation?: "legacy" | "postal"
): QueryShapeLite {
	const segmentBuckets = new Map<number, { start: number; end: number; parts: string[] }>()
	const tokenClasses: NonNullable<QueryShapeLite["tokenClasses"]>[number][] = []
	let offset = 0

	for (const token of tokens) {
		const segmentIndex = token.segment ?? 0
		const start = offset
		const end = start + token.body.length

		offset = end + 2

		tokenClasses.push({
			span: { start, end, body: token.body },
			class: token.class,
			script: null,
		})

		const bucket = segmentBuckets.get(segmentIndex)

		if (bucket) {
			bucket.end = end
			bucket.parts.push(token.body)
		} else {
			segmentBuckets.set(segmentIndex, { start, end, parts: [token.body] })
		}
	}

	const segments = Array.from(segmentBuckets.entries())
		.toSorted(([left], [right]) => left - right)
		.map(([index, bucket]) => ({
			body: bucket.parts.join(" "),
			index,
			span: { start: bucket.start, end: bucket.end },
		}))

	return {
		knownFormats: [],
		characterClass: null,
		scripts: null,
		totalLength: offset,
		segments,
		tokenClasses,
		...(generation ? { generation } : {}),
	}
}

function makeNode(
	tag: ComponentTag,
	value: string,
	start: number,
	end: number,
	children: AddressNode[] = []
): AddressNode {
	return { tag, value, start, end, confidence: 0.95, children }
}

function makeRecord(opts: {
	tokens: ReadonlyArray<{ body: string; class: string; segment?: number }>
	nodes: AddressNode[]
	timing: Record<string, number>
	generation?: "legacy" | "postal"
}): MaskProfileRecordInput {
	const tree: AddressTree = { raw: opts.tokens.map((token) => token.body).join(" "), roots: opts.nodes }

	return {
		queryShape: makeShape(opts.tokens, opts.generation),
		tree,
		timing: opts.timing,
	}
}

describe("MaskProfile", () => {
	it("records masks, per-stage sums and maxima, 16-bucket histogram, written-order label sequences, and tail repeats", () => {
		const profile = new MaskProfile()

		// Containment nests house_number under street and postcode under locality.
		// Written order sorts by start offset.
		const tree1: AddressNode[] = [
			makeNode("locality", "Paris", 22, 27, [makeNode("postcode", "75002", 16, 21)]),
			makeNode("street", "Rue de la Paix", 3, 17, [makeNode("house_number", "12", 0, 2)]),
		]

		const tree2: AddressNode[] = [
			makeNode("locality", "PARIS", 24, 29, [makeNode("postcode", "75002", 18, 23)]),
			makeNode("street", "Avenue Opera", 3, 15, [makeNode("house_number", "44", 0, 2)]),
		]

		const r1 = makeRecord({
			tokens: [
				{ body: "12", class: "digit", segment: 0 },
				{ body: "Rue", class: "alpha", segment: 0 },
				{ body: "75002", class: "digit", segment: 1 },
				{ body: "Paris", class: "alpha", segment: 1 },
			],
			nodes: tree1,
			timing: { normalize: 0.1, "token-classify": 2.4, resolve: 1.5 },
			generation: "postal",
		})

		const r2 = makeRecord({
			tokens: [
				{ body: "44", class: "digit", segment: 0 },
				{ body: "Avenue", class: "alpha", segment: 0 },
				{ body: "75002", class: "digit", segment: 1 },
				{ body: "PARIS", class: "alpha", segment: 1 },
			],
			nodes: tree2,
			timing: { normalize: 0.2, "token-classify": 3.6, resolve: 0.5 },
			generation: "postal",
		})

		profile.record(r1)
		profile.record(r2)

		const snap = profile.snapshot()

		expect(snap.version).toBe(1)
		expect(snap.shapeGeneration).toBe("postal")
		expect(snap.rows).toBe(2)
		expect(snap.evictedRows).toBe(0)
		expect(snap.entries).toHaveLength(1)

		const entry = snap.entries[0]!

		expect(entry.mask).toBe("99 A+ , 99999 A+")
		expect(entry.rows).toBe(2)
		expect(entry.totalMs).toBeCloseTo(8.3, 6)
		expect(entry.stages["token-classify"]?.sumMs).toBeCloseTo(6, 6)
		expect(entry.stages["token-classify"]?.maxMs).toBeCloseTo(3.6, 6)
		expect(entry.stages["resolve"]?.sumMs).toBeCloseTo(2, 6)
		expect(entry.stages["resolve"]?.maxMs).toBeCloseTo(1.5, 6)
		expect(entry.histogram).toHaveLength(MASK_PROFILE_HISTOGRAM_BUCKETS)
		// Both rows have totalMs in [4, 8): 4.0 ms and 4.3 ms -> bucket 5.
		expect(entry.histogram[5]).toBe(2)
		expect(entry.histogram.reduce((sum, count) => sum + count, 0)).toBe(2)
		expect(entry.labelSequences).toEqual([{ sequence: "house_number street postcode locality", rows: 2 }])
		expect(entry.otherLabelSequenceRows).toBe(0)
		// r2 has the same folded administrative tail ("paris", "75002") as r1.
		expect(entry.tailRepeats).toBe(1)
		expect(entry.tailHashes).toHaveLength(1)
	})

	it("preserves rows + evictedRows === total record calls under least-counted eviction", () => {
		const profile = new MaskProfile({ maxMasks: 3 })

		const recordMask = (digits: string) => {
			profile.record(
				makeRecord({
					tokens: [
						{ body: digits, class: "digit", segment: 0 },
						{ body: "Main", class: "alpha", segment: 0 },
					],
					nodes: [makeNode("house_number", digits, 0, digits.length)],
					timing: { "token-classify": 1 },
				})
			)
		}

		// Mask "9 A+" gets 5 rows, "99 A+" gets 3 rows, "999 A+" gets 1 row.
		for (let i = 0; i < 5; i++) {
			recordMask("1")
		}

		for (let i = 0; i < 3; i++) {
			recordMask("12")
		}

		recordMask("123")

		// Each new mask beyond the cap evicts the least-counted entry (1 row each).
		recordMask("1234")
		recordMask("12345")
		recordMask("123456")

		const totalCalls = 5 + 3 + 1 + 1 + 1 + 1
		const snap = profile.snapshot()

		expect(snap.entries).toHaveLength(3)
		expect(snap.rows + snap.evictedRows).toBe(totalCalls)
		expect(snap.evictedRows).toBe(3)
		expect(snap.entries.map((entry) => entry.mask)).toEqual(["9 A+", "99 A+", "999999 A+"])
	})

	it("caps label sequences at 8 per mask and counts overflow in otherLabelSequenceRows", () => {
		const profile = new MaskProfile()

		const tags: ComponentTag[] = [
			"house_number",
			"street",
			"locality",
			"region",
			"postcode",
			"country",
			"unit",
			"building_number",
			"building_name",
			"district",
		]

		for (const tag of tags) {
			profile.record(
				makeRecord({
					tokens: [{ body: "Value", class: "alpha", segment: 0 }],
					nodes: [makeNode(tag, "Value", 0, 5)],
					timing: { "token-classify": 1 },
				})
			)
		}

		const entry = profile.snapshot().entries[0]!

		expect(entry.rows).toBe(tags.length)
		expect(entry.labelSequences).toHaveLength(MASK_PROFILE_MAX_LABEL_SEQUENCES)
		expect(entry.otherLabelSequenceRows).toBe(tags.length - MASK_PROFILE_MAX_LABEL_SEQUENCES)
	})

	it("records shapes with null tokenClasses or segments under UNMASKED_SHAPE_KEY without dropping rows", () => {
		const profile = new MaskProfile()

		profile.record({
			queryShape: {
				knownFormats: [],
				characterClass: null,
				scripts: null,
				totalLength: null,
				segments: null,
				tokenClasses: null,
			},
			tree: { raw: "", roots: [] },
			timing: { normalize: 0.05 },
		})

		const snap = profile.snapshot()

		expect(snap.rows + snap.evictedRows).toBe(1)
		expect(snap.entries[0]?.mask).toBe(UNMASKED_SHAPE_KEY)
	})

	it("merges two snapshots identically to one collector that saw both partitions when caps are not reached", () => {
		const partitionA: MaskProfileRecordInput[] = [
			makeRecord({
				tokens: [
					{ body: "18", class: "digit", segment: 0 },
					{ body: "Route", class: "alpha", segment: 0 },
					{ body: "48160", class: "digit", segment: 1 },
					{ body: "Boubaux", class: "alpha", segment: 1 },
				],
				nodes: [
					makeNode("house_number", "18", 0, 2),
					makeNode("street", "Route", 3, 8),
					makeNode("postcode", "48160", 10, 15),
					makeNode("locality", "Boubaux", 16, 23),
				],
				timing: { normalize: 0.1, "token-classify": 2.5, resolve: 4 },
			}),
			makeRecord({
				tokens: [
					{ body: "3004", class: "digit", segment: 0 },
					{ body: "SCOTT", class: "alpha", segment: 0 },
					{ body: "OXFORD", class: "alpha", segment: 1 },
					{ body: "OH", class: "alpha", segment: 2 },
					{ body: "45056", class: "digit", segment: 2 },
				],
				nodes: [
					makeNode("house_number", "3004", 0, 4),
					makeNode("street", "SCOTT", 5, 10),
					makeNode("locality", "OXFORD", 12, 18),
					makeNode("region", "OH", 20, 22),
					makeNode("postcode", "45056", 23, 28),
				],
				timing: { normalize: 0.2, "token-classify": 3.1, resolve: 5.5 },
			}),
		]

		const partitionB: MaskProfileRecordInput[] = [
			// Same mask and same tail as partitionA[0], testing cross-snapshot tail repetition within one mask.
			makeRecord({
				tokens: [
					{ body: "22", class: "digit", segment: 0 },
					{ body: "Chemin", class: "alpha", segment: 0 },
					{ body: "48160", class: "digit", segment: 1 },
					{ body: "BOUBAUX", class: "alpha", segment: 1 },
				],
				nodes: [
					makeNode("house_number", "22", 0, 2),
					makeNode("street", "Chemin", 3, 9),
					makeNode("postcode", "48160", 11, 16),
					makeNode("locality", "BOUBAUX", 17, 24),
				],
				timing: { normalize: 0.15, "token-classify": 1.9, resolve: 6.2 },
			}),
			// Different mask but same tail as partitionA[1], testing cross-snapshot tail repetition across masks.
			makeRecord({
				tokens: [
					{ body: "7", class: "digit", segment: 0 },
					{ body: "HIGH", class: "alpha", segment: 0 },
					{ body: "OXFORD", class: "alpha", segment: 1 },
					{ body: "OH", class: "alpha", segment: 2 },
					{ body: "45056", class: "digit", segment: 2 },
				],
				nodes: [
					makeNode("house_number", "7", 0, 1),
					makeNode("street", "HIGH", 2, 6),
					makeNode("locality", "OXFORD", 8, 14),
					makeNode("region", "OH", 16, 18),
					makeNode("postcode", "45056", 19, 24),
				],
				timing: { normalize: 0.08, "token-classify": 2.2, resolve: 3.1 },
			}),
		]

		const combined = new MaskProfile()

		for (const item of [...partitionA, ...partitionB]) {
			combined.record(item)
		}

		const first = new MaskProfile()

		for (const item of partitionA) {
			first.record(item)
		}

		const second = new MaskProfile()

		for (const item of partitionB) {
			second.record(item)
		}

		const merged = mergeMaskProfileSnapshots([first.snapshot(), second.snapshot()])

		expect(merged).toEqual(combined.snapshot())
	})

	it("re-applies maxMasks during merge and preserves total rows + evictedRows", () => {
		const a = new MaskProfile({ maxMasks: 2 })
		const b = new MaskProfile({ maxMasks: 2 })

		const rec = (digits: string) =>
			makeRecord({
				tokens: [{ body: digits, class: "digit", segment: 0 }],
				nodes: [makeNode("house_number", digits, 0, digits.length)],
				timing: { "token-classify": 1 },
			})

		a.record(rec("1"))
		a.record(rec("1"))
		a.record(rec("12"))
		b.record(rec("123"))
		b.record(rec("123"))
		b.record(rec("1234"))

		const merged = mergeMaskProfileSnapshots([a.snapshot(), b.snapshot()], { maxMasks: 2 })

		expect(merged.entries).toHaveLength(2)
		expect(merged.rows).toBe(4)
		expect(merged.evictedRows).toBe(2)
		expect(merged.rows + merged.evictedRows).toBe(6)
	})

	it("serializes to JSON containing zero alphabetic or mixed tokens of 3+ characters from recorded inputs", () => {
		const profile = new MaskProfile()

		const inputs: Array<{
			tokens: ReadonlyArray<{ body: string; class: string; segment: number }>
			nodes: AddressNode[]
		}> = [
			{
				tokens: [
					{ body: "18", class: "digit", segment: 0 },
					{ body: "Pendedis", class: "alpha", segment: 0 },
					{ body: "48160", class: "digit", segment: 1 },
					{ body: "Saint-Martin-de-Boubaux", class: "alpha", segment: 1 },
				],
				nodes: [
					makeNode("house_number", "18", 0, 2),
					makeNode("street", "Pendedis", 3, 11),
					makeNode("postcode", "48160", 13, 18),
					makeNode("locality", "Saint-Martin-de-Boubaux", 19, 42),
				],
			},
			{
				tokens: [
					{ body: "Konrad-Zuse-Straße", class: "alpha", segment: 0 },
					{ body: "10", class: "digit", segment: 0 },
					{ body: "02977", class: "digit", segment: 1 },
					{ body: "Hoyerswerda", class: "alpha", segment: 1 },
				],
				nodes: [
					makeNode("street", "Konrad-Zuse-Straße", 0, 18),
					makeNode("house_number", "10", 19, 21),
					makeNode("postcode", "02977", 23, 28),
					makeNode("locality", "Hoyerswerda", 29, 40),
				],
			},
			{
				tokens: [
					{ body: "Kārklu", class: "alpha", segment: 0 },
					{ body: "iela", class: "alpha", segment: 0 },
					{ body: "17", class: "digit", segment: 0 },
					{ body: "Rīga", class: "alpha", segment: 1 },
					{ body: "LV-1029", class: "mixed", segment: 2 },
				],
				nodes: [
					makeNode("street", "Kārklu iela", 0, 11),
					makeNode("house_number", "17", 12, 14),
					makeNode("locality", "Rīga", 16, 20),
					makeNode("postcode", "LV-1029", 22, 29),
				],
			},
			{
				tokens: [
					{ body: "3004", class: "digit", segment: 0 },
					{ body: "SCOTT", class: "alpha", segment: 0 },
					{ body: "Cafe", class: "alpha", segment: 0 },
					{ body: "OXFORD", class: "alpha", segment: 1 },
					{ body: "B72A", class: "mixed", segment: 2 },
				],
				nodes: [
					makeNode("house_number", "3004", 0, 4),
					makeNode("street", "SCOTT Cafe", 5, 15),
					makeNode("locality", "OXFORD", 17, 23),
					makeNode("postcode", "B72A", 25, 29),
				],
			},
		]

		for (const sample of inputs) {
			profile.record(
				makeRecord({
					tokens: sample.tokens,
					nodes: sample.nodes,
					timing: { normalize: 0.1, "token-classify": 2, resolve: 3 },
				})
			)
		}

		const json = stringifyJSON(profile.snapshot()).toLowerCase()

		for (const sample of inputs) {
			for (const token of sample.tokens) {
				if ((token.class === "alpha" || token.class === "mixed") && token.body.length >= 3) {
					expect(json).not.toContain(token.body.toLowerCase())
				}
			}
		}
	})
})
