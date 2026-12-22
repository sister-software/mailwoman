// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The shared worker script behind `openRangeDatabase` and `openWholeDatabase`.
 *
 * It registers one read-only SQLite VFS (`http-range`) that multiplexes every open remote
 * database by `fileID`, shares one global chunk LRU cache across all range-opened files,
 * keeps per-file prepared statement caches, and answers the messages in `worker-protocol.ts`.
 *
 * A host stages the compiled script beside the sqlite-wasm runtime and the page loads it by URL.
 * The script therefore has type-only imports: a runtime import would name a file the host never staged.
 *
 * SQLite calls `xRead` synchronously.
 * When this worker runs cross-origin isolated with `SharedArrayBuffer`, each range read
 * after the initial open probe posts to one shared `fetch-helper.js` worker
 * and waits on `Atomics.wait` while the helper runs an asynchronous `fetch` that
 * cancels any whole-file HTTP 200 before buffering its body.
 *
 * On a page that isn't cross-origin isolated, reads fall back to synchronous `XMLHttpRequest`.
 */

import type { Database, PreparedStatement, Sqlite3Static } from "@sqlite.org/sqlite-wasm"

import type {
	RangeFetchHelperMessage,
	RangeFetchHelperReply,
	RangeWorkerCall,
	RangeWorkerReply,
	RangeWorkerResults,
	SQLValue,
} from "./worker-protocol.ts"

const HTTP_PARTIAL_CONTENT = 206
const VFS_NAME = "http-range"
const MAX_PATHNAME_BYTES = 1024
const RANGE_FETCH_HELPER_FILE = "fetch-helper.js"

const SLOT_STATE = 0
const SLOT_BODY_BYTES = 2
const SLOT_CONTENT_RANGE_BYTES = 3
const HEADER_INT32_COUNT = 4

const CONTENT_RANGE_OFFSET = HEADER_INT32_COUNT * Int32Array.BYTES_PER_ELEMENT
const CONTENT_RANGE_CAPACITY = 256
const PAYLOAD_OFFSET = CONTENT_RANGE_OFFSET + CONTENT_RANGE_CAPACITY
const MIN_SHARED_PAYLOAD_BYTES = 65_536

const STATE_IDLE = 0
const STATE_PENDING = 1
const STATE_OK = 2
const STATE_ERROR = 3

/**
 * Bound on how long synchronous `xRead` waits for the async range-fetch helper worker before
 * assuming the helper stalled or crashed, terminating it, and returning `SQLITE_IOERR_READ`.
 */
const HELPER_FETCH_TIMEOUT_MS = 60_000

/**
 * Bound on how long `ensureFetchHelperReady` waits for the nested helper worker to load
 * and acknowledge its shared buffer before falling back to synchronous `XMLHttpRequest`.
 */
const HELPER_READY_TIMEOUT_MS = 15_000

/**
 * The number of prepared statements kept per open database between queries.
 *
 * The lookups issue a fixed set of statement texts, so this bound is reached only
 * by statements whose `IN (…)` list varies in length.
 */
const STATEMENT_CACHE_LIMIT = 64

/**
 * Default cap on total chunk bytes held in memory across every open range-read database (64 MiB).
 */
const DEFAULT_CHUNK_CACHE_BYTES = 64 * 1024 * 1024

const UINT32_RANGE = 2 ** 32

/**
 * One remote file registered in this worker, with its HTTP read counters.
 */
interface RemoteFile {
	fileID: string
	url: string
	chunkSize: number

	/**
	 * The file's length in bytes, read from the first response's `Content-Range` or whole-file body.
	 */
	size: number
	requests: number
	bytes: number
}

/**
 * One open SQLite database inside the worker, keyed by `fileID`.
 */
interface OpenDatabase {
	remote: RemoteFile
	database: Database
	statements: Map<string, PreparedStatement>
	virtualPath: string | null
}

let sqlite3Promise: Promise<Sqlite3Static> | null = null
let vfsInstalled = false

/**
 * Global chunk LRU across all range-opened files, keyed by `${fileID}:${chunkIndex}`,
 * least recently read first.
 *
 * A `Map` iterates in insertion order, so a hit moves its key to the end by deleting and re-inserting it.
 */
