// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Local-disk PMTiles archive provider for Node servers.
 *
 * Holds persistent `FileHandle` instances over `@mailwoman/core/fs` and disposes them on shutdown.
 */

import type { TileArchiveProvider, TileCatalogEntry } from "@mailwoman/api/tiles/source"
import { type FileHandle, readLocalTextFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { open, pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import {
	ObjectByteEtagMismatchError,
	type ObjectByteHead,
	type ObjectByteRangeOptions,
	type ObjectByteRangeResult,
	type ObjectByteSource,
} from "@mailwoman/sdk/storage/object-byte-source"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import { type PathBuilder, type PathBuilderLike, resolvePathBuilder } from "path-ts"

const MAX_OPEN_HANDLES = 32

function isSafeRelativeArchivePath(relativePath: string): boolean {
	if (!relativePath || relativePath.startsWith("/") || relativePath.includes("\\")) return false

	const segments = relativePath.split("/")

	return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
}

/**
 * Persistent local-file {@link ObjectByteSource} backed by one read-only `FileHandle`.
 */
export class NodeFileByteSource implements ObjectByteSource, AsyncDisposable {
	readonly key: string
	readonly #handle: FileHandle
	readonly #size: number
	readonly #etag: string

	private constructor(key: string, handle: FileHandle, size: number, etag: string) {
		this.key = key
		this.#handle = handle
		this.#size = size
		this.#etag = etag
	}

	static async open(key: string, filePath: string): Promise<NodeFileByteSource> {
		const stats = await statPath(filePath)
		const handle = await open(filePath, "r")
		const etag = `"${stats.size}-${Math.trunc(stats.mtimeMs)}"`

		return new NodeFileByteSource(key, handle, stats.size, etag)
	}

	async head(): Promise<ObjectByteHead> {
		return { size: this.#size, etag: this.#etag }
	}

	async readRange(offset: number, length: number, options?: ObjectByteRangeOptions): Promise<ObjectByteRangeResult> {
		if (options?.etag != null && options.etag !== this.#etag) {
			throw new ObjectByteEtagMismatchError(`ETag mismatch for ${this.key}`)
		}

		const buffer = Buffer.alloc(length)
		const { bytesRead } = await this.#handle.read(buffer, 0, length, offset)

		return {
			data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead),
			etag: this.#etag,
		}
	}

	async [Symbol.asyncDispose](): Promise<void> {
		await this.#handle[Symbol.asyncDispose]()
	}
}

/**
 * Directory-backed {@link TileArchiveProvider} serving local `.pmtiles` files and cell-manifest folders.
 */
export class NodeFileTileSource implements TileArchiveProvider, AsyncDisposable {
	readonly #root: PathBuilder
	readonly #catalog: readonly TileCatalogEntry[]
	readonly #handles = new Map<string, NodeFileByteSource>()

	private constructor(root: PathBuilder, catalog: readonly TileCatalogEntry[]) {
		this.#root = root
		this.#catalog = catalog
	}

	/**
	 * Scans `directory` for `*.pmtiles` files and subdirectories containing `cells-manifest.json`.
	 */
	static async openDirectory(directory: PathBuilderLike): Promise<NodeFileTileSource> {
		const root = resolvePathBuilder(directory)
		const pmtilesFiles = await sortedGlob(root, "*.pmtiles")
		const manifestFiles = await sortedGlob(root, "*/cells-manifest.json")
		const seen = new Set<string>()
		const catalog: TileCatalogEntry[] = []

		for (const filePath of pmtilesFiles) {
			const base = filePath.split("/").pop() ?? ""

			if (!base.endsWith(".pmtiles")) continue

			const id = base.slice(0, -".pmtiles".length)

			if (!id || seen.has(id)) continue

			seen.add(id)
			catalog.push({ id, title: id, archiveName: id })
		}

		for (const manifestPath of manifestFiles) {
			const parts = manifestPath.split("/")
			const id = parts.at(-2) ?? ""

			if (!id || seen.has(id)) continue

			seen.add(id)
			catalog.push({ id, title: id, archiveName: id })
		}

		return new NodeFileTileSource(
			root,
			catalog.toSorted((a, b) => a.id.localeCompare(b.id))
		)
	}

	listCatalog(): readonly TileCatalogEntry[] {
		return this.#catalog
	}

	async openArchive(archiveName: string): Promise<ObjectByteSource | null> {
		if (!isSafeRelativeArchivePath(archiveName)) return null

		const existing = this.#handles.get(archiveName)

		if (existing) {
			this.#handles.delete(archiveName)
			this.#handles.set(archiveName, existing)

			return existing
		}

		const filePath = this.#root(`${archiveName}.pmtiles`).toString()

		if (!(await pathExists(filePath))) return null

		const opened = await NodeFileByteSource.open(archiveName, filePath)

		this.#handles.set(archiveName, opened)

		if (this.#handles.size > MAX_OPEN_HANDLES) {
			const oldestKey = this.#handles.keys().next().value

			if (oldestKey != null) {
				const oldest = this.#handles.get(oldestKey)

				this.#handles.delete(oldestKey)
				await oldest?.[Symbol.asyncDispose]()
			}
		}

		return opened
	}

	async readJSON(relativePath: string): Promise<unknown | null> {
		if (!isSafeRelativeArchivePath(relativePath)) return null

		const fullPath = this.#root(relativePath).toString()

		if (!(await pathExists(fullPath))) return null

		return tryParsingJSON(await readLocalTextFile(fullPath))
	}

	async [Symbol.asyncDispose](): Promise<void> {
		const openHandles = [...this.#handles.values()]

		this.#handles.clear()

		await Promise.all(openHandles.map((handle) => handle[Symbol.asyncDispose]()))
	}
}
