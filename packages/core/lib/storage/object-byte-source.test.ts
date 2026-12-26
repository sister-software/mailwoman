// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { createInMemoryByteSource, ObjectByteEtagMismatchError } from "#storage/object-byte-source"

describe("createInMemoryByteSource", () => {
	test("serves head metadata and exact byte slices", async () => {
		const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])
		const source = createInMemoryByteSource("sample.pmtiles", bytes, { etag: '"v1"' })

		expect(source.key).toBe("sample.pmtiles")
		await expect(source.head()).resolves.toEqual({ size: 8, etag: '"v1"' })

		const range = await source.readRange(2, 4, { etag: '"v1"' })

		expect(range).not.toBeNull()
		expect([...new Uint8Array(range!.data)]).toEqual([2, 3, 4, 5])
		expect(range!.etag).toBe('"v1"')
	})

	test("throws ObjectByteEtagMismatchError on mismatched etag and clamps past EOF", async () => {
		const source = createInMemoryByteSource("sample.pmtiles", new Uint8Array([10, 20, 30]), { etag: '"v2"' })

		await expect(source.readRange(0, 2, { etag: '"v1"' })).rejects.toThrow(ObjectByteEtagMismatchError)

		const tail = await source.readRange(2, 10)

		expect([...new Uint8Array(tail!.data)]).toEqual([30])
	})
})
