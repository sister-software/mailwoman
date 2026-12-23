// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The client half of the multiplexed range-worker protocol: which requests each opener posts,
 *   handle lifecycle, shared worker reuse, telemetry, and multi-file crash recovery.
 */

import { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import { afterEach, describe, expect, test, vi } from "vitest"

import {
	DEFAULT_CHUNK_CACHE_BYTES,
	DEFAULT_CHUNK_SIZE,
	isSQLiteReadFailure,
	openRangeDatabase,
	openWholeDatabase,
	RANGE_WORKER_RESTART_LIMIT,
	RANGE_WORKER_RESTART_WINDOW_MS,
	rangeWorkerMemory,
	RangeWorkerError,
	RangeWorkerUnavailableError,
	type RangeDatabase,
} from "#httpvfs/database"
import type { RangeWorkerCall } from "#httpvfs/worker-protocol"

class FakeWorker extends EventTarget {
	static posted: RangeWorkerCall[] = []
	static created: FakeWorker[] = []
	static terminated: FakeWorker[] = []

	readonly url: string
	readonly openFiles = new Set<string>()

	constructor(url: string) {
		super()
		this.url = url
		FakeWorker.created.push(this)
	}

	postMessage(call: RangeWorkerCall): void {
		FakeWorker.posted.push(call)

		if (call.type === "open") {
			this.openFiles.add(call.fileID)
		} else if (call.type === "close") {
			this.openFiles.delete(call.fileID)
		}

		const result =
			call.type === "open"
				? { sqliteVersion: "3.53.0" }
				: call.type === "query"
					? [{ n: 1, fileID: call.fileID }]
					: call.type === "close"
						? { closed: true }
						: { requests: 1, bytes: 4, cachedBytes: 4096, openFiles: this.openFiles.size }

		queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: { id: call.id, result } })))
	}

	terminate(): void {
		FakeWorker.terminated.push(this)
	}
}

/**
 * A worker whose queries of the `candidate` table fail the way sqlite-wasm reports a failed page read.
 */
class FailingReadWorker extends FakeWorker {
	override postMessage(call: RangeWorkerCall): void {
		if (call.type === "query" && call.sql.includes("candidate")) {
			queueMicrotask(() =>
				this.dispatchEvent(
					new MessageEvent("message", {
						data: { id: call.id, error: "SQLITE_IOERR_READ: sqlite3 result code 266: disk I/O error", resultCode: 266 },
					})
				)
			)

			return
		}

		super.postMessage(call)
	}
}

/**
 * A worker whose first open fails with the error {@linkcode FirstOpenFailsWorker.error}
 * names, as the range worker reports a bad first range read.
 */
class FirstOpenFailsWorker extends FakeWorker {
	static error = ""

	override postMessage(call: RangeWorkerCall): void {
		const opens = FakeWorker.posted.filter((posted) => posted.type === "open").length

		if (call.type === "open" && opens === 0) {
			FakeWorker.posted.push(call)

			queueMicrotask(() =>
				this.dispatchEvent(
					new MessageEvent("message", {
						data: { id: call.id, error: FirstOpenFailsWorker.error, resultCode: null },
					})
				)
			)

			return
		}

		super.postMessage(call)
	}
}

const openedInTest: RangeDatabase[] = []

async function trackRange(
	databaseURL: string,
	runtimeBaseURL: string,
	options?: Parameters<typeof openRangeDatabase>[2]
): Promise<RangeDatabase> {
	const db = await openRangeDatabase(databaseURL, runtimeBaseURL, options)

	openedInTest.push(db)

	return db
}

async function trackWhole(databaseURL: string, runtimeBaseURL: string): Promise<RangeDatabase> {
	const db = await openWholeDatabase(databaseURL, runtimeBaseURL)

	openedInTest.push(db)

	return db
}

afterEach(() => {
	for (const db of openedInTest.splice(0)) {
		db.close?.()
	}

	FakeWorker.posted = []
	FakeWorker.created = []
	FakeWorker.terminated = []
	vi.unstubAllGlobals()
})

