// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The messages exchanged between `database.ts` on the page and `range-worker.ts` in its shared worker.
 *
 * One worker serves every open remote database, keyed by `fileID`.
 * This module exports types only.
 *
 * The worker script is staged and loaded by URL without a bundler, so it cannot
 * import a runtime value from a sibling module.
 */

/**
 * A value SQLite can bind to a statement parameter or return in a result column.
 */
export type SQLValue = string | number | bigint | Uint8Array | null

/**
 * Opens the database at `databaseURL` under `fileID` through the sqlite-wasm module at `runtimeModuleURL`.
 */
export interface OpenRequest {
	type: "open"

	/**
	 * Stable identifier for this open database inside the multiplexed worker.
	 */
	fileID: string

	/**
	 * `range` reads pages on demand through the HTTP range VFS.
	 *
	 * `whole` fetches the file once, inflates a `.gz` URL, and opens the bytes in memory.
	 * It suits a file small enough to download in one request.
	 */
	strategy: "range" | "whole"
	databaseURL: string
	runtimeModuleURL: string
	/**
	 * URL of the staged range-fetch helper worker used for asynchronous range reads
	 * when the worker runs cross-origin isolated.
	 *
	 * Defaults to `fetch-helper.js` beside `runtimeModuleURL` when omitted.
	 */
	helperWorkerURL?: string
	chunkSize: number

	/**
	 * The shared chunk-cache byte budget the worker keeps across all `range`-opened files
	 * before it drops the least recently read chunk.
	 */
	chunkCacheBytes: number
}

/**
 * Runs one statement against `fileID` with positional parameters and returns its rows keyed by column name.
 */
export interface QueryRequest {
	type: "query"
	fileID: string
	sql: string
	parameters: readonly SQLValue[]
	/**
	 * Optional ceiling on uncached HTTP range requests this statement may trigger.
	 *
	 * Cached chunks never count against this ceiling.
	 * When reached, the worker stops fetching and replies with `[]` and `budgetTruncated: true`.
	 */
	maxRangeFetches?: number
}

/**
 * Finalizes every prepared statement for `fileID`, closes its database handle, and drops its cached chunks.
 */
export interface CloseRequest {
	type: "close"
	fileID: string
}

/**
 * Reads range-fetch and chunk-cache counters for one file (`fileID` set)
 * or the whole worker (`fileID` omitted).
 */
export interface StatsRequest {
	type: "stats"
	fileID?: string
}

export type RangeWorkerRequest = OpenRequest | QueryRequest | CloseRequest | StatsRequest

/**
 * The counters a {@link StatsRequest} returns.
 */
export interface RangeStats {
	/**
	 * The number of HTTP range requests issued for the requested file, or across all open files.
	 */
	requests: number

	/**
	 * The number of response-body bytes those requests returned.
	 */
	bytes: number

	/**
	 * The bytes the worker's shared chunk cache holds now across all open files.
	 */
	cachedBytes: number

	/**
	 * The number of databases currently open inside the worker.
	 */
	openFiles: number
}

/**
 * The result type of each request, keyed by the request's `type`.
 */
export interface RangeWorkerResults {
	open: { sqliteVersion: string }
	query: Record<string, SQLValue>[]
	close: { closed: boolean }
	stats: RangeStats
}

/**
 * A request as posted to the worker, with the identifier the worker copies into its reply.
 */
export type RangeWorkerCall = RangeWorkerRequest & { id: number }

/**
 * The worker's reply to the call with the same `id`.
 */
export type RangeWorkerReply =
	| {
			id: number
			result: RangeWorkerResults[keyof RangeWorkerResults]
			/**
			 * Uncached HTTP range requests issued while answering this call.
			 */
			rangeFetches?: number
			/**
			 * True when this call stopped because `maxRangeFetches` was reached.
			 */
			budgetTruncated?: boolean
	  }
	| {
			id: number
			error: string
			/**
			 * SQLite's extended result code when the failure came from SQLite,
			 * such as 266 for `SQLITE_IOERR_READ`, and `null` otherwise.
			 */
			resultCode: number | null
			rangeFetches?: number
			budgetTruncated?: boolean
	  }

/**
 * A message posted from `range-worker.ts` to its `fetch-helper.ts` worker.
 *
 * The helper writes its reply directly into the shared buffer passed by `configure`
 * and wakes `range-worker.ts` with `Atomics.notify`.
 */
export type RangeFetchHelperMessage =
	| { type: "configure"; buffer: SharedArrayBuffer }
	| { type: "fetch"; url: string; start: number; end: number }

/**
 * A lifecycle acknowledgement posted from `fetch-helper.ts` back to `range-worker.ts`
 * once the helper has loaded and applied a `configure` message.
 */
export interface RangeFetchHelperReply {
	type: "ready"
}
