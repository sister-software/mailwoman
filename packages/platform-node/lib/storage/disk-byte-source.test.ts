// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { ObjectByteEtagMismatchError } from "@mailwoman/sdk/storage/object-byte-source"
import { describe, expect, it } from "vitest"

import { temporaryDirectory } from "#fs/temporary"
import { writeLocalTextFile } from "#fs/writers"
import { createDiskByteSource } from "#storage/disk-byte-source"

describe("createDiskByteSource", () => {
	it("reads head metadata and byte ranges from a local file and enforces etag checks", async () => {
		await using dir = await temporaryDirectory("disk-byte-source")
		const filePath = dir.path("sample.bin")
		await writeLocalTextFile("0123456789abcdef", filePath)

		await using source = createDiskByteSource(filePath, "sample.bin")
		const head = await source.head()

		expect(head?.size).toBe(16)
		expect(head?.etag).toBeTruthy()

		const slice = await source.readRange(4, 6, { etag: head?.etag })
		expect(slice).not.toBeNull()
		expect(new TextDecoder().decode(slice!.data)).toBe("456789")

		const pastEnd = await source.readRange(100, 10)
		expect(pastEnd?.data.byteLength).toBe(0)

		await expect(source.readRange(0, 4, { etag: '"wrong"' })).rejects.toThrow(ObjectByteEtagMismatchError)
	})

	it("returns null for missing files", async () => {
		await using dir = await temporaryDirectory("disk-byte-source-missing")
		await using source = createDiskByteSource(dir.path("absent.bin"))

		await expect(source.head()).resolves.toBeNull()
		await expect(source.readRange(0, 8)).resolves.toBeNull()
	})
})
