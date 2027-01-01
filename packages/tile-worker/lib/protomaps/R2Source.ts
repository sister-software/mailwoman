// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { TileArchiveProvider, TileCatalogEntry } from "@mailwoman/api/tiles/source"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import {
	ObjectByteEtagMismatchError,
	type ObjectByteHead,
	type ObjectByteRangeOptions,
	type ObjectByteRangeResult,
	type ObjectByteSource,
} from "@mailwoman/sdk/storage/object-byte-source"
import { EtagMismatch, type RangeResponse, type Source } from "pmtiles"

import { assertR2KeyMatch, assertR2ObjectBody } from "#storage"

export interface R2SourceConfig {
	bucket: R2Bucket
	pathPrefix: string
	tileSetName: string
}

/**
 * {@link ObjectByteSource} backed by one object in a Cloudflare R2 bucket.
 */
export class R2ByteSource implements ObjectByteSource {
	readonly key: string
	readonly #bucket: R2Bucket
	readonly #objectKey: string

	constructor(bucket: R2Bucket, objectKey: string, key = objectKey) {
		this.#bucket = bucket
		this.#objectKey = objectKey
		this.key = key
	}

	async head(): Promise<ObjectByteHead | null> {
		const meta = await this.#bucket.head(this.#objectKey)

		if (!meta) return null

		return {
			size: meta.size,
			etag: meta.etag,
			cacheControl: meta.httpMetadata?.cacheControl,
			expires: meta.httpMetadata?.cacheExpiry?.toISOString(),
		}
	}

	async readRange(
		offset: number,
		length: number,
		options?: ObjectByteRangeOptions
	): Promise<ObjectByteRangeResult | null> {
		const response = await this.#bucket.get(this.#objectKey, {
			range: { offset, length },
			...(options?.etag != null ? { onlyIf: { etagMatches: options.etag } } : {}),
		})

		if (!response) return null

		if (!("body" in response) || !response.body) {
			throw new ObjectByteEtagMismatchError(`ETag mismatch for ${this.#objectKey}`)
		}

		return {
			data: await response.arrayBuffer(),
			etag: response.etag,
			cacheControl: response.httpMetadata?.cacheControl,
			expires: response.httpMetadata?.cacheExpiry?.toISOString(),
		}
	}
}

/**
 * Default R2 tileset catalog advertised when `MAILWOMAN_TILES_CATALOG` is unset.
 */
export const DEFAULT_R2_TILE_CATALOG: readonly TileCatalogEntry[] = [
	{
		id: "planet.v4",
		title: "Mailwoman Planet Vector Tiles",
		description: "Global vector basemap tileset.",
		archiveName: "planet.v4",
	},
]

/**
 * Creates a portable {@link TileArchiveProvider} reading PMTiles and cell manifests from R2.
 */
export function createR2TileArchiveProvider(
	bucket: R2Bucket,
	pathPrefix: string,
	catalog: readonly TileCatalogEntry[] = DEFAULT_R2_TILE_CATALOG
): TileArchiveProvider {
	return {
		listCatalog: () => catalog,
		async openArchive(archiveName) {
			const objectKey = `${pathPrefix}/${archiveName}.pmtiles`

			return new R2ByteSource(bucket, objectKey, archiveName)
		},
		async readJSON(relativePath) {
			const object = await bucket.get(`${pathPrefix}/${relativePath}`)

			if (!object) return null

			return object.json()
		},
	}
}

/**
 * A PMTiles source that retrieves tiles from an R2 bucket.
 */
export class R2Source implements Source {
	protected bucket: R2Bucket
	protected tileSetName: string
	protected tileSetPath: string

	constructor({ bucket, tileSetName, pathPrefix }: R2SourceConfig) {
		if (!bucket) throw ResourceError.from(400, "Cannot create R2Source without a bucket")

		if (!tileSetName) throw ResourceError.from(400, "Cannot create R2Source without a tile set name")

		if (!pathPrefix) throw ResourceError.from(400, "Cannot create R2Source without a path prefix")

		this.bucket = bucket
		this.tileSetName = tileSetName
		this.tileSetPath = `${pathPrefix}/${this.tileSetName}.pmtiles`
	}

	getKey() {
		return this.tileSetName
	}

	async getBytes(offset: number, length: number, _signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
		const response = await this.bucket.get(this.tileSetPath, {
			range: { offset, length },
			onlyIf: { etagMatches: etag },
		})

		assertR2KeyMatch(response)
		assertR2ObjectBody(response, EtagMismatch as ErrorConstructor)

		return {
			data: await response.arrayBuffer(),
			etag: response.etag,
			cacheControl: response.httpMetadata?.cacheControl,
			expires: response.httpMetadata?.cacheExpiry?.toISOString(),
		}
	}
}