const sharedChunks = new Map<string, Uint8Array>()
let sharedCachedBytes = 0
let maxSharedCachedBytes = DEFAULT_CHUNK_CACHE_BYTES

/**
 * Virtual VFS path (`${fileID}.db`) to remote file metadata for `xOpen`.
 */
const registeredFiles = new Map<string, RemoteFile>()

/**
 * Open SQLite VFS `sqlite3_file*` pointers mapped to the remote file they read.
 */
const openVFSHandles = new Map<number, RemoteFile>()

/**
 * Active databases keyed by `fileID`.
 */
const openFiles = new Map<string, OpenDatabase>()

/**
 * `fileID`s whose `open` is awaiting network or WASM initialization.
 */
const openingFiles = new Set<string>()

/**
 * `fileID`s closed while their `open` was still awaiting I/O.
 */
const cancelledOpens = new Set<string>()

function virtualPathFor(fileID: string): string {
	return `${fileID}.db`
}

function chunkCacheKey(fileID: string, index: number): string {
	return `${fileID}:${index}`
}

function evictSharedChunks(keepKey?: string): void {
	for (const [oldestKey, oldest] of sharedChunks) {
		if (sharedCachedBytes <= maxSharedCachedBytes) break

		if (oldestKey === keepKey) continue

		sharedChunks.delete(oldestKey)
		sharedCachedBytes -= oldest.byteLength
	}
}

function cacheChunk(fileID: string, index: number, chunk: Uint8Array): void {
	const key = chunkCacheKey(fileID, index)
	const existing = sharedChunks.get(key)

	if (existing) {
		sharedCachedBytes -= existing.byteLength
		sharedChunks.delete(key)
	}

	sharedChunks.set(key, chunk)
	sharedCachedBytes += chunk.byteLength
	evictSharedChunks(key)
}

function purgeFileChunks(fileID: string): void {
	const prefix = `${fileID}:`

	for (const [key, chunk] of sharedChunks) {
		if (!key.startsWith(prefix)) continue

		sharedChunks.delete(key)
		sharedCachedBytes -= chunk.byteLength
	}
}

const decoder = new TextDecoder()

let fetchHelper: Worker | null = null
let fetchHelperURL: string | null = null
let fetchHelperUnsupported = false
let fetchHelperReadyPromise: Promise<boolean> | null = null
let sharedBuffer: SharedArrayBuffer | null = null
let sharedControl: Int32Array | null = null

function alignToFourBytes(bytes: number): number {
	return (bytes + 3) & ~3
}

function disposeFetchHelper(): void {
	if (fetchHelper) {
		fetchHelper.terminate()
		fetchHelper = null
	}

	fetchHelperReadyPromise = null
	sharedBuffer = null
	sharedControl = null
}

function canUseAsyncFetchHelper(): boolean {
	return (
		globalThis.crossOriginIsolated === true &&
		typeof SharedArrayBuffer === "function" &&
		typeof Worker === "function" &&
		!fetchHelperUnsupported &&
		fetchHelperURL != null
	)
}

function waitForHelperReady(worker: Worker): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			cleanup()
			reject(new Error(`Range fetch helper timed out after ${HELPER_READY_TIMEOUT_MS} ms`))
		}, HELPER_READY_TIMEOUT_MS)

		const onMessage = (event: MessageEvent<RangeFetchHelperReply>): void => {
			if (event.data?.type === "ready") {
				cleanup()
				resolve()
			}
		}

		const onError = (event: Event): void => {
			cleanup()
			const detail = "message" in event && typeof event.message === "string" ? event.message : "helper failed to load"

			reject(new Error(detail))
		}

		const cleanup = (): void => {
			clearTimeout(timer)
			worker.removeEventListener("message", onMessage)
			worker.removeEventListener("error", onError)
		}

		worker.addEventListener("message", onMessage)
		worker.addEventListener("error", onError)
	})
}

/**
 * Spawns and configures the nested async fetch helper before synchronous `xRead` runs.
 *
 * Browsers fetch a nested module worker's script on the parent worker's event loop
 * before starting the child thread.
 * This function awaits the helper's `ready` reply so the helper thread is running
 * and configured before `xRead` blocks on `Atomics.wait`.
 */
