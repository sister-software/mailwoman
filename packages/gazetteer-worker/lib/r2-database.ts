// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * A read-only SQLite database whose pages are R2 range reads, implementing the browser
 * resolver's `RangeDatabase` so `WOFCandidateTableLookup` runs on it unchanged.
 *
 * The browser reader answers SQLite's synchronous page reads with synchronous XHR in
 * a Web Worker, and a Cloudflare Worker has no synchronous XHR.
 * The JSPI build of wa-sqlite lets the VFS's `jRead` await an R2 read instead.
 *
 * Isolate-level state holds only pure data (object size, byte chunks, counters,
 * and idle SQLite handles with no bound `R2Bucket`).
 * Every `R2Bucket` call runs inside the active request's own I/O context so overlapping
 * or aborted requests never collide in `workerd`.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import * as SQLite from "@journeyapps/wa-sqlite"
import SQLiteESMFactory from "@journeyapps/wa-sqlite/dist/wa-sqlite-jspi.mjs"
import sqliteModule from "@journeyapps/wa-sqlite/dist/wa-sqlite-jspi.wasm"
import { FacadeVFS } from "@journeyapps/wa-sqlite/src/FacadeVFS.js"
import * as VFS from "@journeyapps/wa-sqlite/src/VFS.js"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import type { ObjectByteSource } from "@mailwoman/core/storage/object-byte-source"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import type { SQLValue } from "@mailwoman/resolver-wof-wasm/httpvfs/worker-protocol"

/**
 * The name the VFS opens.
 *
 * The database has one file, so the name only has to match between `open_v2` and `jOpen`.
 */
const FILE_NAME = "candidate.db"

/**
 * Maximum number of compiled SQL statements retained per open R2 database handle,
 * matching the browser range worker's statement cache ceiling.
 */
const STATEMENT_CACHE_LIMIT = 64

/**
 * Maximum idle `wa-sqlite` connections retained per cached R2 object.
 *
 * The pool keeps at most two idle handles per object so prepared-statement reuse holds
 * across sequential and overlapping requests while isolate WASM RAM stays below 128 MiB.
 */
const DEFAULT_MAX_IDLE_CONNECTIONS = 2

/**
 * Raised by {@link openR2Database} when the target R2 bucket doesn't hold `key`.
 *
 * Distinguishes an unuploaded optional artifact from a transient R2 or SQLite failure.
 */
export class R2ObjectAbsentError extends Error {
	readonly key: string

	constructor(key: string) {
		super(`R2 object ${key} is absent from the bucket`)
		this.name = "R2ObjectAbsentError"
		this.key = key
	}
}

/**
 * Tunes how {@link openR2Database} reads and caches the object.
 */
export interface R2DatabaseOptions {
	/**
	 * The bytes per R2 range read.
	 *
	 * @defaultValue 65,536, eight 8 KiB SQLite pages, the browser reader's chunk
	 */
	chunkSize?: number
	/**
	 * The chunks kept in memory, least recently used evicted first.
	 *
	 * @defaultValue 256, a 16 MiB cache at the default chunk size
	 */
	maxChunks?: number
	/**
	 * Prepared statements kept per connection, least recently used finalized first.
	 *
	 * @defaultValue {@link STATEMENT_CACHE_LIMIT} (64)
	 */
	maxStatements?: number
	/**
	 * Maximum idle `wa-sqlite` handles kept in the shared cache between requests.
	 *
	 * @defaultValue {@link DEFAULT_MAX_IDLE_CONNECTIONS} (2)
	 */
	maxIdleConnections?: number
	/**
	 * Maximum queries one request handle executes in parallel across checked-out SQLite connections.
	 *
	 * Defaults to `1` so parallel queries inside one request serialize onto one handle.
	 * Pass `4` for multi-seek lookups such as `candidate_ancestor` fan-out.
	 *
	 * @defaultValue `1`
	 */
	maxConcurrency?: number
	/**
	 * Optional isolate-level pure-data cache shared across request-scoped handles.
	 */
	cache?: R2DatabaseCache
	/**
	 * Optional deterministic work budget metering uncached R2 range reads for this request handle.
	 *
	 * Cache hits consume zero range fetches.
	 * When spent, reads stop without throwing and queries return `[]`.
	 */
	budget?: WorkBudgetTracker
}

