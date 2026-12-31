// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test, vi } from "vitest"

import { EMBEDDING_HEADER_BYTES, EmbeddingLayout, EmbeddingTable, type EmbeddingRangeReader } from "#embedding/rows"

function buildMWE1(options: {
	vocabSize: number
	hidden: number
	scale?: number
	zeroPoint?: number
	layout: EmbeddingLayout
	ids?: readonly number[]
}): Uint8Array {
	const { vocabSize, hidden, scale = 0.5, zeroPoint = 0, layout } = options
	const ids = layout === EmbeddingLayout.Subset ? (options.ids ?? []) : Array.from({ length: vocabSize }, (_, i) => i)
	const idBytes = layout === EmbeddingLayout.Subset ? ids.length * 4 : 0
	const buffer = new ArrayBuffer(EMBEDDING_HEADER_BYTES + idBytes + ids.length * hidden)
	const view = new DataView(buffer)
	const bytes = new Uint8Array(buffer)

	view.setUint32(0, 0x31_45_57_4d, true)
	view.setUint32(4, EMBEDDING_HEADER_BYTES, true)
	view.setUint32(8, vocabSize, true)
	view.setUint32(12, hidden, true)
	view.setFloat32(16, scale, true)
	view.setUint32(20, zeroPoint, true)
	view.setUint32(24, ids.length, true)
	view.setUint32(28, layout, true)

	if (layout === EmbeddingLayout.Subset) {
		ids.forEach((id, k) => view.setUint32(EMBEDDING_HEADER_BYTES + 4 * k, id, true))
	}

	const bodyOffset = EMBEDDING_HEADER_BYTES + idBytes

	ids.forEach((id, k) => {
		for (let j = 0; j < hidden; j++) {
			bytes[bodyOffset + k * hidden + j] = (id + j) & 0xff
		}
	})

	return bytes
}

function makeRangeReader(fullBytes: Uint8Array): { reader: EmbeddingRangeReader; spy: ReturnType<typeof vi.fn> } {
	const spy = vi.fn(async (offset: number, length: number) => fullBytes.slice(offset, offset + length))

	return { reader: spy, spy }
}

describe("EmbeddingTable LRU row bound", () => {
	test("evicts least-recently-used rows past maxRows and re-reads evicted rows on demand", async () => {
		const hidden = 4
		const full = buildMWE1({ vocabSize: 16, hidden, layout: EmbeddingLayout.Full })
		const subset = buildMWE1({ vocabSize: 16, hidden, layout: EmbeddingLayout.Subset, ids: [0, 1] })
		const { reader, spy } = makeRangeReader(full)

		const table = EmbeddingTable.fromBytes(subset, reader, { maxRows: 4 })

		expect(table.residentRows).toBe(2)

		// Load rows 2 and 3 (resident: 0, 1, 2, 3).
		await table.embed([2, 3], 3)
		expect(table.residentRows).toBe(4)
		expect(spy).toHaveBeenCalledTimes(1)

		// Touch row 1 so row 2 becomes older than row 1 (resident order: 2, 3, 0, 1).
		await table.embed([1], 2)
		expect(spy).toHaveBeenCalledTimes(1)

		// Load rows 4 and 5.
		// With `maxRows` at 4, the cache evicts the least-recently-used entries outside the batch ({4, 5, 0}).
		await table.embed([4, 5], 3)
		expect(table.residentRows).toBe(4)
		expect(spy).toHaveBeenCalledTimes(2)

		// Row 1 was touched more recently than 2 and 3, so row 1 stays resident while row 2 must be re-read.
		await table.embed([1], 2)
		expect(spy).toHaveBeenCalledTimes(2)

		await table.embed([2], 2)
		expect(spy).toHaveBeenCalledTimes(3)
		expect(table.residentRows).toBe(4)
	})

	test("preserves every row in the active batch even when the batch exceeds maxRows", async () => {
		const hidden = 2
		const full = buildMWE1({ vocabSize: 16, hidden, layout: EmbeddingLayout.Full })
		const subset = buildMWE1({ vocabSize: 16, hidden, layout: EmbeddingLayout.Subset, ids: [0] })
		const { reader } = makeRangeReader(full)

		const table = EmbeddingTable.fromBytes(subset, reader, { maxRows: 2 })
		const { data, dims } = await table.embed([1, 2, 3], 4)

		expect(dims).toEqual([1, 4, 2])
		// Row 1 has [1, 2] * 0.5 = [0.5, 1], row 2 has [2, 3] * 0.5 = [1, 1.5],
		// row 3 has [3, 4] * 0.5 = [1.5, 2], pad 0 has [0, 0.5].
		expect(Array.from(data)).toEqual([0.5, 1, 1, 1.5, 1.5, 2, 0, 0.5])
		expect(table.residentRows).toBe(4)
	})

	test("never evicts rows from a full table without a range reader", async () => {
		const full = buildMWE1({ vocabSize: 8, hidden: 2, layout: EmbeddingLayout.Full })
		const table = EmbeddingTable.fromBytes(full, null, { maxRows: 2 })

		await table.embed([0, 1, 2, 3], 4)
		expect(table.residentRows).toBe(8)
	})
})