async function ensureFetchHelperReady(neededPayloadBytes: number): Promise<boolean> {
	if (!canUseAsyncFetchHelper() || !fetchHelperURL) return false

	if (fetchHelperReadyPromise) {
		const existingReady = await fetchHelperReadyPromise

		if (!existingReady) return false
	}

	const requiredCapacity = alignToFourBytes(Math.max(neededPayloadBytes, MIN_SHARED_PAYLOAD_BYTES))
	const currentCapacity = sharedBuffer ? sharedBuffer.byteLength - PAYLOAD_OFFSET : 0

	if (fetchHelper && sharedBuffer && sharedControl && currentCapacity >= requiredCapacity) {
		return true
	}

	const setup = (async (): Promise<boolean> => {
		let worker = fetchHelper

		if (!worker) {
			try {
				worker = new Worker(fetchHelperURL!, { type: "module" })
			} catch {
				fetchHelperUnsupported = true

				return false
			}

			worker.addEventListener("error", () => {
				if (fetchHelper === worker) {
					disposeFetchHelper()
				}
			})

			fetchHelper = worker
		}

		const buffer = new SharedArrayBuffer(PAYLOAD_OFFSET + requiredCapacity)
		const control = new Int32Array(buffer, 0, HEADER_INT32_COUNT)
		const ready = waitForHelperReady(worker)
		const configureMessage: RangeFetchHelperMessage = { type: "configure", buffer }

		worker.postMessage(configureMessage)

		try {
			await ready
		} catch (error) {
			console.error(error)

			disposeFetchHelper()
			fetchHelperUnsupported = true

			return false
		}

		// Confirm the helper wasn't disposed while startup was awaiting.
		if (fetchHelper !== worker) return false

		sharedBuffer = buffer
		sharedControl = control

		return true
	})()

	fetchHelperReadyPromise = setup

	try {
		return await setup
	} finally {
		if (fetchHelperReadyPromise === setup) {
			fetchHelperReadyPromise = null
		}
	}
}

function fetchRangeAsync(file: RemoteFile, start: number, end: number): Uint8Array | null {
	const neededPayloadBytes = Math.max(0, end - start + 1)

	if (!fetchHelper || !sharedBuffer || !sharedControl) {
		return null
	}

	if (sharedBuffer.byteLength - PAYLOAD_OFFSET < neededPayloadBytes) {
		return null
	}

	const control = sharedControl
	const buffer = sharedBuffer

	Atomics.store(control, SLOT_STATE, STATE_PENDING)

	const fetchMessage: RangeFetchHelperMessage = { type: "fetch", url: file.url, start, end }

	fetchHelper.postMessage(fetchMessage)

	const deadline = Date.now() + HELPER_FETCH_TIMEOUT_MS

	while (Atomics.load(control, SLOT_STATE) === STATE_PENDING) {
		const remaining = deadline - Date.now()

		if (remaining <= 0) {
			disposeFetchHelper()
			throw new Error(`Range ${start}-${end} of ${file.url} timed out after ${HELPER_FETCH_TIMEOUT_MS} ms`)
		}

		const outcome = Atomics.wait(control, SLOT_STATE, STATE_PENDING, remaining)

		if (outcome === "timed-out" && Atomics.load(control, SLOT_STATE) === STATE_PENDING) {
			disposeFetchHelper()
			throw new Error(`Range ${start}-${end} of ${file.url} timed out after ${HELPER_FETCH_TIMEOUT_MS} ms`)
		}
	}

	const state = Atomics.load(control, SLOT_STATE)
	const bodyBytes = Atomics.load(control, SLOT_BODY_BYTES)
	const contentRangeBytes = Atomics.load(control, SLOT_CONTENT_RANGE_BYTES)

	if (state === STATE_ERROR) {
		const errorMessage = decoder.decode(new Uint8Array(buffer, PAYLOAD_OFFSET, bodyBytes).slice())

		Atomics.store(control, SLOT_STATE, STATE_IDLE)
		throw new Error(errorMessage || `Range ${start}-${end} of ${file.url} failed`)
	}

	if (state !== STATE_OK) {
		disposeFetchHelper()
		throw new Error(`Range ${start}-${end} of ${file.url} entered unexpected helper state ${state}`)
	}

	const contentRange =
		contentRangeBytes > 0
			? decoder.decode(new Uint8Array(buffer, CONTENT_RANGE_OFFSET, contentRangeBytes).slice())
			: null

	const body = new Uint8Array(buffer, PAYLOAD_OFFSET, bodyBytes).slice()

	Atomics.store(control, SLOT_STATE, STATE_IDLE)

	return acceptRange(file, start, end, contentRange, body)
}

