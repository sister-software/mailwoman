// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Request-scoped `wa-sqlite` JSPI reader over an R2-stored knowledge-base SQLite index.
 *
 * Each request checks metadata through {@link KBIndexCache}, opens a read-only SQLite
 * handle backed by the request's `R2Bucket`, runs its search queries, and closes the
 * handle on exit so no request I/O context leaks across isolate invocations.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import * as SQLite from "@journeyapps/wa-sqlite"
import SQLiteESMFactory from "@journeyapps/wa-sqlite/dist/wa-sqlite-jspi.mjs"
import sqliteModule from "@journeyapps/wa-sqlite/dist/wa-sqlite-jspi.wasm"
import { FacadeVFS } from "@journeyapps/wa-sqlite/src/FacadeVFS.js"
import * as VFS from "@journeyapps/wa-sqlite/src/VFS.js"

import { type KBIndexCache, type KBIndexCacheEntry, type KBLocale, readCachedChunk } from "#r2/cache"
import type { SearchDatabase, SQLValue } from "#search/database"

const VFS_NAME = "kb-r2"
const DB_FILENAME = "search-index.db"

/**
 * Request-scoped read-only search handle with explicit asynchronous teardown.
 */
export interface OpenKBIndex extends SearchDatabase, AsyncDisposable {
	readonly locale: KBLocale
	close(): Promise<void>
}

class KBIndexVFS extends FacadeVFS {
	readonly #entry: KBIndexCacheEntry
	readonly #bucket: R2Bucket
	readonly #inFlight = new Map<number, Promise<Uint8Array>>()

	constructor(module: object, entry: KBIndexCacheEntry, bucket: R2Bucket) {
		super(VFS_NAME, module)
		this.#entry = entry
		this.#bucket = bucket
	}

	override jOpen(filename: string | null, _fileID: number, _flags: number, outFlags: DataView): number {
		if (filename !== DB_FILENAME) return VFS.SQLITE_CANTOPEN

		outFlags.setInt32(0, VFS.SQLITE_OPEN_READONLY, true)

		return VFS.SQLITE_OK
	}

	override async jRead(_fileID: number, target: Uint8Array, byteOffset: number): Promise<number> {
		const size = this.#entry.size ?? 0
		const toCopy = Math.max(0, Math.min(target.byteLength, size - byteOffset))
		let copied = 0

		while (copied < toCopy) {
			const pos = byteOffset + copied
			const chunkIndex = Math.floor(pos / this.#entry.chunkBytes)
			const innerOffset = pos - chunkIndex * this.#entry.chunkBytes
			const chunk = await readCachedChunk(this.#entry, this.#bucket, chunkIndex, this.#inFlight)
			const take = Math.min(toCopy - copied, chunk.byteLength - innerOffset)

			target.set(chunk.subarray(innerOffset, innerOffset + take), copied)
			copied += take
		}

		if (copied < target.byteLength) {
			target.fill(0, copied)

			return VFS.SQLITE_IOERR_SHORT_READ
		}

		return VFS.SQLITE_OK
	}

	override jFileSize(_fileID: number, sizeOut: DataView): number {
		sizeOut.setBigInt64(0, BigInt(this.#entry.size ?? 0), true)

		return VFS.SQLITE_OK
	}

	override jAccess(filename: string, _flags: number, resOut: DataView): number {
		resOut.setInt32(0, filename === DB_FILENAME ? 1 : 0, true)

		return VFS.SQLITE_OK
	}

	override jDeviceCharacteristics(): number {
		return VFS.SQLITE_IOCAP_IMMUTABLE
	}
}

/**
 * Opens a request-scoped read-only SQLite handle over `kb/<locale>/search-index.db` in `bucket`.
 */
export async function openKBIndex(bucket: R2Bucket, locale: KBLocale, cache: KBIndexCache): Promise<OpenKBIndex> {
	const entry = await cache.ensureMetadata(bucket, locale)

	const wasm = await SQLiteESMFactory({
		locateFile: (asset: string) => asset,
		instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance) => void) {
			void WebAssembly.instantiate(sqliteModule, imports).then(receive)

			return {}
		},
	})

	const sqlite3 = SQLite.Factory(wasm)
	const vfs = new KBIndexVFS(wasm, entry, bucket)

	sqlite3.vfs_register(vfs, false)

	const dbHandle = await sqlite3.open_v2(DB_FILENAME, SQLite.SQLITE_OPEN_READONLY, VFS_NAME)
	let closed = false

	const close = async (): Promise<void> => {
		if (closed) return

		closed = true
		await sqlite3.close(dbHandle)
	}

	return {
		locale,
		async query<Row = Record<string, SQLValue>>(sql: string, parameters: readonly SQLValue[] = []): Promise<Row[]> {
			const rows: Row[] = []

			for await (const stmt of sqlite3.statements(dbHandle, sql)) {
				const columns = sqlite3.column_names(stmt)

				if (parameters.length) {
					sqlite3.bind_collection(stmt, [...parameters])
				}

				while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
					const values = sqlite3.row(stmt)
					const record: Record<string, unknown> = {}

					for (let index = 0; index < columns.length; index++) {
						record[columns[index]!] = values[index]
					}

					rows.push(record as Row)
				}
			}

			return rows
		},
		close,
		async [Symbol.asyncDispose]() {
			await close()
		},
	}
}
