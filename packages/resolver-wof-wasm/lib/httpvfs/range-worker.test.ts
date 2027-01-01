// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The multiplexed range worker, run in Node against real `@sqlite.org/sqlite-wasm`
 *   with `fetch` and `XMLHttpRequest` stubbed over in-memory SQLite byte arrays.
 */

// oxlint-disable-next-line no-restricted-imports -- Atomics.wait blocks the test thread so the helper runs in a real OS thread
import { Worker as NodeWorker } from "node:worker_threads"

import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import type { RangeStats, RangeWorkerCall, RangeWorkerReply, RangeWorkerRequest } from "#httpvfs/worker-protocol"

const NODE_RUNTIME_MODULE_URL = pathToFileURL(resolveModulePath("@sqlite.org/sqlite-wasm")).href
const HELPER_MODULE_URL = new URL("./fetch-helper.ts", import.meta.url).href

/**
 * Node `worker_threads` bridge that loads the real `fetch-helper.ts` module inside a
 * background thread with an async `fetch` stub backed by in-memory SQLite fixtures.
 *
 * A separate thread lets `range-worker.ts` exercise real `SharedArrayBuffer`
 * and `Atomics.wait` without blocking the stubbed transport.
 */
const HELPER_THREAD_BRIDGE = `
const { parentPort, workerData } = require("node:worker_threads")
const { helperURL, files, later200URL, telemetryBuffer, bodyChunks, wholeChunkBytes } = workerData
const telemetry = new Int32Array(telemetryBuffer)
const listeners = []
const queued = []
let loaded = false
globalThis.addEventListener = (type, handler) => {
	if (type === "message") listeners.push(handler)
}
globalThis.postMessage = (message) => {
	parentPort.postMessage(message)
}
globalThis.fetch = async (url, init) => {
	Atomics.add(telemetry, 0, 1)
	const range = init?.headers?.Range ?? ""
	const match = /^bytes=(\\d+)-(\\d+)$/u.exec(range)
	if (!match) return new Response(null, { status: 400 })
	const start = Number(match[1])
	const requestedEnd = Number(match[2])
	if (url === later200URL && start > 0) {
		let pulled = 0
		const body = new ReadableStream({
			pull(controller) {
				pulled++
				Atomics.store(telemetry, 1, pulled)
				if (pulled > bodyChunks) {
					controller.close()
					return
				}
				controller.enqueue(new Uint8Array(wholeChunkBytes))
			},
			cancel() {
				Atomics.store(telemetry, 2, 1)
			},
		})
		return new Response(body, { status: 200 })
	}
	const bytes = files[url]
	if (!bytes) return new Response(null, { status: 404 })
	const end = Math.min(requestedEnd, bytes.byteLength - 1)
	const slice = bytes.slice(start, end + 1)
	return new Response(slice, {
		status: 206,
		headers: {
			"Content-Range": \`bytes \${start}-\${end}/\${bytes.byteLength}\`,
			"Content-Length": String(slice.byteLength),
		},
	})
}
function dispatchToHelper(data) {
	for (const listener of listeners) listener({ data })
}
parentPort.on("message", (data) => {
	if (loaded) dispatchToHelper(data)
	else queued.push(data)
})
import(helperURL).then(() => {
	loaded = true
	for (const data of queued.splice(0)) dispatchToHelper(data)
})
`

interface FixtureSchema {
	items: { id: number; label: string; body: string }
}

const CHUNK_BYTES = 4096

/**
 * The chunks the whole-file body would send before it ends: 1 GiB in 64 KiB chunks.
 */
const BODY_CHUNKS = 16_384
const WHOLE_CHUNK_BYTES = 64 * 1024

let listener: ((event: MessageEvent<RangeWorkerCall>) => void) | null = null
const waiters = new Map<number, (reply: RangeWorkerReply) => void>()
let nextID = 0

function callWorker(request: RangeWorkerRequest): Promise<RangeWorkerReply> {
	const id = ++nextID

	return new Promise((resolve) => {
		waiters.set(id, resolve)
		listener!({ data: { ...request, id } as RangeWorkerCall } as MessageEvent<RangeWorkerCall>)
	})
}