function fetchRangeXHR(file: RemoteFile, start: number, end: number): Uint8Array {
	const request = new XMLHttpRequest()

	request.open("GET", file.url, false)
	request.responseType = "arraybuffer"
	request.setRequestHeader("Range", `bytes=${start}-${end}`)
	request.send()

	// A synchronous request can't be aborted once sent, so a 200 carrying the
	// whole file is already buffered here.
	// A caching service worker refuses that answer before it reaches this worker.
	if (request.status !== HTTP_PARTIAL_CONTENT) {
		throw new Error(`Range ${start}-${end} of ${file.url} returned HTTP ${request.status}`)
	}

	return acceptRange(
		file,
		start,
		end,
		request.getResponseHeader("Content-Range"),
		new Uint8Array(request.response as ArrayBuffer)
	)
}

function fetchRange(file: RemoteFile, start: number, end: number): Uint8Array {
	if (canUseAsyncFetchHelper()) {
		const body = fetchRangeAsync(file, start, end)

		if (body) return body
	}

	return fetchRangeXHR(file, start, end)
}

/**
 * Fetches the first range asynchronously, so a whole-file answer is refused before its body is read.
 *
 * A page that no service worker controls yet, such as one on its first visit,
 * sends its range reads to the network directly.
 * A synchronous request would buffer a whole-file 200 in full, and a 2.88 GB database
 * exhausts the tab's memory before the status can be read.
 *
 * This request cancels such a body after its headers arrive, and its error message
 * is the one `openRangeDatabase` retries with a cache-busting query.
 */
async function fetchFirstRange(file: RemoteFile, end: number): Promise<Uint8Array> {
	const response = await fetch(file.url, { headers: { Range: `bytes=0-${end}` } })

	if (response.status !== HTTP_PARTIAL_CONTENT) {
		await response.body?.cancel().catch(() => {})

		throw new Error(`Range 0-${end} of ${file.url} returned HTTP ${response.status}`)
	}

	return acceptRange(file, 0, end, response.headers.get("Content-Range"), new Uint8Array(await response.arrayBuffer()))
}

/**
 * Checks a 206 body against its `Content-Range`, records the file's length, and counts the request.
 */
function acceptRange(
	file: RemoteFile,
	start: number,
	end: number,
	contentRange: string | null,
	body: Uint8Array
): Uint8Array {
	const total = /\/(\d+)$/u.exec(contentRange ?? "")

	if (!total) {
		throw new Error(`Range ${start}-${end} of ${file.url} returned no Content-Range total`)
	}

	const expected = Math.min(end, Number(total[1]) - 1) - start + 1

	// A truncated body would reach SQLite as a malformed page, so it is refused here by length.
	if (body.byteLength !== expected) {
		throw new Error(`Range ${start}-${end} of ${file.url} returned ${body.byteLength} bytes, expected ${expected}`)
	}

	file.size = Number(total[1])

	file.requests++
	file.bytes += body.byteLength

	return body
}

/**
 * Internal sentinel thrown when a query exhausts its per-call uncached range-fetch allowance.
 */
class RangeFetchBudgetExceededError extends Error {
	constructor() {
		super("Range fetch budget exceeded")
		this.name = "RangeFetchBudgetExceededError"
	}
}

interface ActiveRangeBudget {
	readonly maxRangeFetches: number
	fetches: number
	truncated: boolean
}

let activeRangeBudget: ActiveRangeBudget | null = null