class R2RangeBudgetExceededError extends Error {
	constructor(key: string) {
		super(`R2 range fetch budget exceeded while reading ${key}`)
		this.name = "R2RangeBudgetExceededError"
	}
}

/**
 * The read and statement-cache counters a {@link R2Database} reports.
 */
export interface R2DatabaseStats {
	/**
	 * Bytes read from R2 since the database opened.
	 */
	bytes: number
	/**
	 * R2 range reads since the database opened.
	 */
	requests: number
	/**
	 * Chunks currently held in the cache.
	 */
	cachedChunks: number
	/**
	 * Prepared statements currently held in the LRU cache.
	 */
	cachedStatements: number
	/**
	 * Queries answered from a cached prepared statement.
	 */
	statementHits: number
	/**
	 * Queries that compiled a fresh prepared statement on cache miss.
	 */
	statementMisses: number
}

/**
 * A {@link RangeDatabase} over one R2 object, with its read counters.
 */
export interface R2Database extends RangeDatabase {
	stats(): R2DatabaseStats
}

interface CachedStatement {
	stmt: number
	columns: string[]
}

interface PooledSQLiteConnection {
	sqlite3: ReturnType<typeof SQLite.Factory>
	db: number
	vfs: ObjectRangeVFS
	statements: Map<string, CachedStatement>
}

interface R2DatabaseCacheState {
	readonly key: string
	readonly chunkSize: number
	readonly maxChunks: number
	readonly statementLimit: number
	readonly maxIdleConnections: number
	size: number | null
	readonly chunks: Map<number, Uint8Array>
	readonly stats: {
		bytes: number
		requests: number
		statementHits: number
		statementMisses: number
	}
	readonly idle: PooledSQLiteConnection[]
	lastCachedStatements: number
}

/**
 * Pure-data isolate cache for one R2 SQLite object.
 *
 * It stores object byte size, LRU chunk bytes, counters, and idle SQLite handles
 * with no active `R2Bucket` reference or in-flight `Promise`.
 */
export class R2DatabaseCache {
	readonly state: R2DatabaseCacheState

	constructor(
		key: string,
		{
			chunkSize = 65_536,
			maxChunks = 256,
			maxStatements = STATEMENT_CACHE_LIMIT,
			maxIdleConnections = DEFAULT_MAX_IDLE_CONNECTIONS,
		}: Omit<R2DatabaseOptions, "cache"> = {}
	) {
		this.state = {
			key,
			chunkSize,
			maxChunks,
			statementLimit: Math.max(0, Math.trunc(maxStatements)),
			maxIdleConnections: Math.max(0, Math.trunc(maxIdleConnections)),
			size: null,
			chunks: new Map(),
			stats: { bytes: 0, requests: 0, statementHits: 0, statementMisses: 0 },
			idle: [],
			lastCachedStatements: 0,
		}
	}

	/**
	 * Whether at least one request has confirmed this object's byte length in R2.
	 */
	get isOpened(): boolean {
		return this.state.size !== null
	}

	/**
	 * Current aggregate read and statement-cache counters for this cached object.
	 */
	stats(): R2DatabaseStats {
		const { stats, chunks, idle, lastCachedStatements } = this.state

		return {
			bytes: stats.bytes,
			requests: stats.requests,
			cachedChunks: chunks.size,
			cachedStatements: idle[0]?.statements.size ?? lastCachedStatements,
			statementHits: stats.statementHits,
			statementMisses: stats.statementMisses,
		}
	}

	/**
	 * Releases all idle SQLite handles and cached chunks when this cache entry is evicted.
	 */
	clear(): void {
		const drained = this.state.idle.splice(0, this.state.idle.length)

		for (const conn of drained) {
			void closePooledConnection(conn)
		}

		this.state.chunks.clear()
		this.state.lastCachedStatements = 0
	}
}

