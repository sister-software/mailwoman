// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Verifies HTTP 429 retry behavior in the TIGER archive downloader.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { createFakeClock } from "@mailwoman/platform-node/test/clocks"
import { StreamHTTPStatusError } from "@mailwoman/transport/stream-to-disk"
import { afterEach, describe, expect, it, vi } from "vitest"

import { downloadIfNeeded } from "#sdk/download"

afterEach(() => {
	vi.unstubAllGlobals()
})

describe("downloadIfNeeded", () => {
	it("retries HTTP 429 with Retry-After and writes the recovered archive", async () => {
		const responses = [
			new Response("rate limited", { status: 429, headers: { "retry-after": "4" } }),
			new Response("archive-bytes", { status: 200 }),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory("tiger-dl-")
		const dest = scratch.path("tl_2023_50001_edges.zip")

		const cached = await downloadIfNeeded("https://www2.census.gov/test.zip", dest, { clock })

		expect(cached).toBe(false)
		expect(calls).toBe(2)
		expect(clock.sleepCalls).toEqual([4000])
		await expect(readLocalTextFile(dest)).resolves.toBe("archive-bytes")
	})

	it("throws StreamHTTPStatusError after exhausting retries on persistent HTTP 429", async () => {
		let calls = 0

		vi.stubGlobal("fetch", async () => {
			calls++

			return new Response("too many requests", { status: 429 })
		})

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory("tiger-dl-fail-")
		const dest = scratch.path("tl_2023_50001_edges.zip")

		const error = await downloadIfNeeded("https://www2.census.gov/test.zip", dest, {
			maxAttempts: 3,
			baseDelayMs: 1000,
			clock,
			random: () => 1,
		}).catch((caught: unknown) => caught)

		expect(calls).toBe(3)
		expect(clock.sleepCalls).toEqual([1000, 2000])
		expect(error).toBeInstanceOf(StreamHTTPStatusError)
		expect((error as StreamHTTPStatusError).status).toBe(429)
		await expect(pathExists(dest)).resolves.toBe(false)
	})
})