describe("a failed statement", () => {
	test("rejects with the worker's SQLite result code, and a failed page read reads as one", async () => {
		vi.stubGlobal("Worker", FailingReadWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const database = await trackRange("/candidate.db", "/sqlite/")
		const failure = await database.query("SELECT name FROM candidate").catch((error: unknown) => error)

		expect(failure).toBeInstanceOf(RangeWorkerError)
		expect((failure as RangeWorkerError).resultCode).toBe(266)
		expect(isSQLiteReadFailure(failure)).toBe(true)
		expect(isSQLiteReadFailure(new RangeWorkerError("SQLITE_ERROR: no such table", 1))).toBe(false)
		expect(isSQLiteReadFailure(new Error("SQLITE_IOERR_READ"))).toBe(false)
	})
})

describe("the open request", () => {
	test("openRangeDatabase posts the range strategy with a fileID and chunk size", async () => {
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		await trackRange("/data.db", "/sqlite/")

		expect(FakeWorker.posted[0]).toMatchObject({
			type: "open",
			fileID: expect.stringMatching(/^f\d+$/u),
			strategy: "range",
			helperWorkerURL: "https://example.test/sqlite/fetch-helper.js",
			chunkSize: DEFAULT_CHUNK_SIZE,
			chunkCacheBytes: DEFAULT_CHUNK_CACHE_BYTES,
		})
	})

	test("openWholeDatabase posts the whole strategy with the absolute database url", async () => {
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		await trackWhole("/search-index.db.gz", "/mailwoman/sqlite/")

		expect(FakeWorker.posted[0]).toMatchObject({
			type: "open",
			fileID: expect.stringMatching(/^f\d+$/u),
			strategy: "whole",
			databaseURL: "https://example.test/search-index.db.gz",
			runtimeModuleURL: "https://example.test/mailwoman/sqlite/index.mjs",
		})

		const openCall = FakeWorker.posted[0] as Extract<RangeWorkerCall, { type: "open" }>

		// The open reads the schema so a corrupt file fails here rather than at the first query.
		expect(FakeWorker.posted[1]).toMatchObject({
			type: "query",
			fileID: openCall.fileID,
			sql: "SELECT count(*) FROM sqlite_master",
		})
	})
})

describe("multiplexing across open handles", () => {
	test("opens candidate.db, wof-polygons.db, and street extracts through one shared worker", async () => {
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const candidate = await trackRange("/candidate.db", "/sqlite/")
		const polygons = await trackRange("/wof-polygons.db", "/sqlite")
		const situs = await trackRange("/streets/ca-situs.db", "/sqlite/")
		const interp = await trackRange("/streets/ca-interp.db", "/sqlite/")

		expect(FakeWorker.created).toHaveLength(1)

		const openCalls = FakeWorker.posted.filter(
			(call): call is Extract<RangeWorkerCall, { type: "open" }> => call.type === "open"
		)

		expect(openCalls).toHaveLength(4)
		expect(new Set(openCalls.map((call) => call.fileID)).size).toBe(4)

		const memory = await rangeWorkerMemory()

		expect(memory.workers).toBe(1)
		expect(memory.handles).toBe(4)
		expect(memory.cachedBytes).toBe(4096)

		// A single handle close posts close(fileID) and leaves the shared worker alive for remaining handles.
		situs.close?.()
		expect(FakeWorker.terminated).toHaveLength(0)

		const closeCalls = FakeWorker.posted.filter(
			(call): call is Extract<RangeWorkerCall, { type: "close" }> => call.type === "close"
		)

		expect(closeCalls).toHaveLength(1)
		expect(closeCalls[0]!.fileID).toBe(openCalls[2]!.fileID)
		await expect(situs.query("SELECT 1")).rejects.toThrow("closed")
		await expect(candidate.query("SELECT 1")).resolves.toEqual([{ n: 1, fileID: openCalls[0]!.fileID }])

		const afterOneClose = await rangeWorkerMemory()

		expect(afterOneClose.workers).toBe(1)
		expect(afterOneClose.handles).toBe(3)

		// The final handle close terminates the shared worker and clears its live-client entry.
		polygons.close?.()
		interp.close?.()
		expect(FakeWorker.terminated).toHaveLength(0)

		candidate.close?.()
		expect(FakeWorker.terminated).toHaveLength(1)

		const afterAllClosed = await rangeWorkerMemory()

		expect(afterAllClosed.workers).toBe(0)
		expect(afterAllClosed.handles).toBe(0)
		expect(afterAllClosed.cachedBytes).toBe(0)
	})
})

describe("the cache-busting retry", () => {
	const URL_OF = "https://example.test/gazetteer/2026-08-25b/candidate.db"

	// Cloudflare answers the first range request for an object too large to
	// cache with the whole file, and a repeat of the same URL with the range,
	// so a fresh query string would draw the whole file again.
	test.each([
		"Range 0-65535 of https://example.test/gazetteer/2026-08-25b/candidate.db returned HTTP 200",
		"Range 0-65535 of https://example.test/gazetteer/2026-08-25b/candidate.db returned HTTP 502",
	])("reopens at the same URL after %s", async (error) => {
		FirstOpenFailsWorker.error = error
		vi.stubGlobal("Worker", FirstOpenFailsWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		await trackRange(URL_OF, "/sqlite/")

		const opens = FakeWorker.posted.filter((call) => call.type === "open")

		expect(opens.map((call) => call.databaseURL)).toEqual([URL_OF, URL_OF])
	})

	test.each([
		"Range 0-65535 of https://example.test/gazetteer/2026-08-25b/candidate.db returned 40 bytes, expected 65536",
		"SQLITE_CORRUPT: database disk image is malformed",
	])("reopens with a cb query after %s", async (error) => {
		FirstOpenFailsWorker.error = error
		vi.stubGlobal("Worker", FirstOpenFailsWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		await trackRange(URL_OF, "/sqlite/")

		const opens = FakeWorker.posted.filter((call) => call.type === "open")

		expect(opens).toHaveLength(2)
		expect(opens[1]).toMatchObject({ databaseURL: expect.stringMatching(/candidate\.db\?cb=\d+$/u) })
	})

	test("does not reopen after a 404 and terminates the worker when no other handles exist", async () => {
		FirstOpenFailsWorker.error = `Range 0-65535 of ${URL_OF} returned HTTP 404`
		vi.stubGlobal("Worker", FirstOpenFailsWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		await expect(openRangeDatabase(URL_OF, "/sqlite/")).rejects.toThrow("returned HTTP 404")
		expect(FakeWorker.posted.filter((call) => call.type === "open")).toHaveLength(1)
		expect(FakeWorker.terminated).toHaveLength(1)
		expect(await rangeWorkerMemory()).toMatchObject({ workers: 0, handles: 0 })
	})
})

describe("rangeWorkerMemory", () => {
	test("reports one worker and live handle count, dropping the worker once every handle closes", async () => {
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const before = await rangeWorkerMemory()
		const kept = await trackRange("/a.db", "/sqlite/")
		const closed = await trackRange("/b.db", "/sqlite/")

		closed.close?.()

		const after = await rangeWorkerMemory()

		expect(after.workers - before.workers).toBe(1)
		expect(after.handles - before.handles).toBe(1)
		expect(after.cachedBytes - before.cachedBytes).toBe(4096)

		kept.close?.()

		const final = await rangeWorkerMemory()

		expect(final.workers).toBe(before.workers)
		expect(final.handles).toBe(before.handles)
	})
})

/**
 * A worker that leaves a query of the `slow` table unanswered, as one does while the statement still runs.
 */
class SlowQueryWorker extends FakeWorker {
	override postMessage(call: RangeWorkerCall): void {
		if (
			call.type === "query" &&
			call.sql.includes("slow") &&
			FakeWorker.created.at(-1) === this &&
			SlowQueryWorker.stalled
		) {
			FakeWorker.posted.push(call)

			return
		}

		super.postMessage(call)
	}

	static stalled = true
}

function failWorker(message = "worker crashed"): void {
	FakeWorker.created.at(-1)!.dispatchEvent(Object.assign(new Event("error"), { message }))
}

describe("a failed worker", () => {
	afterEach(() => {
		SlowQueryWorker.stalled = true
		vi.useRealTimers()
	})

	test("is replaced, every active open is replayed, and closed handles are skipped", async () => {
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const candidate = await trackRange("/candidate.db", "/sqlite/")
		const polygons = await trackRange("/wof-polygons.db", "/sqlite/")
		const dropped = await trackRange("/dropped.db", "/sqlite/")

		dropped.close?.()

		const before = (await rangeWorkerMemory()).restarts
		const first = FakeWorker.created.at(-1)!

		const activeOpens = FakeWorker.posted
			.filter((call): call is Extract<RangeWorkerCall, { type: "open" }> => call.type === "open")
			.slice(0, 2)

		FakeWorker.posted = []
		failWorker()

		const [candidateRows, polygonRows] = await Promise.all([candidate.query("SELECT 1"), polygons.query("SELECT 2")])

		expect(candidateRows).toEqual([{ n: 1, fileID: activeOpens[0]!.fileID }])
		expect(polygonRows).toEqual([{ n: 1, fileID: activeOpens[1]!.fileID }])
		expect(FakeWorker.created.at(-1)).not.toBe(first)
		expect(FakeWorker.posted.map((call) => call.type)).toEqual(["open", "open", "query", "query"])
		expect(FakeWorker.posted[0]).toMatchObject({ ...activeOpens[0], id: expect.any(Number) })
		expect(FakeWorker.posted[1]).toMatchObject({ ...activeOpens[1], id: expect.any(Number) })
		expect((await rangeWorkerMemory()).restarts - before).toBe(1)
	})

	test("posts interrupted queries across active handles again on the new worker, once", async () => {
		vi.stubGlobal("Worker", SlowQueryWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const firstDB = await trackRange("/first.db", "/sqlite/")
		const secondDB = await trackRange("/second.db", "/sqlite/")

		const firstAnswered = firstDB.query("SELECT n FROM slow")
		const secondAnswered = secondDB.query("SELECT n FROM slow")

		SlowQueryWorker.stalled = false
		failWorker()

		await expect(firstAnswered).resolves.toMatchObject([{ n: 1 }])
		await expect(secondAnswered).resolves.toMatchObject([{ n: 1 }])

		// A query that two workers failed on rejects with the second worker's failure.
		SlowQueryWorker.stalled = true

		const twice = firstDB.query("SELECT n FROM slow")

		failWorker("first crash")
		await Promise.resolve()
		await Promise.resolve()
		failWorker("second crash")

		await expect(twice).rejects.toThrow("second crash")
	})

	test("stops replacing the worker at the fourth failure inside the window, and a fresh open starts a new worker", async () => {
		vi.useFakeTimers({ toFake: ["Date"] })
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const database = await trackRange("/data.db", "/sqlite/")

		for (let failure = 0; failure < RANGE_WORKER_RESTART_LIMIT; failure++) {
			failWorker()
			await expect(database.query("SELECT 1")).resolves.toMatchObject([{ n: 1 }])
		}

		const workers = FakeWorker.created.length

		failWorker("out of memory")

		await expect(database.query("SELECT 1")).rejects.toBeInstanceOf(RangeWorkerUnavailableError)
		await expect(database.bytesRead()).rejects.toThrow("out of memory")
		expect(FakeWorker.created).toHaveLength(workers)

		// A fresh open after permanent failure creates a new worker instead of reusing the failed client.
		const replacement = await trackRange("/data.db", "/sqlite/")

		expect(FakeWorker.created).toHaveLength(workers + 1)
		await expect(replacement.query("SELECT 1")).resolves.toMatchObject([{ n: 1 }])
	})

	test("is replaced again once the earlier failures are older than the window", async () => {
		vi.useFakeTimers({ toFake: ["Date"] })
		vi.stubGlobal("Worker", FakeWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const database = await trackRange("/data.db", "/sqlite/")

		for (let failure = 0; failure < RANGE_WORKER_RESTART_LIMIT; failure++) {
			failWorker()
			await expect(database.query("SELECT 1")).resolves.toMatchObject([{ n: 1 }])
		}

		vi.setSystemTime(Date.now() + RANGE_WORKER_RESTART_WINDOW_MS)
		failWorker()

		await expect(database.query("SELECT 1")).resolves.toMatchObject([{ n: 1 }])
	})

	test("that never opened rejects its open with the worker's error, and starts no replacement", async () => {
		class NeverOpensWorker extends FakeWorker {
			override postMessage(call: RangeWorkerCall): void {
				FakeWorker.posted.push(call)

				queueMicrotask(() =>
					this.dispatchEvent(Object.assign(new Event("error"), { message: "script failed to load" }))
				)
			}
		}

		vi.stubGlobal("Worker", NeverOpensWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		await expect(openRangeDatabase("/data.db", "/sqlite/")).rejects.toThrow("script failed to load")
		expect(FakeWorker.created).toHaveLength(1)
	})
})

describe("work-budget range-fetch metering on RangeDatabase", () => {
	test("forwards remainingRangeFetches to the worker and charges uncached range fetches onto budget", async () => {
		class MeteredReplyWorker extends FakeWorker {
			override postMessage(call: RangeWorkerCall): void {
				FakeWorker.posted.push(call)

				if (call.type === "open") {
					this.openFiles.add(call.fileID)

					queueMicrotask(() =>
						this.dispatchEvent(
							new MessageEvent("message", { data: { id: call.id, result: { sqliteVersion: "3.53.0" } } })
						)
					)

					return
				}

				if (call.type === "query") {
					if (call.sql.includes("sqlite_master")) {
						queueMicrotask(() =>
							this.dispatchEvent(
								new MessageEvent("message", { data: { id: call.id, result: [{ n: 1 }], rangeFetches: 0 } })
							)
						)

						return
					}

					const fetches = call.sql.includes("uncached_first") ? 2 : call.sql.includes("cached_only") ? 0 : 0
					const truncated = call.sql.includes("over_cap")

					queueMicrotask(() =>
						this.dispatchEvent(
							new MessageEvent("message", {
								data: {
									id: call.id,
									result: truncated ? [] : [{ ok: 1 }],
									rangeFetches: fetches,
									...(truncated ? { budgetTruncated: true } : {}),
								},
							})
						)
					)

					return
				}

				super.postMessage(call)
			}
		}

		vi.stubGlobal("Worker", MeteredReplyWorker)
		vi.stubGlobal("location", { href: "https://example.test/page" })

		const budget = new WorkBudgetTracker({
			maxQueries: 16,
			maxRowsScanned: 1000,
			maxRangeFetches: 2,
			maxFallbackPasses: 4,
		})

		const database = await trackRange("/data.db", "/sqlite/", { budget })

		await expect(database.query("SELECT 1 AS ok /* uncached_first */")).resolves.toEqual([{ ok: 1 }])

		expect(budget.snapshot()).toEqual({
			queries: 0,
			rowsScanned: 0,
			rangeFetches: 2,
			fallbackPasses: 0,
			truncated: false,
			budgetTruncated: false,
			firstDeniedOperation: null,
		})

		// Cached read succeeds with 0 remaining uncached range fetches without marking truncated.
		await expect(database.query("SELECT 1 AS ok /* cached_only */")).resolves.toEqual([{ ok: 1 }])
		expect(budget.snapshot().budgetTruncated).toBe(false)

		// Next query forwards maxRangeFetches = 0 and marks truncated when the worker stops at the boundary.
		await expect(database.query("SELECT 1 AS ok /* over_cap */")).resolves.toEqual([])

		const queryCalls = FakeWorker.posted.filter(
			(call): call is Extract<RangeWorkerCall, { type: "query" }> => call.type === "query"
		)

		expect(queryCalls.at(-1)?.maxRangeFetches).toBe(0)
		expect(budget.snapshot().budgetTruncated).toBe(true)
		expect(budget.snapshot().firstDeniedOperation).toBe("range_fetch")
	})
})