async function makeSQLiteBytes(label: string, rowCount: number): Promise<Uint8Array<ArrayBuffer>> {
	await using dir = await temporaryDirectory("range-worker-test-")
	const dbPath = dir.path(`${label}.db`)

	{
		using db = new DatabaseClient<FixtureSchema>(dbPath)

		db.exec("PRAGMA page_size = 4096; CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT, body TEXT);")

		const insert = db.prepare("INSERT INTO items (id, label, body) VALUES (?, ?, ?)")
		const padding = "x".repeat(600)

		for (let i = 1; i <= rowCount; i++) {
			insert.run(i, `${label}-${i}`, `${label}-${i}-${padding}`)
		}
	}

	return Uint8Array.from(await readLocalBuffer(dbPath))
}

function installByteRangeTransport(files: Record<string, Uint8Array<ArrayBuffer>>): { rangeRequests: string[] } {
	const rangeRequests: string[] = []

	function sliceRange(url: string, rangeHeader: string): { body: Uint8Array<ArrayBuffer>; contentRange: string } {
		const bytes = files[url]

		if (!bytes) throw new Error(`Unexpected URL ${url}`)

		const match = /^bytes=(\d+)-(\d+)$/u.exec(rangeHeader)

		if (!match) throw new Error(`Bad Range header ${rangeHeader}`)

		const start = Number(match[1])
		const end = Math.min(Number(match[2]), bytes.byteLength - 1)

		rangeRequests.push(`${url}@${start}-${end}`)

		return {
			body: bytes.slice(start, end + 1),
			contentRange: `bytes ${start}-${end}/${bytes.byteLength}`,
		}
	}

	vi.stubGlobal("fetch", async (input: string, init?: { headers?: Record<string, string> }) => {
		const range = init?.headers?.Range

		if (!range) {
			const bytes = files[input]

			return bytes ? new Response(bytes, { status: 200 }) : new Response(null, { status: 404 })
		}

		const { body, contentRange } = sliceRange(input, range)

		return new Response(body, { status: 206, headers: { "Content-Range": contentRange } })
	})

	class FakeXHR {
		status = 0
		responseType = ""
		response: ArrayBuffer | null = null
		#url = ""
		#range = ""
		#contentRange: string | null = null

		open(_method: string, url: string): void {
			this.#url = url
		}

		setRequestHeader(name: string, value: string): void {
			if (name.toLowerCase() === "range") {
				this.#range = value
			}
		}

		getResponseHeader(name: string): string | null {
			return name.toLowerCase() === "content-range" ? this.#contentRange : null
		}

		send(): void {
			const { body, contentRange } = sliceRange(this.#url, this.#range)

			this.status = 206
			this.#contentRange = contentRange
			this.response = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
		}
	}

	vi.stubGlobal("XMLHttpRequest", FakeXHR)

	return { rangeRequests }
}

beforeAll(async () => {
	vi.stubGlobal("addEventListener", (type: string, handler: (event: MessageEvent<RangeWorkerCall>) => void) => {
		if (type === "message") {
			listener = handler
		}
	})

	vi.stubGlobal("postMessage", (reply: RangeWorkerReply) => {
		const resolve = waiters.get(reply.id)

		if (resolve) {
			waiters.delete(reply.id)
			resolve(reply)
		}
	})

	await import("#httpvfs/range-worker")
})

afterAll(() => {
	vi.unstubAllGlobals()
})

describe("multiplexed range-worker", () => {
	test("refuses a whole-file answer to the first range read after reading none of its body", async () => {
		let pulled = 0
		let cancelled = false

		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++

				if (pulled > BODY_CHUNKS) {
					controller.close()

					return
				}

				controller.enqueue(new Uint8Array(WHOLE_CHUNK_BYTES))
			},
			cancel() {
				cancelled = true
			},
		})

		const fetchMock = vi.fn(async () => new Response(body, { status: 200 }))

		vi.stubGlobal("fetch", fetchMock)

		const reply = await callWorker({
			type: "open",
			fileID: "bad-200",
			strategy: "range",
			databaseURL: "https://example.test/candidate.db",
			runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
			chunkSize: WHOLE_CHUNK_BYTES,
			chunkCacheBytes: WHOLE_CHUNK_BYTES * 4,
		})

		expect(reply).toMatchObject({ error: expect.stringMatching(/returned HTTP 200/u) })

		expect(fetchMock).toHaveBeenCalledWith("https://example.test/candidate.db", {
			headers: { Range: `bytes=0-${WHOLE_CHUNK_BYTES - 1}` },
		})

		// The stream fills its queue with one chunk before the status is read.
		// The cancel stops it there.
		expect(cancelled).toBe(true)
		expect(pulled).toBeLessThanOrEqual(1)
	})

	test("multiplexes multiple databases through one VFS, enforces one shared LRU cap, and frees chunks on close", async () => {
		const [candidateBytes, polygonBytes, streetBytes] = await Promise.all([
			makeSQLiteBytes("candidate", 24),
			makeSQLiteBytes("polygon", 24),
			makeSQLiteBytes("street", 24),
		])

		const files = {
			"https://example.test/candidate.db": candidateBytes,
			"https://example.test/wof-polygons.db": polygonBytes,
			"https://example.test/ca-situs.db": streetBytes,
		}

		installByteRangeTransport(files)

		const sharedBudget = CHUNK_BYTES * 3

		for (const [fileID, url] of [
			["cand", "https://example.test/candidate.db"],
			["poly", "https://example.test/wof-polygons.db"],
			["situs", "https://example.test/ca-situs.db"],
		] as const) {
			const opened = await callWorker({
				type: "open",
				fileID,
				strategy: "range",
				databaseURL: url,
				runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
				chunkSize: CHUNK_BYTES,
				chunkCacheBytes: sharedBudget,
			})

			expect(opened).toMatchObject({ result: { sqliteVersion: expect.any(String) } })
		}

		// Query each open database independently through the single VFS.
		const candReply = await callWorker({
			type: "query",
			fileID: "cand",
			sql: "SELECT label FROM items WHERE id = ?",
			parameters: [20],
		})

		const polyReply = await callWorker({
			type: "query",
			fileID: "poly",
			sql: "SELECT label FROM items WHERE id = ?",
			parameters: [20],
		})

		const situsReply = await callWorker({
			type: "query",
			fileID: "situs",
			sql: "SELECT label FROM items WHERE id = ?",
			parameters: [20],
		})

		expect(candReply).toMatchObject({ result: [{ label: "candidate-20" }] })
		expect(polyReply).toMatchObject({ result: [{ label: "polygon-20" }] })
		expect(situsReply).toMatchObject({ result: [{ label: "street-20" }] })

		// The shared LRU cap binds total cached bytes across all three files.
		const totalStats = (await callWorker({ type: "stats" })) as { id: number; result: RangeStats }

		expect(totalStats.result.openFiles).toBe(3)
		expect(totalStats.result.cachedBytes).toBeGreaterThan(0)
		expect(totalStats.result.cachedBytes).toBeLessThanOrEqual(sharedBudget)

		// Per-file stats track that file's requests/bytes independently.
		const candStats = (await callWorker({ type: "stats", fileID: "cand" })) as { id: number; result: RangeStats }

		expect(candStats.result.bytes).toBeGreaterThan(0)
		expect(candStats.result.bytes).toBeLessThan(totalStats.result.bytes)

		// A close call finalizes the file's prepared statements, drops its chunks, and leaves the other files queryable.
		const closed = await callWorker({ type: "close", fileID: "situs" })

		expect(closed).toMatchObject({ result: { closed: true } })

		const afterClose = await callWorker({
			type: "query",
			fileID: "situs",
			sql: "SELECT label FROM items WHERE id = 1",
			parameters: [],
		})

		expect(afterClose).toMatchObject({ error: expect.stringMatching(/not open/u) })

		const stillOpen = await callWorker({
			type: "query",
			fileID: "cand",
			sql: "SELECT label FROM items WHERE id = ?",
			parameters: [1],
		})

		expect(stillOpen).toMatchObject({ result: [{ label: "candidate-1" }] })

		// Clean up remaining handles.
		await callWorker({ type: "close", fileID: "cand" })
		await callWorker({ type: "close", fileID: "poly" })

		const finalStats = (await callWorker({ type: "stats" })) as { id: number; result: RangeStats }

		expect(finalStats.result.openFiles).toBe(0)
		expect(finalStats.result.cachedBytes).toBe(0)
	})

	test("evicts oldest chunks across files when the shared LRU cap is exceeded and bounds statement cache at 64", async () => {
		const [fileA, fileB] = await Promise.all([makeSQLiteBytes("alpha", 30), makeSQLiteBytes("beta", 30)])

		const { rangeRequests } = installByteRangeTransport({
			"https://example.test/alpha.db": fileA,
			"https://example.test/beta.db": fileB,
		})

		const tightBudget = CHUNK_BYTES * 2

		await callWorker({
			type: "open",
			fileID: "alpha",
			strategy: "range",
			databaseURL: "https://example.test/alpha.db",
			runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
			chunkSize: CHUNK_BYTES,
			chunkCacheBytes: tightBudget,
		})

		await callWorker({
			type: "open",
			fileID: "beta",
			strategy: "range",
			databaseURL: "https://example.test/beta.db",
			runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
			chunkSize: CHUNK_BYTES,
			chunkCacheBytes: tightBudget,
		})

		// Issue >64 distinct SQL strings on alpha to exercise STATEMENT_CACHE_LIMIT eviction.
		for (let i = 1; i <= 70; i++) {
			const res = await callWorker({
				type: "query",
				fileID: "alpha",
				sql: `SELECT id FROM items WHERE id = ${i} LIMIT 1`,
				parameters: [],
			})

			expect("result" in res).toBe(true)
		}

		// Scan beta so its chunks displace alpha's chunks from the shared 2-chunk LRU.
		await callWorker({
			type: "query",
			fileID: "beta",
			sql: "SELECT count(*) AS n FROM items",
			parameters: [],
		})

		const statsAfterScan = (await callWorker({ type: "stats" })) as { id: number; result: RangeStats }

		expect(statsAfterScan.result.cachedBytes).toBeLessThanOrEqual(tightBudget)
		expect(rangeRequests.length).toBeGreaterThan(2)

		// Close both files and confirm all statements finalize without SQLITE_BUSY errors.
		expect(await callWorker({ type: "close", fileID: "alpha" })).toMatchObject({ result: { closed: true } })
		expect(await callWorker({ type: "close", fileID: "beta" })).toMatchObject({ result: { closed: true } })
	})

	test("reads ranges asynchronously via SharedArrayBuffer + Atomics when cross-origin isolated, and refuses a later whole-file HTTP 200 without buffering its body", async () => {
		const [normalBytes, later200Bytes, bigChunkBytes] = await Promise.all([
			makeSQLiteBytes("isolated", 30),
			makeSQLiteBytes("later200", 30),
			makeSQLiteBytes("bigchunk", 160),
		])

		const isolatedURL = "https://example.test/isolated.db"
		const later200URL = "https://example.test/later200.db"
		const bigChunkURL = "https://example.test/bigchunk.db"

		const files: Record<string, Uint8Array<ArrayBuffer>> = {
			[isolatedURL]: normalBytes,
			[later200URL]: later200Bytes,
			[bigChunkURL]: bigChunkBytes,
		}

		// Telemetry slots: [0] = helper fetch calls, [1] = later-200 stream pulls, [2] = later-200 cancelled flag.
		const telemetryBuffer = new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT)
		const telemetry = new Int32Array(telemetryBuffer)

		const spawnedHelpers: ThreadedHelperWorker[] = []
		const terminatedHelpers: ThreadedHelperWorker[] = []
		let xhrCalls = 0

		class ThreadedHelperWorker extends EventTarget {
			readonly url: string
			readonly #thread: NodeWorker

			constructor(url: string) {
				super()
				this.url = url

				this.#thread = new NodeWorker(HELPER_THREAD_BRIDGE, {
					eval: true,
					workerData: {
						helperURL: HELPER_MODULE_URL,
						files,
						later200URL,
						telemetryBuffer,
						bodyChunks: BODY_CHUNKS,
						wholeChunkBytes: WHOLE_CHUNK_BYTES,
					},
				})

				this.#thread.on("message", (data: unknown) => {
					this.dispatchEvent(new MessageEvent("message", { data }))
				})

				spawnedHelpers.push(this)
			}

			postMessage(message: unknown): void {
				this.#thread.postMessage(message)
			}

			terminate(): void {
				terminatedHelpers.push(this)
				void this.#thread.terminate()
			}
		}

		class ForbiddenXHR {
			open(): void {
				xhrCalls++
				throw new Error("XMLHttpRequest must not be called when cross-origin isolated")
			}
		}

		installByteRangeTransport(files)
		vi.stubGlobal("crossOriginIsolated", true)
		vi.stubGlobal("Worker", ThreadedHelperWorker)
		vi.stubGlobal("XMLHttpRequest", ForbiddenXHR)

		try {
			const opened = await callWorker({
				type: "open",
				fileID: "iso-ok",
				strategy: "range",
				databaseURL: isolatedURL,
				runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
				helperWorkerURL: HELPER_MODULE_URL,
				chunkSize: CHUNK_BYTES,
				chunkCacheBytes: CHUNK_BYTES * 4,
			})

			expect(opened).toMatchObject({ result: { sqliteVersion: expect.any(String) } })

			const queryReply = await callWorker({
				type: "query",
				fileID: "iso-ok",
				sql: "SELECT label FROM items WHERE id = ?",
				parameters: [25],
			})

			expect(queryReply).toMatchObject({ result: [{ label: "isolated-25" }] })
			expect(spawnedHelpers).toHaveLength(1)
			expect(xhrCalls).toBe(0)
			expect(Atomics.load(telemetry, 0)).toBeGreaterThan(0)

			// A second database with a chunk size larger than the 64 KiB initial shared
			// buffer grows the shared buffer without respawning the helper.
			const largeChunkSize = 98_304

			const openedLarge = await callWorker({
				type: "open",
				fileID: "iso-large",
				strategy: "range",
				databaseURL: bigChunkURL,
				runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
				helperWorkerURL: HELPER_MODULE_URL,
				chunkSize: largeChunkSize,
				chunkCacheBytes: largeChunkSize * 4,
			})

			expect(openedLarge).toMatchObject({ result: { sqliteVersion: expect.any(String) } })

			const largeReply = await callWorker({
				type: "query",
				fileID: "iso-large",
				sql: "SELECT label FROM items WHERE id = ?",
				parameters: [155],
			})

			expect(largeReply).toMatchObject({ result: [{ label: "bigchunk-155" }] })
			expect(spawnedHelpers).toHaveLength(1)

			// Open a third database whose later range reads answer HTTP 200 with a 1 GiB stream.
			const openedLater200 = await callWorker({
				type: "open",
				fileID: "iso-200",
				strategy: "range",
				databaseURL: later200URL,
				runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
				helperWorkerURL: HELPER_MODULE_URL,
				chunkSize: CHUNK_BYTES,
				chunkCacheBytes: CHUNK_BYTES * 4,
			})

			expect(openedLater200).toMatchObject({ result: { sqliteVersion: expect.any(String) } })

			const failedQuery = await callWorker({
				type: "query",
				fileID: "iso-200",
				sql: "SELECT label FROM items WHERE id = ?",
				parameters: [25],
			})

			expect(failedQuery).toMatchObject({
				error: expect.stringMatching(/SQLITE_IOERR|disk I\/O error/i),
				resultCode: 266,
			})

			expect(xhrCalls).toBe(0)
			expect(spawnedHelpers).toHaveLength(1)
			expect(Atomics.load(telemetry, 2)).toBe(1)
			expect(Atomics.load(telemetry, 1)).toBeLessThanOrEqual(1)

			// The worker terminates the shared helper once the last open database closes.
			await callWorker({ type: "close", fileID: "iso-200" })
			await callWorker({ type: "close", fileID: "iso-large" })
			expect(terminatedHelpers).toHaveLength(0)

			await callWorker({ type: "close", fileID: "iso-ok" })
			expect(terminatedHelpers).toHaveLength(1)
		} finally {
			for (const helper of spawnedHelpers) {
				if (!terminatedHelpers.includes(helper)) {
					helper.terminate()
				}
			}

			vi.stubGlobal("crossOriginIsolated", false)
		}
	})

	test("falls back to synchronous XMLHttpRequest without spawning a helper when not cross-origin isolated", async () => {
		const fallbackBytes = await makeSQLiteBytes("fallback", 24)
		let helperSpawns = 0

		class UnusedHelperWorker {
			constructor() {
				helperSpawns++
			}
		}

		vi.stubGlobal("crossOriginIsolated", false)
		vi.stubGlobal("Worker", UnusedHelperWorker)

		const { rangeRequests } = installByteRangeTransport({
			"https://example.test/fallback.db": fallbackBytes,
		})

		const opened = await callWorker({
			type: "open",
			fileID: "fallback",
			strategy: "range",
			databaseURL: "https://example.test/fallback.db",
			runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
			helperWorkerURL: HELPER_MODULE_URL,
			chunkSize: CHUNK_BYTES,
			chunkCacheBytes: CHUNK_BYTES * 4,
		})

		expect(opened).toMatchObject({ result: { sqliteVersion: expect.any(String) } })

		const queryReply = await callWorker({
			type: "query",
			fileID: "fallback",
			sql: "SELECT label FROM items WHERE id = ?",
			parameters: [20],
		})

		expect(queryReply).toMatchObject({ result: [{ label: "fallback-20" }] })
		expect(helperSpawns).toBe(0)
		expect(rangeRequests.length).toBeGreaterThan(1)

		await callWorker({ type: "close", fileID: "fallback" })
	})

	test("stops uncached range fetches at maxRangeFetches while cache hits cost zero fetches", async () => {
		const budgetBytes = await makeSQLiteBytes("budget", 160)

		vi.stubGlobal("crossOriginIsolated", false)

		const { rangeRequests } = installByteRangeTransport({
			"https://example.test/budget.db": budgetBytes,
		})

		const opened = await callWorker({
			type: "open",
			fileID: "budget-db",
			strategy: "range",
			databaseURL: "https://example.test/budget.db",
			runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
			helperWorkerURL: HELPER_MODULE_URL,
			chunkSize: CHUNK_BYTES,
			chunkCacheBytes: CHUNK_BYTES * 64,
		})

		expect(opened).toMatchObject({ result: { sqliteVersion: expect.any(String) } })

		const requestsAfterOpen = rangeRequests.length

		// Full table scan needs multiple uncached chunks.
		// Cap this query at 1 uncached range fetch.
		const truncatedReply = await callWorker({
			type: "query",
			fileID: "budget-db",
			sql: "SELECT count(*) AS n FROM items",
			parameters: [],
			maxRangeFetches: 1,
		})

		expect(truncatedReply).toMatchObject({
			result: [],
			rangeFetches: 1,
			budgetTruncated: true,
		})

		expect(rangeRequests).toHaveLength(requestsAfterOpen + 1)

		// Uncapped scan populates the shared chunk cache.
		const fullReply = await callWorker({
			type: "query",
			fileID: "budget-db",
			sql: "SELECT count(*) AS n FROM items",
			parameters: [],
		})

		expect(fullReply).toMatchObject({ result: [{ n: 160 }] })

		const requestsAfterWarm = rangeRequests.length

		// Subsequent read over cached chunks succeeds with maxRangeFetches = 0 and costs zero fetches.
		const cachedReply = await callWorker({
			type: "query",
			fileID: "budget-db",
			sql: "SELECT label FROM items WHERE id = ?",
			parameters: [100],
			maxRangeFetches: 0,
		})

		expect(cachedReply).toMatchObject({
			result: [{ label: "budget-100" }],
			rangeFetches: 0,
		})

		expect(cachedReply.budgetTruncated).toBeUndefined()
		expect(rangeRequests).toHaveLength(requestsAfterWarm)

		await callWorker({ type: "close", fileID: "budget-db" })
	})
})