async function readChunk(
	state: R2DatabaseCacheState,
	source: ObjectByteSource,
	index: number,
	inFlight: Map<number, Promise<Uint8Array>> | null,
	budget: WorkBudgetTracker | null
): Promise<Uint8Array> {
	const cached = state.chunks.get(index)

	if (cached) {
		state.chunks.delete(index)
		state.chunks.set(index, cached)

		return cached
	}

	const existing = inFlight?.get(index)

	if (existing) return existing

	if (budget && !budget.allowRangeFetch()) {
		throw new R2RangeBudgetExceededError(state.key)
	}

	const load = (async (): Promise<Uint8Array> => {
		const size = state.size

		if (size === null) {
			throw new Error(`Object ${state.key} size has not been initialized`)
		}

		const offset = index * state.chunkSize
		const length = Math.min(state.chunkSize, size - offset)
		const range = await source.readRange(offset, length)

		if (!range) throw new Error(`Object ${state.key} disappeared while open`)

		const chunk = new Uint8Array(range.data)

		if (chunk.byteLength !== length) {
			throw new Error(`Object range ${offset}+${length} of ${state.key} returned ${chunk.byteLength} bytes`)
		}

		state.stats.bytes += chunk.byteLength

		state.stats.requests++
		state.chunks.set(index, chunk)

		if (state.chunks.size > state.maxChunks) {
			const oldest = state.chunks.keys().next().value

			if (typeof oldest === "number") {
				state.chunks.delete(oldest)
			}
		}

		return chunk
	})()

	if (inFlight) {
		inFlight.set(index, load)
	}

	try {
		return await load
	} finally {
		if (inFlight?.get(index) === load) {
			inFlight.delete(index)
		}
	}
}

/**
 * A read-only VFS over any {@link ObjectByteSource} (R2, HTTP Range, S3, GCS) whose byte source
 * is bound per checkout so an idle handle never retains a previous request's I/O context.
 */
class ObjectRangeVFS extends FacadeVFS {
	readonly #state: R2DatabaseCacheState
	#source: ObjectByteSource | null = null
	#inFlight: Map<number, Promise<Uint8Array>> | null = null
	#budget: WorkBudgetTracker | null = null
	#hadIOError = false
	#budgetExceeded = false

	constructor(module: object, state: R2DatabaseCacheState) {
		super("r2", module)
		this.#state = state
	}

	get budgetExceeded(): boolean {
		return this.#budgetExceeded
	}

	bindSource(
		source: ObjectByteSource,
		inFlight: Map<number, Promise<Uint8Array>>,
		budget: WorkBudgetTracker | null = null
	): void {
		this.#source = source
		this.#inFlight = inFlight
		this.#budget = budget
		this.#hadIOError = false
		this.#budgetExceeded = false
	}

	releaseSource(): boolean {
		const hadIOError = this.#hadIOError

		this.#source = null
		this.#inFlight = null
		this.#budget = null
		this.#hadIOError = false
		this.#budgetExceeded = false

		return hadIOError
	}

	override jOpen(filename: string | null, _pFile: number, _flags: number, pOutFlags: DataView): number {
		if (filename !== FILE_NAME) return VFS.SQLITE_CANTOPEN

		pOutFlags.setInt32(0, VFS.SQLITE_OPEN_READONLY, true)

		return VFS.SQLITE_OK
	}