/**
 * Returns chunk `index` of `file`, fetching it when absent from the shared LRU.
 *
 * Every request covers one whole chunk at an offset that's a multiple of the chunk size, so the same
 * read always produces the same `Range` header and an HTTP or service-worker cache can answer it.
 *
 * A fetched chunk enters the shared LRU, and the least recently read chunks across all
 * open files leave until `sharedCachedBytes` fits `maxSharedCachedBytes`.
 * The chunk this call fetched always stays, so one read never fetches the same chunk twice.
 */
function chunkAt(file: RemoteFile, index: number): Uint8Array {
	const key = chunkCacheKey(file.fileID, index)
	const held = sharedChunks.get(key)

	if (held) {
		sharedChunks.delete(key)
		sharedChunks.set(key, held)

		return held
	}

	if (activeRangeBudget != null) {
		if (activeRangeBudget.fetches >= activeRangeBudget.maxRangeFetches) {
			activeRangeBudget.truncated = true
			throw new RangeFetchBudgetExceededError()
		}

		activeRangeBudget.fetches += 1
	}

	const start = index * file.chunkSize
	const chunk = fetchRange(file, start, start + file.chunkSize - 1)

	cacheChunk(file.fileID, index, chunk)

	return chunk
}

/**
 * Returns a struct wrapper as a record of its C members.
 *
 * A wrapper exposes every member under a `$` prefix, and the published types declare only some of them.
 */
function structMembers(struct: object): Record<string, unknown> {
	return struct as Record<string, unknown>
}

function ensureRangeVFS(sqlite3: Sqlite3Static): void {
	if (vfsInstalled) return

	const { capi, wasm } = sqlite3
	const ioMethods = new capi.sqlite3_io_methods()
	const vfs = new capi.sqlite3_vfs()
	const defaultVFS = new capi.sqlite3_vfs(capi.sqlite3_vfs_find(null))
	const fileStruct = new capi.sqlite3_file()

	vfs.$iVersion = 1
	vfs.$szOsFile = fileStruct.structInfo.sizeof
	vfs.$mxPathname = MAX_PATHNAME_BYTES
	fileStruct.dispose()

	structMembers(ioMethods).$iVersion = 1

	// SQLite requires these four methods of every VFS, and the default VFS's implementations do not touch a file.
	for (const inherited of ["$xRandomness", "$xSleep", "$xCurrentTime", "$xCurrentTimeInt64"]) {
		structMembers(vfs)[inherited] = structMembers(defaultVFS)[inherited]
	}

	sqlite3.vfs.installVfs({
		io: {
			struct: ioMethods,
			methods: {
				xRead(filePointer, destination, amount, offset) {
					const file = openVFSHandles.get(Number(filePointer))

					if (!file) return capi.SQLITE_IOERR_READ

					try {
						// The offset arrives as a BigInt in the 64-bit build this package loads.
						let position = Number(offset)
						let written = 0

						while (written < amount && position < file.size) {
							const index = Math.floor(position / file.chunkSize)
							const within = position - index * file.chunkSize
							const chunk = chunkAt(file, index)
							const take = Math.min(amount - written, chunk.byteLength - within)

							if (take <= 0) break

							wasm.heap8u().set(chunk.subarray(within, within + take), Number(destination) + written)
							written += take
							position += take
						}

						if (written < amount) {
							wasm.heap8u().fill(0, Number(destination) + written, Number(destination) + amount)

							return capi.SQLITE_IOERR_SHORT_READ
						}

						return capi.SQLITE_OK
					} catch (error) {
						if (!(error instanceof RangeFetchBudgetExceededError)) {
							console.error(error)
						}

						return capi.SQLITE_IOERR_READ
					}
				},
				xFileSize(filePointer, sizeOut) {
					const file = openVFSHandles.get(Number(filePointer))

					if (!file) return capi.SQLITE_IOERR_FSTAT

					// The size is a little-endian `i64`, written as its low and high 32-bit halves.
					wasm.poke(sizeOut, file.size % UINT32_RANGE, "i32")
					wasm.poke(Number(sizeOut) + 4, Math.floor(file.size / UINT32_RANGE), "i32")

					return capi.SQLITE_OK
				},
				xCheckReservedLock(_file, resultOut) {
					wasm.poke(resultOut, 0, "i32")

					return capi.SQLITE_OK
				},
				xClose(filePointer) {
					openVFSHandles.delete(Number(filePointer))

					return capi.SQLITE_OK
				},
				xLock: () => capi.SQLITE_OK,
				xUnlock: () => capi.SQLITE_OK,
				xSync: () => capi.SQLITE_OK,
				xFileControl: () => capi.SQLITE_NOTFOUND,
				// The published return type is a result code, and this method returns a capability bit mask.
				xDeviceCharacteristics: () => capi.SQLITE_IOCAP_IMMUTABLE as number as ReturnType<typeof capi.sqlite3_errcode>,
				xWrite: () => capi.SQLITE_READONLY,
				xTruncate: () => capi.SQLITE_READONLY,
			},
		},
		vfs: {
			struct: vfs,
			name: VFS_NAME,
			methods: {
				xOpen(_vfs, name, filePointer, _flags, flagsOut) {
					const path = (wasm.cstrToJs(name) ?? "").replace(/^\/+/u, "")
					const file = registeredFiles.get(path)

					if (!file) return capi.SQLITE_CANTOPEN

					const opened = new capi.sqlite3_file(filePointer)

					opened.$pMethods = ioMethods.pointer
					opened.dispose()
					openVFSHandles.set(Number(filePointer), file)

					if (flagsOut) {
						wasm.poke(flagsOut, capi.SQLITE_OPEN_READONLY, "i32")
					}

					return capi.SQLITE_OK
				},
				// Every database is opened immutable, so SQLite asks only whether a journal exists.
				// None does.
				xAccess(_vfs, _name, _flags, resultOut) {
					wasm.poke(resultOut, 0, "i32")

					return capi.SQLITE_OK
				},
				xFullPathname(_vfs, name, capacity, pathOut) {
					return wasm.cstrncpy(pathOut, name, capacity) < capacity ? capi.SQLITE_OK : capi.SQLITE_CANTOPEN
				},
				xDelete: () => capi.SQLITE_READONLY,
				xGetLastError: () => {},
			},
		},
	})

	vfsInstalled = true
}

