// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The batch API states `updated` as an ISO timestamp, and the latest job is the
 *   most recently updated entry with a `job` id.
 */

import { gzipSync } from "node:zlib"

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import {
	finalizeOpenAddressesDownload,
	isGzipMagic,
	latestMemberJob,
	latestOpenAddressesJob,
} from "#sdk/fetch/openaddresses"

describe("latestOpenAddressesJob", () => {
	it("picks the most recently updated entry by its ISO timestamp, whatever order the API lists them in", () => {
		const entries = [
			{ source: "us/tx/nueces", job: 202_092, updated: "2021-12-31T10:00:00.000Z" },
			{ source: "us/tx/nueces", job: 944_001, updated: "2026-10-30T15:01:55.655Z" },
			{ source: "us/tx/nueces", job: 600_000, updated: "2024-03-01T00:00:00.000Z" },
		]

		expect(latestOpenAddressesJob(entries)?.job).toBe(944_001)
	})

	it("skips an entry that names no job, and answers undefined when none does", () => {
		expect(latestOpenAddressesJob([{ source: "us/ak/anchorage", updated: "2026-10-30T15:01:55.655Z" }])).toBeUndefined()
	})
})

describe("latestMemberJob", () => {
	it("reads only the member's own jobs when the API also returns a member it prefixes", () => {
		// The API's answer for `source=us/fl/statewide`, in the shape it returned on 2026-11-10.
		const entries = [
			{ source: "us/fl/statewide", job: 905, updated: "2020-08-21T06:36:14.690Z" },
			{ source: "us/fl/statewide2", job: 313_650, updated: "2022-11-11T13:26:22.320Z" },
		]

		expect(latestMemberJob(entries, "us/fl/statewide")?.job).toBe(905)
		expect(latestMemberJob(entries, "us/fl/statewide2")?.job).toBe(313_650)
	})

	it("answers undefined when the API returns only other members' jobs", () => {
		expect(
			latestMemberJob(
				[{ source: "us/fl/orange_county", job: 98_751, updated: "2021-04-23T13:27:48.486Z" }],
				"us/fl/orange"
			)
		).toBeUndefined()
	})
})

describe("finalizeOpenAddressesDownload", () => {
	it("detects gzip magic bytes directly and decompresses gzip archives instead of renaming raw bytes", async () => {
		expect(isGzipMagic(new Uint8Array([0x1f, 0x8b, 0x08]))).toBe(true)
		expect(isGzipMagic(new Uint8Array([0x7b, 0x22]))).toBe(false)
		expect(isGzipMagic(new Uint8Array([0x1f]))).toBe(false)

		await using scratch = await temporaryDirectory("oa-gzip-")
		const payload = '{"type":"Feature","properties":{"number":"1"}}\n'
		const tmpGz = scratch.path("collection.geojsonl.gz.tmp")
		const tmpRaw = scratch.path("collection.geojsonl.tmp")
		const out = scratch.path("collection.geojsonl")

		await writeLocalFile(gzipSync(Buffer.from(payload, "utf8")), tmpGz)

		const kind = await finalizeOpenAddressesDownload(tmpGz, tmpRaw, out)

		expect(kind).toBe("gzip")
		await expect(readLocalTextFile(out)).resolves.toBe(payload)
		await expect(pathExists(tmpGz)).resolves.toBe(false)
	})

	it("moves plain uncompressed JSONL directly to the output path", async () => {
		await using scratch = await temporaryDirectory("oa-plain-")
		const payload = '{"type":"Feature","properties":{"number":"2"}}\n'
		const tmpGz = scratch.path("collection.geojsonl.gz.tmp")
		const tmpRaw = scratch.path("collection.geojsonl.tmp")
		const out = scratch.path("collection.geojsonl")

		await writeLocalFile(payload, tmpGz)

		const kind = await finalizeOpenAddressesDownload(tmpGz, tmpRaw, out)

		expect(kind).toBe("plain")
		await expect(readLocalTextFile(out)).resolves.toBe(payload)
		await expect(pathExists(tmpGz)).resolves.toBe(false)
	})
})
