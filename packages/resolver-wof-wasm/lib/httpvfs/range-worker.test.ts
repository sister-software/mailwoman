// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The multiplexed range worker, run in Node against real `@sqlite.org/sqlite-wasm`
 *   with `fetch` and `XMLHttpRequest` stubbed over in-memory SQLite byte arrays.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { pathToFileURL } from "@mailwoman/core/module/file-url"
import { resolveModulePath } from "@mailwoman/core/module/resolvers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import type { RangeStats, RangeWorkerCall, RangeWorkerReply, RangeWorkerRequest } from "#httpvfs/worker-protocol"

const NODE_RUNTIME_MODULE_URL = pathToFileURL(resolveModulePath("@sqlite.org/sqlite-wasm")).href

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
})