	override async jRead(_pFile: number, pData: Uint8Array, iOffset: number): Promise<number> {
		const state = this.#state
		const source = this.#source
		const size = state.size ?? 0

		if (!source) {
			this.#hadIOError = true

			throw new Error(`ObjectRangeVFS read attempted without an active request source for ${state.key}`)
		}

		const available = Math.max(0, Math.min(pData.byteLength, size - iOffset))
		let written = 0

		try {
			while (written < available) {
				const position = iOffset + written
				const index = Math.floor(position / state.chunkSize)
				const within = position - index * state.chunkSize
				const chunk = await readChunk(state, source, index, this.#inFlight, this.#budget)
				const take = Math.min(available - written, chunk.byteLength - within)

				pData.set(chunk.subarray(within, within + take), written)
				written += take
			}
		} catch (error) {
			this.#hadIOError = true

			if (error instanceof R2RangeBudgetExceededError) {
				this.#budgetExceeded = true
			}

			throw error
		}

		if (written < pData.byteLength) {
			pData.fill(0, written)

			return VFS.SQLITE_IOERR_SHORT_READ
		}

		return VFS.SQLITE_OK
	}

	override jFileSize(_pFile: number, pSize64: DataView): number {
		pSize64.setBigInt64(0, BigInt(this.#state.size ?? 0), true)

		return VFS.SQLITE_OK
	}

	override jAccess(filename: string, _flags: number, pResOut: DataView): number {
		pResOut.setInt32(0, filename === FILE_NAME ? 1 : 0, true)

		return VFS.SQLITE_OK
	}

	override jDeviceCharacteristics(): number {
		return VFS.SQLITE_IOCAP_IMMUTABLE
	}
}

async function openPooledConnection(
	state: R2DatabaseCacheState,
	source: ObjectByteSource,
	inFlight: Map<number, Promise<Uint8Array>>,
	budget: WorkBudgetTracker | null
): Promise<PooledSQLiteConnection> {
	const module = await SQLiteESMFactory({
		// Without `locateFile` the loader resolves its binary against `import.meta.url`, which a bundle leaves invalid.
		locateFile: (path: string) => path,
		// workerd refuses to compile WebAssembly from bytes, so the loader instantiates the module wrangler bundled.
		instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance) => void) {
			void WebAssembly.instantiate(sqliteModule, imports).then(receive)

			return {}
		},
	})

	const sqlite3 = SQLite.Factory(module)
	const vfs = new ObjectRangeVFS(module, state)

	vfs.bindSource(source, inFlight, budget)
	sqlite3.vfs_register(vfs, false)

	const db = await sqlite3.open_v2(FILE_NAME, SQLite.SQLITE_OPEN_READONLY, "r2")

	return {
		sqlite3,
		db,
		vfs,
		statements: new Map(),
	}
}

async function closePooledConnection(conn: PooledSQLiteConnection): Promise<void> {
	conn.vfs.releaseSource()

	for (const entry of conn.statements.values()) {
		try {
			await conn.sqlite3.finalize(entry.stmt)
		} catch {
			// Ignore teardown errors on discarded connections.
		}
	}

	conn.statements.clear()

	try {
		await conn.sqlite3.close(conn.db)
	} catch {
		// Ignore teardown errors on discarded connections.
	}
}

async function executeStatement<Row>(
	sqlite3: ReturnType<typeof SQLite.Factory>,
	entry: CachedStatement,
	parameters: readonly SQLValue[]
): Promise<Row[]> {
	const rows: Row[] = []

	try {
		if (parameters.length) {
			sqlite3.bind_collection(entry.stmt, [...parameters])
		}

		while ((await sqlite3.step(entry.stmt)) === SQLite.SQLITE_ROW) {
			const values = sqlite3.row(entry.stmt)

			rows.push(Object.fromEntries(entry.columns.map((column, index) => [column, values[index]])) as Row)
		}

		return rows
	} finally {
		try {
			await sqlite3.reset(entry.stmt)
		} catch {
			// `sqlite3_reset` repeats the last `sqlite3_step` error code after resetting the statement.
		}

		sqlite3.clear_bindings(entry.stmt)
	}
}

async function runOnConnection<Row>(
	conn: PooledSQLiteConnection,
	state: R2DatabaseCacheState,
	sql: string,
	parameters: readonly SQLValue[]
): Promise<Row[]> {
	const { sqlite3, db, statements } = conn
	const cached = statements.get(sql)

	if (cached) {
		statements.delete(sql)
		statements.set(sql, cached)

		state.stats.statementHits++

		return executeStatement<Row>(sqlite3, cached, parameters)
	}

	const compiled: number[] = []

	try {
		for await (const stmt of sqlite3.statements(db, sql, {
			unscoped: true,
			flags: SQLite.SQLITE_PREPARE_PERSISTENT,
		})) {
			compiled.push(stmt)
		}
	} catch (error) {
		for (const stmt of compiled) {
			await sqlite3.finalize(stmt)
		}

		throw error
	}

	if (!compiled.length) return []

	if (compiled.length === 1) {
		const entry: CachedStatement = { stmt: compiled[0]!, columns: sqlite3.column_names(compiled[0]!) }

		state.stats.statementMisses++

		if (state.statementLimit === 0) {
			try {
				return await executeStatement<Row>(sqlite3, entry, parameters)
			} finally {
				await sqlite3.finalize(entry.stmt)
			}
		}

		while (statements.size >= state.statementLimit) {
			const oldest = statements.entries().next().value

			if (!oldest) break

			statements.delete(oldest[0])
			await sqlite3.finalize(oldest[1].stmt)
		}

		statements.set(sql, entry)

		return executeStatement<Row>(sqlite3, entry, parameters)
	}

	// Multi-statement SQL bypasses the single-statement cache and finalizes every handle on exit.
	state.stats.statementMisses++
	const rows: Row[] = []

	try {
		for (const stmt of compiled) {
			const entry: CachedStatement = { stmt, columns: sqlite3.column_names(stmt) }

			rows.push(...(await executeStatement<Row>(sqlite3, entry, parameters)))
		}

		return rows
	} finally {
		for (const stmt of compiled) {
			await sqlite3.finalize(stmt)
		}
	}
}

function createR2ObjectByteSource(bucket: R2Bucket, key: string): ObjectByteSource {
	return {
		key,
		async head() {
			const head = await bucket.head(key)

			if (!head) return null

			return { size: head.size, etag: head.etag }
		},
		async readRange(offset, length) {
			const body = await bucket.get(key, { range: { offset, length } })

			if (!body) return null

			return { data: await body.arrayBuffer(), etag: body.etag }
		},
	}
}

/**
 * Opens a request-scoped SQLite handle over any {@link ObjectByteSource} (R2, HTTP Range, S3, GCS).
 *
 * @public
 */
export async function openObjectRangeDatabase(
	source: ObjectByteSource,
	options: R2DatabaseOptions = {}
): Promise<R2Database> {
	const cache = options.cache ?? new R2DatabaseCache(source.key, options)
	const { state } = cache

	if (state.size === null) {
		const head = await source.head()

		if (!head) throw new R2ObjectAbsentError(source.key)

		state.size = head.size
	}

	const budget = options.budget ?? null
	const concurrency = Math.max(1, Math.trunc(options.maxConcurrency ?? 1))
	const inFlightChunks = new Map<number, Promise<Uint8Array>>()
	let activeQueries = 0
	const waiters: Array<() => void> = []

	function acquireSlot(): Promise<void> {
		if (activeQueries < concurrency) {
			activeQueries++

			return Promise.resolve()
		}

		return new Promise<void>((resolve) => {
			waiters.push(resolve)
		})
	}

	function releaseSlot(): void {
		const nextWaiter = waiters.shift()

		if (nextWaiter) {
			// Transfer the slot directly to the queued waiter so no intervening caller can exceed `concurrency`.
			nextWaiter()
		} else {
			activeQueries--
		}
	}

	async function runWithCheckout<Row>(sql: string, parameters: readonly SQLValue[]): Promise<Row[]> {
		await acquireSlot()

		try {
			const pooled = state.idle.pop()
			let conn: PooledSQLiteConnection

			try {
				conn = pooled ?? (await openPooledConnection(state, source, inFlightChunks, budget))
			} catch (error) {
				if (error instanceof R2RangeBudgetExceededError || budget?.truncated) {
					return []
				}

				throw error
			}

			if (pooled) {
				conn.vfs.bindSource(source, inFlightChunks, budget)
			}

			try {
				return await runOnConnection<Row>(conn, state, sql, parameters)
			} catch (error) {
				if (conn.vfs.budgetExceeded || error instanceof R2RangeBudgetExceededError) {
					return []
				}

				throw error
			} finally {
				const hadIOError = conn.vfs.releaseSource()

				state.lastCachedStatements = conn.statements.size

				if (hadIOError || state.idle.length >= state.maxIdleConnections) {
					await closePooledConnection(conn)
				} else {
					state.idle.push(conn)
				}
			}
		} finally {
			releaseSlot()
		}
	}

	return {
		query<Row = Record<string, SQLValue>>(sql: string, parameters: readonly SQLValue[] = []): Promise<Row[]> {
			return runWithCheckout<Row>(sql, parameters)
		},
		async bytesRead() {
			return state.stats.bytes
		},
		stats() {
			return cache.stats()
		},
	}
}

/**
 * Opens a request-scoped SQLite handle over the object stored at `key` in `bucket`.
 */
export function openR2Database(bucket: R2Bucket, key: string, options: R2DatabaseOptions = {}): Promise<R2Database> {
	return openObjectRangeDatabase(createR2ObjectByteSource(bucket, key), options)
}
