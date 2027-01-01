// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Concrete Node.js local-disk implementation of {@link ObjectByteSource} for PMTiles,
 * SQLite range VFS, and local model-weight readers wired through `async-init` registries.
 */

import { open, stat } from "node:fs/promises"

import {
	ObjectByteEtagMismatchError,
	type ObjectByteHead,
	type ObjectByteRangeOptions,
	type ObjectByteRangeResult,
	type ObjectByteSource,
} from "@mailwoman/sdk/storage/object-byte-source"
import type { PathBuilderLike } from "path-ts"

/**
 * An {@link ObjectByteSource} backed by an open Node.js file handle with async disposal.
 */
export interface DiskByteSource extends ObjectByteSource {
	close(): Promise<void>
	[Symbol.asyncDispose](): Promise<void>
}

function buildFileEtag(size: number, mtimeMs: number): string {
	return `"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`
}

/**
 * Opens a local file as an {@link ObjectByteSource} supporting random-access `head` and `readRange`.
 * @public
 */
export function createDiskByteSource(filePath: PathBuilderLike, key?: string): DiskByteSource {
	const resolvedPath = filePath.toString()
	const sourceKey = key ?? resolvedPath
	let handlePromise: ReturnType<typeof open> | null = null

	const getHandle = () => {
		handlePromise ??= open(resolvedPath, "r")

		return handlePromise
	}

	const close = async (): Promise<void> => {
		const pending = handlePromise
		handlePromise = null

		if (pending) {
			const handle = await pending
			await handle.close()
		}
	}

	return {
		key: sourceKey,

		async head(signal?: AbortSignal): Promise<ObjectByteHead | null> {
			signal?.throwIfAborted()

			try {
				const info = await stat(resolvedPath)

				if (!info.isFile()) return null

				return {
					size: info.size,
					etag: buildFileEtag(info.size, info.mtimeMs),
				}
			} catch (error) {
				if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null

				throw error
			}
		},

		async readRange(
			offset: number,
			length: number,
			options?: ObjectByteRangeOptions
		): Promise<ObjectByteRangeResult | null> {
			options?.signal?.throwIfAborted()

			if (offset < 0 || length < 0) {
				throw new RangeError(`Invalid byte range: offset=${offset}, length=${length}`)
			}

			let info: Awaited<ReturnType<typeof stat>>

			try {
				info = await stat(resolvedPath)
			} catch (error) {
				if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null

				throw error
			}

			if (!info.isFile()) return null

			const etag = buildFileEtag(info.size, info.mtimeMs)

			if (options?.etag != null && options.etag !== etag) {
				throw new ObjectByteEtagMismatchError(`ETag mismatch for ${sourceKey}`)
			}

			if (offset >= info.size || length === 0) {
				return { data: new ArrayBuffer(0), etag }
			}

			const clampedLength = Math.min(length, info.size - offset)
			const buffer = new Uint8Array(clampedLength)
			const handle = await getHandle()
			const { bytesRead } = await handle.read(buffer, 0, clampedLength, offset)

			return {
				data: buffer.buffer.slice(0, bytesRead),
				etag,
			}
		},

		close,

		async [Symbol.asyncDispose](): Promise<void> {
			await close()
		},
	}
}
