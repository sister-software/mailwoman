// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Unit tests for HTTP 429 retry, Retry-After parsing, backoff, and shared host cooldown in `situs interpolation`.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { createFakeClock, VirtualClock } from "@mailwoman/platform-node/test/clocks"
import { StreamHTTPStatusError } from "@mailwoman/transport/stream-to-disk"
import { afterEach, describe, expect, it, vi } from "vitest"

import { downloadFile, downloadParallel, spec } from "./index.tsx"

afterEach(() => {
	vi.unstubAllGlobals()
})

describe("situs interpolation download policy", () => {
	it("defaults concurrency to 2 to avoid census.gov HTTP 429 rate limiting", () => {
		expect(spec.options.concurrency.default).toBe(2)
	})

	it("retries HTTP 429 honoring delta-seconds Retry-After and logs the retry", async () => {
		const responses = [
			new Response("too many requests", { status: 429, headers: { "retry-after": "9" } }),
			new Response("zip-data", { status: 200 }),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock()
		const logs: string[] = []
		const rateLimits: number[] = []
		await using scratch = await temporaryDirectory("interp-dl-sec-")
		const dest = scratch.path("tl_2023_17031_edges.zip")

		await downloadFile("https://www2.census.gov/geo/tiger/TIGER2023/EDGES/tl_2023_17031_edges.zip", dest, {
			clock,
			log: (line) => logs.push(line),
			onRateLimit: (delayMs) => rateLimits.push(delayMs),
		})

		expect(calls).toBe(2)
		expect(clock.sleepCalls).toEqual([9000])
		expect(rateLimits).toEqual([9000])
		expect(logs).toHaveLength(1)
		expect(logs[0]).toContain("HTTP 429")
		expect(logs[0]).toContain("9000ms")
		await expect(readLocalTextFile(dest)).resolves.toBe("zip-data")
	})

	it("retries HTTP 429 honoring HTTP-date Retry-After", async () => {
		const startAt = Date.parse("Sat, 05 Dec 2026 18:00:00 GMT")
		const retryAt = "Sat, 05 Dec 2026 18:00:15 GMT"

		const responses = [
			new Response("too many requests", { status: 429, headers: { "retry-after": retryAt } }),
			new Response("zip-data", { status: 200 }),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock(startAt)
		await using scratch = await temporaryDirectory("interp-dl-date-")
		const dest = scratch.path("tl_2023_50023_edges.zip")

		await downloadFile("https://www2.census.gov/geo/tiger/TIGER2023/EDGES/tl_2023_50023_edges.zip", dest, {
			clock,
			log: () => undefined,
		})

		expect(calls).toBe(2)
		expect(clock.sleepCalls).toEqual([15_000])
		await expect(readLocalTextFile(dest)).resolves.toBe("zip-data")
	})

	it("falls back to bounded exponential backoff with jitter when 429 omits Retry-After", async () => {
		const responses = [
			new Response("rate limited", { status: 429 }),
			new Response("rate limited", { status: 429 }),
			new Response("zip-data", { status: 200 }),
		]

		let calls = 0

		vi.stubGlobal("fetch", async () => responses[calls++]!)

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory("interp-dl-backoff-")
		const dest = scratch.path("tl_2023_34027_edges.zip")

		await downloadFile("https://www2.census.gov/geo/tiger/TIGER2023/EDGES/tl_2023_34027_edges.zip", dest, {
			clock,
			baseDelayMs: 2000,
			maxDelayMs: 10_000,
			random: () => 0.5,
			log: () => undefined,
		})

		expect(calls).toBe(3)
		expect(clock.sleepCalls).toEqual([1500, 3000])
		await expect(readLocalTextFile(dest)).resolves.toBe("zip-data")
	})

	it("fails after exhausting attempts on persistent HTTP 429", async () => {
		let calls = 0

		vi.stubGlobal("fetch", async () => {
			calls++

			return new Response("too many requests", { status: 429, headers: { "retry-after": "3" } })
		})

		const clock = createFakeClock()
		await using scratch = await temporaryDirectory("interp-dl-exhaust-")
		const dest = scratch.path("tl_2023_17031_edges.zip")

		const error = await downloadFile(
			"https://www2.census.gov/geo/tiger/TIGER2023/EDGES/tl_2023_17031_edges.zip",
			dest,
			{
				maxAttempts: 3,
				clock,
				log: () => undefined,
			}
		).catch((caught: unknown) => caught)

		expect(calls).toBe(3)
		expect(clock.sleepCalls).toEqual([3000, 3000])
		expect(error).toBeInstanceOf(StreamHTTPStatusError)
		expect((error as StreamHTTPStatusError).status).toBe(429)
	})
})

describe("downloadParallel", () => {
	it("pauses sibling workers until a shared HTTP 429 host cooldown expires", async () => {
		const clock = new VirtualClock()
		const dispatchTimes: Record<string, number[]> = {}
		let firstCountyHits = 0

		vi.stubGlobal("fetch", async (url: string) => {
			const geoid = url.match(/tl_2023_(\d{5})_edges\.zip$/)![1]!

			dispatchTimes[geoid] ??= []
			dispatchTimes[geoid]!.push(clock.now())

			if (geoid === "50001" && firstCountyHits++ === 0) {
				return new Response("rate limited", { status: 429, headers: { "retry-after": "5" } })
			}

			return new Response(`bytes-${geoid}`, { status: 200 })
		})

		await using scratch = await temporaryDirectory("interp-parallel-")

		const tasks = ["50001", "50003", "50005"].map((geoid) => ({
			geoid,
			zipURL: `https://www2.census.gov/geo/tiger/TIGER2023/EDGES/tl_2023_${geoid}_edges.zip`,
			zipPath: scratch.path(`tl_2023_${geoid}_edges.zip`),
		}))

		const result = await clock.runUntilSettled(
			downloadParallel(tasks, 2, scratch.path, 2023, {
				clock,
				log: () => undefined,
				extract: async (zipPath, destDir) => {
					const geoid = zipPath.toString().match(/tl_2023_(\d{5})_edges\.zip$/)![1]!

					await writeLocalTextFile("shp", `${destDir}/tl_2023_${geoid}_edges.shp`)
				},
			})
		)

		expect(result).toEqual({ downloaded: 3, skipped: 0, failed: [] })
		// Worker 1 hit 429 on 50001 at t=0 with Retry-After: 5s.
		// The shared host cooldown held both remaining county dispatches until t=5000.
		expect(dispatchTimes["50001"]).toEqual([0, 5000])
		expect(dispatchTimes["50003"]).toEqual([5000])
		expect(dispatchTimes["50005"]).toEqual([5000])
	})

	it("records failed GEOIDs after retry exhaustion while completing other counties", async () => {
		const clock = createFakeClock()

		vi.stubGlobal("fetch", async (url: string) => {
			if (url.includes("50001")) {
				return new Response("rate limited", { status: 429, headers: { "retry-after": "1" } })
			}

			return new Response("ok", { status: 200 })
		})

		await using scratch = await temporaryDirectory("interp-parallel-fail-")

		const tasks = ["50001", "50003"].map((geoid) => ({
			geoid,
			zipURL: `https://www2.census.gov/geo/tiger/TIGER2023/EDGES/tl_2023_${geoid}_edges.zip`,
			zipPath: scratch.path(`tl_2023_${geoid}_edges.zip`),
		}))

		const result = await downloadParallel(tasks, 1, scratch.path, 2023, {
			maxAttempts: 2,
			clock,
			log: () => undefined,
			extract: async (zipPath, destDir) => {
				const geoid = zipPath.toString().match(/tl_2023_(\d{5})_edges\.zip$/)![1]!

				await writeLocalTextFile("shp", `${destDir}/tl_2023_${geoid}_edges.shp`)
			},
		})

		expect(result).toEqual({ downloaded: 1, skipped: 0, failed: ["50001"] })
	})
})
