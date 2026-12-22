// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { R2Bucket } from "@cloudflare/workers-types"
import { WORK_BUDGET_WORKER_DEFAULT, WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import { env } from "cloudflare:workers"
import { beforeAll, describe, expect, test } from "vitest"

import { openR2Database, R2DatabaseCache, R2ObjectAbsentError } from "#r2-database"

const KEY = "fixture/candidate.db"

const fixture = Uint8Array.from(atob(env.CANDIDATE_FIXTURE_BASE64), (character) => character.charCodeAt(0))

beforeAll(async () => {
	await env.PUBLIC_BUCKET.put(KEY, fixture)
})

describe("openR2Database", () => {
	test("answers a query by reading the object through R2 range reads", async () => {
		const database = await openR2Database(env.PUBLIC_BUCKET, KEY, { chunkSize: 4096 })

		const rows = await database.query<{ name: string; spr_id: number }>(
			"SELECT name, spr_id FROM candidate WHERE name_key = ? ORDER BY spr_id",
			["springfield"]
		)

		expect(rows.map((row) => row.spr_id)).toEqual([85_940_195, 85_950_393, 85_971_363])

		const { bytes, requests } = database.stats()

		expect(requests).toBeGreaterThan(1)
		expect(bytes).toBeLessThanOrEqual(fixture.byteLength)
		await expect(database.bytesRead()).resolves.toBe(bytes)
	})

	test("evicts the least recently used chunk once the cache is full", async () => {
		const database = await openR2Database(env.PUBLIC_BUCKET, KEY, { chunkSize: 4096, maxChunks: 2 })

		await database.query("SELECT count(*) AS rows FROM padding")

		expect(database.stats().cachedChunks).toBe(2)
	})

	test("reuses prepared statements across calls and clears bindings between queries", async () => {
		const database = await openR2Database(env.PUBLIC_BUCKET, KEY, { chunkSize: 4096 })
		const sql = "SELECT spr_id FROM candidate WHERE name_key = ? ORDER BY spr_id"

		const first = await database.query<{ spr_id: number }>(sql, ["springfield"])
		const second = await database.query<{ spr_id: number }>(sql, ["springdale"])
		const third = await database.query<{ spr_id: number }>(sql, ["absent"])

		expect(first.map((row) => row.spr_id)).toEqual([85_940_195, 85_950_393, 85_971_363])
		expect(second.map((row) => row.spr_id)).toEqual([85_921_001])
		expect(third).toEqual([])

		const stats = database.stats()

		expect(stats.cachedStatements).toBe(1)
		expect(stats.statementMisses).toBe(1)
		expect(stats.statementHits).toBe(2)
	})

	test("evicts and finalizes the least recently used statement when maxStatements is exceeded", async () => {
		const database = await openR2Database(env.PUBLIC_BUCKET, KEY, { chunkSize: 4096, maxStatements: 2 })
		const sqlA = "SELECT id FROM padding WHERE id = ?"
		const sqlB = "SELECT code FROM country_codes WHERE id = ?"
		const sqlC = "SELECT placetype FROM placetype_codes WHERE id = ?"

		await database.query(sqlA, [1])
		await database.query(sqlB, [1])
		// Touch sqlA so sqlB becomes the least recently used entry.
		await database.query(sqlA, [2])
		await database.query(sqlC, [1])

		expect(database.stats().cachedStatements).toBe(2)
		expect(database.stats().statementMisses).toBe(3)
		expect(database.stats().statementHits).toBe(1)

		// sqlA is still cached (hit), while sqlB was evicted (miss).
		await database.query(sqlA, [3])
		expect(database.stats().statementHits).toBe(2)
		expect(database.stats().statementMisses).toBe(3)

		await database.query(sqlB, [1])
		expect(database.stats().statementMisses).toBe(4)
		expect(database.stats().cachedStatements).toBe(2)
	})

	test("resets and clears a cached statement after a parameter or execution error", async () => {
		const database = await openR2Database(env.PUBLIC_BUCKET, KEY, { chunkSize: 4096 })
		const sql = `SELECT json_extract('{"a":10,"b":42}', ?) AS val`

		expect(await database.query<{ val: number }>(sql, ["$.a"])).toEqual([{ val: 10 }])

		// A malformed JSON path throws during `sqlite3.step`.
		// The cached statement must reset and stay reusable.
		await expect(database.query(sql, ["invalid-path"])).rejects.toThrow(/JSON path/i)

		expect(await database.query<{ val: number }>(sql, ["$.b"])).toEqual([{ val: 42 }])
		expect(database.stats().statementHits).toBe(2)
	})

	test("answers concurrent queries one after another with each query's own rows", async () => {
		const database = await openR2Database(env.PUBLIC_BUCKET, KEY, { chunkSize: 4096 })

		const [codes, padding] = await Promise.all([
			database.query<{ code: string }>("SELECT code FROM country_codes"),
			database.query<{ id: number }>("SELECT id FROM padding WHERE id = ?", [1999]),
		])

		expect(codes).toEqual([{ code: "US" }])
		expect(padding).toEqual([{ id: 1999 }])
	})

	test("refuses a key the bucket does not hold with R2ObjectAbsentError", async () => {
		await expect(openR2Database(env.PUBLIC_BUCKET, "absent/candidate.db")).rejects.toBeInstanceOf(R2ObjectAbsentError)
	})

	test("shares pure-data R2DatabaseCache chunks across requests without reusing a closed request's bucket", async () => {
		const cache = new R2DatabaseCache(KEY, { chunkSize: 4096 })

		const wrapBucket = (isOpen: () => boolean): R2Bucket =>
			new Proxy(env.PUBLIC_BUCKET, {
				get(target, prop, receiver) {
					if (prop === "head") {
						return (key: string) => {
							if (!isOpen()) throw new Error("Cannot perform I/O on behalf of a different request.")

							return target.head(key)
						}
					}

					if (prop === "get") {
						return (key: string, opts?: Parameters<R2Bucket["get"]>[1]) => {
							if (!isOpen()) throw new Error("Cannot perform I/O on behalf of a different request.")

							return target.get(key, opts)
						}
					}

					const value = Reflect.get(target, prop, receiver)

					return typeof value === "function" ? value.bind(target) : value
				},
			})

		let req1Open = true
		const bucket1 = wrapBucket(() => req1Open)
		const db1 = await openR2Database(bucket1, KEY, { chunkSize: 4096, cache })

		await expect(db1.query<{ code: string }>("SELECT code FROM country_codes")).resolves.toEqual([{ code: "US" }])
		req1Open = false

		const requestsAfterReq1 = cache.stats().requests

		let req2Open = true
		const bucket2 = wrapBucket(() => req2Open)
		const db2 = await openR2Database(bucket2, KEY, { chunkSize: 4096, cache })

		// Cached chunks answer with zero additional R2 requests, and uncached padding reads use bucket2.
		await expect(db2.query<{ code: string }>("SELECT code FROM country_codes")).resolves.toEqual([{ code: "US" }])
		expect(cache.stats().requests).toBe(requestsAfterReq1)

		await expect(db2.query<{ id: number }>("SELECT id FROM padding WHERE id = ?", [1999])).resolves.toEqual([
			{ id: 1999 },
		])

		expect(cache.stats().requests).toBeGreaterThan(requestsAfterReq1)
		req2Open = false
	})

	test("runs up to maxConcurrency queries in parallel and coalesces duplicate in-flight chunk reads within one request", async () => {
		const cache = new R2DatabaseCache(KEY, { chunkSize: 4096, maxIdleConnections: 4 })
		let activeGets = 0
		let peakGets = 0
		const requestedOffsets: number[] = []

		const delayedBucket: R2Bucket = new Proxy(env.PUBLIC_BUCKET, {
			get(target, prop, receiver) {
				if (prop === "get") {
					return async (key: string, opts?: Parameters<R2Bucket["get"]>[1]) => {
						const range = opts && "range" in opts ? opts.range : undefined
						const offset = range && typeof range === "object" && "offset" in range ? Number(range.offset) : -1

						requestedOffsets.push(offset)

						activeGets++
						peakGets = Math.max(peakGets, activeGets)

						try {
							await new Promise<void>((resolve) => {
								setTimeout(resolve, 25)
							})

							return await target.get(key, opts)
						} finally {
							activeGets--
						}
					}
				}

				const value = Reflect.get(target, prop, receiver)

				return typeof value === "function" ? value.bind(target) : value
			},
		})

		const database = await openR2Database(delayedBucket, KEY, {
			chunkSize: 4096,
			cache,
			maxConcurrency: 4,
			maxIdleConnections: 4,
		})

		const ids = [1, 500, 1200, 1999]

		const results = await Promise.all(
			ids.map((id) => database.query<{ id: number }>("SELECT id FROM padding WHERE id = ?", [id]))
		)

		expect(results.map((rows) => rows[0]?.id)).toEqual(ids)
		expect(peakGets).toBeGreaterThan(1)
		// Each cold chunk offset should be fetched at most once across the 4 parallel queries.
		expect(new Set(requestedOffsets).size).toBe(requestedOffsets.length)
	})

	test("charges uncached R2 range reads against WorkBudgetTracker, stops cleanly at cap, and bills cache hits zero", async () => {
		const cache = new R2DatabaseCache(KEY, { chunkSize: 4096 })

		// Tight range-fetch cap stops cold full-table scan without throwing.
		const tightBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 1,
			maxFallbackPasses: 4,
		})

		const cappedDB = await openR2Database(env.PUBLIC_BUCKET, KEY, {
			chunkSize: 4096,
			cache,
			budget: tightBudget,
		})

		const truncatedRows = await cappedDB.query<{ rows: number }>("SELECT count(*) AS rows FROM padding")

		expect(truncatedRows).toEqual([])
		expect(tightBudget.snapshot().rangeFetches).toBe(1)
		expect(tightBudget.snapshot().budgetTruncated).toBe(true)
		expect(cache.stats().requests).toBe(1)

		// Warm the chunk cache under WORK_BUDGET_WORKER_DEFAULT with zero truncation.
		const workerBudget = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		const warmDB = await openR2Database(env.PUBLIC_BUCKET, KEY, {
			chunkSize: 4096,
			cache,
			budget: workerBudget,
		})

		const warmRows = await warmDB.query<{ spr_id: number }>(
			"SELECT spr_id FROM candidate WHERE name_key = ? ORDER BY spr_id",
			["springfield"]
		)

		expect(warmRows.map((row) => row.spr_id)).toEqual([85_940_195, 85_950_393, 85_971_363])
		expect(workerBudget.snapshot().budgetTruncated).toBe(false)

		const requestsAfterWarm = cache.stats().requests

		// Cached query succeeds even with maxRangeFetches = 0 (cache hits cost 0 range fetches).
		const zeroRangeBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 0,
			maxFallbackPasses: 4,
		})

		const cachedDB = await openR2Database(env.PUBLIC_BUCKET, KEY, {
			chunkSize: 4096,
			cache,
			budget: zeroRangeBudget,
		})

		const cachedRows = await cachedDB.query<{ spr_id: number }>(
			"SELECT spr_id FROM candidate WHERE name_key = ? ORDER BY spr_id",
			["springfield"]
		)

		expect(cachedRows.map((row) => row.spr_id)).toEqual([85_940_195, 85_950_393, 85_971_363])
		expect(zeroRangeBudget.snapshot().rangeFetches).toBe(0)
		expect(zeroRangeBudget.snapshot().budgetTruncated).toBe(false)
		expect(cache.stats().requests).toBe(requestsAfterWarm)
	})
})