function loadSQLite3(runtimeModuleURL: string): Promise<Sqlite3Static> {
	if (!sqlite3Promise) {
		sqlite3Promise = (async () => {
			const { default: initialize } = (await import(
				/* @vite-ignore */ /* webpackIgnore: true */ runtimeModuleURL
			)) as typeof import("@sqlite.org/sqlite-wasm")

			return (initialize as (options: Record<string, unknown>) => Promise<Sqlite3Static>)({
				print: () => {},
				printErr: (message: string) => console.error("[sqlite-wasm]", message),
			})
		})().catch((error: unknown) => {
			sqlite3Promise = null
			throw error
		})
	}

	return sqlite3Promise
}

async function fetchWhole(url: string): Promise<Uint8Array> {
	const response = await fetch(url)

	if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`)

	const bytes = new Uint8Array(await response.arrayBuffer())

	// The body's leading bytes decide inflation: a body that starts with the gzip magic number is inflated
	// here, and a body the browser already inflated under `Content-Encoding: gzip` is used as it is.
	if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes

	const inflated = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))

	return new Uint8Array(await new Response(inflated).arrayBuffer())
}

function openInMemory(sqlite3: Sqlite3Static, bytes: Uint8Array): Database {
	const db = new sqlite3.oo1.DB(":memory:", "c")
	const pointer = sqlite3.wasm.alloc(bytes.byteLength)

	sqlite3.wasm.heap8u().set(bytes, pointer)

	const rc = sqlite3.capi.sqlite3_deserialize(
		db.pointer!,
		"main",
		pointer,
		bytes.byteLength,
		bytes.byteLength,
		sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_READONLY
	)

	if (rc !== sqlite3.capi.SQLITE_OK) {
		sqlite3.wasm.dealloc(pointer)
		db.close()
		throw new Error(`sqlite3_deserialize failed: ${sqlite3.capi.sqlite3_js_rc_str(rc)}`)
	}

	return db
}

async function openDatabase(request: Extract<RangeWorkerCall, { type: "open" }>): Promise<RangeWorkerResults["open"]> {
	const { fileID } = request

	if (openFiles.has(fileID) || openingFiles.has(fileID)) {
		throw new Error(`Range database ${fileID} is already open`)
	}

	openingFiles.add(fileID)

	try {
		const sqlite3 = await loadSQLite3(request.runtimeModuleURL)

		const file: RemoteFile = {
			fileID,
			url: request.databaseURL,
			chunkSize: request.chunkSize,
			size: 0,
			requests: 0,
			bytes: 0,
		}

		if (request.strategy === "whole") {
			const bytes = await fetchWhole(request.databaseURL)

			if (cancelledOpens.delete(fileID)) {
				return { sqliteVersion: sqlite3.capi.sqlite3_libversion() }
			}

			// One request, counted at the decompressed size.
			file.size = bytes.byteLength
			file.requests = 1
			file.bytes = bytes.byteLength

			const database = openInMemory(sqlite3, bytes)

			openFiles.set(fileID, { remote: file, database, statements: new Map(), virtualPath: null })

			return { sqliteVersion: sqlite3.capi.sqlite3_libversion() }
		}

		// The first chunk holds the database header, and its response gives the file's length.
		// Start the async fetch helper in parallel so it is ready before any synchronous `xRead`.
		fetchHelperURL = request.helperWorkerURL ?? new URL(RANGE_FETCH_HELPER_FILE, request.runtimeModuleURL).href

		const [first] = await Promise.all([
			fetchFirstRange(file, file.chunkSize - 1),
			ensureFetchHelperReady(file.chunkSize),
		])

		if (cancelledOpens.delete(fileID)) {
			return { sqliteVersion: sqlite3.capi.sqlite3_libversion() }
		}

		maxSharedCachedBytes = request.chunkCacheBytes
		cacheChunk(fileID, 0, first)
		ensureRangeVFS(sqlite3)

		const virtualPath = virtualPathFor(fileID)

		registeredFiles.set(virtualPath, file)

		let database: Database

		try {
			database = new sqlite3.oo1.DB(`file:${virtualPath}?immutable=1`, "r", VFS_NAME)
		} catch (error) {
			registeredFiles.delete(virtualPath)
			purgeFileChunks(fileID)
			throw error
		}

		openFiles.set(fileID, { remote: file, database, statements: new Map(), virtualPath })

		return { sqliteVersion: sqlite3.capi.sqlite3_libversion() }
	} finally {
		openingFiles.delete(fileID)
		cancelledOpens.delete(fileID)
	}
}

function prepared(entry: OpenDatabase, sql: string): PreparedStatement {
	let statement = entry.statements.get(sql)

	if (statement) {
		entry.statements.delete(sql)
		entry.statements.set(sql, statement)

		return statement
	}

	if (entry.statements.size >= STATEMENT_CACHE_LIMIT) {
		const [oldestSQL, oldest] = entry.statements.entries().next().value!

		oldest.finalize()
		entry.statements.delete(oldestSQL)
	}

	statement = entry.database.prepare(sql)
	entry.statements.set(sql, statement)

	return statement
}

interface QueryWithBudgetMeta {
	rows: RangeWorkerResults["query"]
	rangeFetches: number
	budgetTruncated: boolean
}

async function queryDatabase(request: Extract<RangeWorkerCall, { type: "query" }>): Promise<QueryWithBudgetMeta> {
	const entry = openFiles.get(request.fileID)

	if (!entry) throw new Error(`The range database ${request.fileID} is not open`)

	if (entry.virtualPath && canUseAsyncFetchHelper()) {
		const requiredCapacity = alignToFourBytes(Math.max(entry.remote.chunkSize, MIN_SHARED_PAYLOAD_BYTES))
		const currentCapacity = sharedBuffer ? sharedBuffer.byteLength - PAYLOAD_OFFSET : 0

		if (!fetchHelper || !sharedBuffer || !sharedControl || currentCapacity < requiredCapacity) {
			await ensureFetchHelperReady(entry.remote.chunkSize)
		}
	}

	const budgetState: ActiveRangeBudget = {
		maxRangeFetches:
			request.maxRangeFetches != null ? Math.max(0, Math.trunc(request.maxRangeFetches)) : Number.POSITIVE_INFINITY,
		fetches: 0,
		truncated: false,
	}

	activeRangeBudget = budgetState
	let statement: PreparedStatement | null = null
	const rows: RangeWorkerResults["query"] = []

	try {
		statement = prepared(entry, request.sql)

		if (request.parameters.length) {
			statement.bind(request.parameters as SQLValue[])
		}

		while (statement.step()) {
			rows.push(statement.get({}) as Record<string, SQLValue>)
		}
	} catch (error) {
		if (budgetState.truncated) {
			return { rows: [], rangeFetches: budgetState.fetches, budgetTruncated: true }
		}

		throw error
	} finally {
		activeRangeBudget = null

		if (statement) {
			try {
				statement.reset(true)
			} catch {
				// `sqlite3_reset` repeats an IO error code after resetting the statement.
			}
		}
	}

	return {
		rows,
		rangeFetches: budgetState.fetches,
		budgetTruncated: budgetState.truncated,
	}
}

function closeDatabase(request: Extract<RangeWorkerCall, { type: "close" }>): RangeWorkerResults["close"] {
	const { fileID } = request

	if (openingFiles.has(fileID)) {
		cancelledOpens.add(fileID)

		return { closed: true }
	}

	const entry = openFiles.get(fileID)

	if (!entry) return { closed: false }

	for (const statement of entry.statements.values()) {
		statement.finalize()
	}

	entry.statements.clear()
	entry.database.close()
	openFiles.delete(fileID)

	if (entry.virtualPath) {
		registeredFiles.delete(entry.virtualPath)
	}

	purgeFileChunks(fileID)

	if (!openFiles.size && !openingFiles.size) {
		disposeFetchHelper()
	}

	return { closed: true }
}

function readStats(request: Extract<RangeWorkerCall, { type: "stats" }>): RangeWorkerResults["stats"] {
	if (request.fileID != null) {
		const entry = openFiles.get(request.fileID)

		if (!entry) throw new Error(`The range database ${request.fileID} is not open`)

		return {
			requests: entry.remote.requests,
			bytes: entry.remote.bytes,
			cachedBytes: sharedCachedBytes,
			openFiles: openFiles.size,
		}
	}

	let requests = 0
	let bytes = 0

	for (const entry of openFiles.values()) {
		requests += entry.remote.requests
		bytes += entry.remote.bytes
	}

	return {
		requests,
		bytes,
		cachedBytes: sharedCachedBytes,
		openFiles: openFiles.size,
	}
}

interface AnswerReply {
	result: RangeWorkerResults[keyof RangeWorkerResults]
	rangeFetches?: number
	budgetTruncated?: boolean
}

async function answer(call: RangeWorkerCall): Promise<AnswerReply> {
	switch (call.type) {
		case "open":
			return { result: await openDatabase(call) }
		case "query": {
			const { rows, rangeFetches, budgetTruncated } = await queryDatabase(call)

			return {
				result: rows,
				rangeFetches,
				...(budgetTruncated ? { budgetTruncated: true } : {}),
			}
		}
		case "close":
			return { result: closeDatabase(call) }
		case "stats":
			return { result: readStats(call) }
	}
}

globalThis.addEventListener("message", (event: MessageEvent<RangeWorkerCall>) => {
	const call = event.data
	const reply = (message: RangeWorkerReply): void => globalThis.postMessage(message)

	answer(call).then(
		({ result, rangeFetches, budgetTruncated }) =>
			reply({
				id: call.id,
				result,
				...(rangeFetches != null ? { rangeFetches } : {}),
				...(budgetTruncated ? { budgetTruncated: true } : {}),
			}),
		(error: unknown) => {
			// sqlite-wasm's `SQLite3Error` sets `resultCode` to SQLite's extended code, such as 266.
			// The page branches on the number, so the reply copies it beside the message.
			const resultCode = (error as { resultCode?: unknown } | null)?.resultCode

			reply({
				id: call.id,
				error: error instanceof Error ? error.message : String(error),
				resultCode: typeof resultCode === "number" ? resultCode : null,
			})
		}
	)
})
