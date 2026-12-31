// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Storage-agnostic PMTiles reader over {@link ObjectByteSource} with split-cell manifest support.
 *
 * Works identically over Cloudflare R2, local Node file handles, HTTP Range servers, S3, and GCS.
 */

import { ObjectByteEtagMismatchError, type ObjectByteSource } from "@mailwoman/core/storage/object-byte-source"
import { EtagMismatch, PMTiles, type RangeResponse, ResolvedValueCache, type Source, TileType } from "pmtiles"

import { decompressPMTileBuffer } from "#tiles/compression"
import { MVT_MEDIA_TYPE, type TilesetSummary, type TileVectorLayer } from "#tiles/tms"

/**
 * Explicit tileset catalog entry registered by a deployment.
 */
export interface TileCatalogEntry {
	readonly id: string
	readonly title: string
	readonly description?: string
	readonly attribution?: string
	readonly license?: string
	readonly vintage?: string
	readonly archiveName?: string
}

/**
 * Two-tier cell-partitioned PMTiles manifest written at `<tileset>/cells-manifest.json`.
 */
export interface CellTilesetManifest {
	readonly schema_version: number
	readonly cell_zoom: number
	readonly min_zoom: number
	readonly max_zoom: number
	readonly tile_type: string
	readonly overview: string
	readonly bounds: readonly [number, number, number, number]
	readonly center: readonly [number, number, number]
	readonly vector_layers?: readonly TileVectorLayer[]
	readonly name?: string
	readonly description?: string
	readonly version?: string
	readonly attribution?: string
	readonly cells: Readonly<Record<string, string>>
}

/**
 * Backend contract supplying PMTiles archives and optional cell manifests to `@mailwoman/api/tiles`.
 */
export interface TileArchiveProvider {
	/**
	 * Enumerate every published tileset deterministically for `/tiles` and `/collections`.
	 */
	listCatalog(): readonly TileCatalogEntry[]
	/**
	 * Open an {@link ObjectByteSource} for `<archiveName>.pmtiles`, or return `null` when absent.
	 */
	openArchive(archiveName: string): Promise<ObjectByteSource | null>
	/**
	 * Optionally read a JSON document such as `<archiveName>/cells-manifest.json`.
	 */
	readJSON?(relativePath: string): Promise<unknown | null>
}

/**
 * Discriminated outcome of reading one tile coordinate.
 */
export type RetrievedTileResult =
	| {
			readonly kind: "tile"
			readonly data: ArrayBuffer
			readonly contentType: string
			readonly etag?: string
			readonly cacheControl?: string
			readonly expires?: string
			readonly attribution?: string
			readonly license?: string
			readonly vintage?: string
	  }
	| { readonly kind: "empty" }
	| { readonly kind: "not_found"; readonly detail: string }
	| { readonly kind: "out_of_bounds"; readonly detail: string }

/**
 * Adapts an {@link ObjectByteSource} to the `pmtiles` library's `Source` interface.
 */
export class PMTilesByteSourceAdapter implements Source {
	readonly #source: ObjectByteSource

	constructor(source: ObjectByteSource) {
		this.#source = source
	}

	getKey(): string {
		return this.#source.key
	}

	async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
		try {
			const result = await this.#source.readRange(offset, length, { signal, etag })

			if (result == null) {
				throw new Error(`Archive not found: ${this.#source.key}`)
			}

			return {
				data: result.data,
				etag: result.etag,
				cacheControl: result.cacheControl,
				expires: result.expires,
			}
		} catch (error) {
			if (error instanceof ObjectByteEtagMismatchError) {
				throw new EtagMismatch(error.message)
			}

			throw error
		}
	}
}

function mediaTypeForTileType(tileType: TileType): { mediaType: string; ext: string; dataType: "vector" | "map" } {
	switch (tileType) {
		case TileType.Mvt:
			return { mediaType: MVT_MEDIA_TYPE, ext: "mvt", dataType: "vector" }
		case TileType.Png:
			return { mediaType: "image/png", ext: "png", dataType: "map" }
		case TileType.Jpeg:
			return { mediaType: "image/jpeg", ext: "jpg", dataType: "map" }
		case TileType.Webp:
			return { mediaType: "image/webp", ext: "webp", dataType: "map" }
		case TileType.Avif:
			return { mediaType: "image/avif", ext: "avif", dataType: "map" }
		default:
			return { mediaType: MVT_MEDIA_TYPE, ext: "mvt", dataType: "vector" }
	}
}

function mediaTypeForManifestTileType(tileType: string): {
	mediaType: string
	ext: string
	dataType: "vector" | "map"
} {
	switch (tileType.toLowerCase()) {
		case "png":
			return { mediaType: "image/png", ext: "png", dataType: "map" }
		case "jpg":
		case "jpeg":
			return { mediaType: "image/jpeg", ext: "jpg", dataType: "map" }
		case "webp":
			return { mediaType: "image/webp", ext: "webp", dataType: "map" }
		case "avif":
			return { mediaType: "image/avif", ext: "avif", dataType: "map" }
		default:
			return { mediaType: MVT_MEDIA_TYPE, ext: "mvt", dataType: "vector" }
	}
}

function stripPMTilesSuffix(path: string): string {
	return path.endsWith(".pmtiles") ? path.slice(0, -".pmtiles".length) : path
}

const SHARED_CACHE_ENTRIES = 256
const MANIFEST_CACHE_MAX_ENTRIES = 128
const MANIFEST_HIT_TTL_MS = 60_000
const MANIFEST_MISS_TTL_MS = 900_000

/**
 * Portable PMTiles reader supporting single archives and two-tier cell manifests.
 */
export class PortableTileReader {
	readonly #provider: TileArchiveProvider
	readonly #valueCache = new ResolvedValueCache(SHARED_CACHE_ENTRIES, false, decompressPMTileBuffer)
	readonly #manifests = new Map<string, { manifest: CellTilesetManifest | null; expiresAt: number }>()

	constructor(provider: TileArchiveProvider) {
		this.#provider = provider
	}

	listCatalog(): readonly TileCatalogEntry[] {
		return this.#provider.listCatalog()
	}

	findCatalogEntry(collectionID: string): TileCatalogEntry | null {
		return this.#provider.listCatalog().find((entry) => entry.id === collectionID) ?? null
	}

	async #loadCellManifest(archiveName: string): Promise<CellTilesetManifest | null> {
		if (!this.#provider.readJSON) return null

		const now = Date.now()
		const cached = this.#manifests.get(archiveName)

		if (cached != null && cached.expiresAt > now) {
			return cached.manifest
		}

		const raw = await this.#provider.readJSON(`${archiveName}/cells-manifest.json`)
		const manifest = raw != null && typeof raw === "object" ? (raw as CellTilesetManifest) : null

		if (!this.#manifests.has(archiveName) && this.#manifests.size >= MANIFEST_CACHE_MAX_ENTRIES) {
			const oldest = this.#manifests.keys().next().value

			if (oldest != null) {
				this.#manifests.delete(oldest)
			}
		}

		this.#manifests.set(archiveName, {
			manifest,
			expiresAt: now + (manifest ? MANIFEST_HIT_TTL_MS : MANIFEST_MISS_TTL_MS),
		})

		return manifest
	}

	async #openPMTiles(archiveName: string): Promise<PMTiles | null> {
		const source = await this.#provider.openArchive(archiveName)

		if (!source) return null

		return new PMTiles(new PMTilesByteSourceAdapter(source), this.#valueCache, decompressPMTileBuffer)
	}

	/**
	 * Reads metadata for one registered tileset.
	 */
	async getTilesetSummary(collectionID: string): Promise<TilesetSummary | null> {
		const entry = this.findCatalogEntry(collectionID)

		if (!entry) return null

		const archiveName = entry.archiveName ?? entry.id
		const manifest = await this.#loadCellManifest(archiveName)

		if (manifest != null) {
			const format = mediaTypeForManifestTileType(manifest.tile_type)

			return {
				id: entry.id,
				title: entry.title || manifest.name || entry.id,
				description: entry.description ?? manifest.description,
				attribution: entry.attribution ?? manifest.attribution,
				license: entry.license,
				vintage: entry.vintage ?? manifest.version,
				version: manifest.version ?? "1.0.0",
				minZoom: manifest.min_zoom,
				maxZoom: manifest.max_zoom,
				bounds: manifest.bounds,
				center: manifest.center,
				dataType: format.dataType,
				mediaType: format.mediaType,
				fileExtension: format.ext,
				vectorLayers: manifest.vector_layers,
			}
		}

		const pm = await this.#openPMTiles(archiveName)

		if (!pm) return null

		const [header, rawMetadata] = await Promise.all([pm.getHeader(), pm.getMetadata()])
		const format = mediaTypeForTileType(header.tileType)

		const meta =
			rawMetadata != null && typeof rawMetadata === "object"
				? (rawMetadata as {
						name?: string
						description?: string
						attribution?: string
						version?: string
						vector_layers?: readonly TileVectorLayer[]
					})
				: {}

		return {
			id: entry.id,
			title: entry.title || meta.name || entry.id,
			description: entry.description ?? meta.description,
			attribution: entry.attribution ?? meta.attribution,
			license: entry.license,
			vintage: entry.vintage ?? meta.version,
			version: meta.version ?? "1.0.0",
			minZoom: header.minZoom,
			maxZoom: header.maxZoom,
			bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
			center: [header.centerLon, header.centerLat, header.centerZoom],
			dataType: format.dataType,
			mediaType: format.mediaType,
			fileExtension: format.ext,
			vectorLayers: meta.vector_layers,
		}
	}

	/**
	 * Reads one `(z, x, y)` tile, returning explicit `out_of_bounds` (404) or `empty` (204) outcomes.
	 */
	async getTile(collectionID: string, coords: { z: number; x: number; y: number }): Promise<RetrievedTileResult> {
		const entry = this.findCatalogEntry(collectionID)

		if (!entry) {
			return { kind: "not_found", detail: `No tileset collection has the id "${collectionID}"` }
		}

		const { z, x, y } = coords
		const maxIndex = 2 ** z

		if (x < 0 || y < 0 || x >= maxIndex || y >= maxIndex) {
			return {
				kind: "out_of_bounds",
				detail: `Tile coordinates (${z}/${y}/${x}) are outside WebMercatorQuad matrix limits`,
			}
		}

		const archiveName = entry.archiveName ?? entry.id
		const manifest = await this.#loadCellManifest(archiveName)
		let targetArchive = archiveName

		if (manifest != null) {
			if (z < manifest.min_zoom || z > manifest.max_zoom) {
				return {
					kind: "out_of_bounds",
					detail: `Tile matrix ${z} is outside tileset zoom range [${manifest.min_zoom}, ${manifest.max_zoom}]`,
				}
			}

			if (z <= manifest.cell_zoom) {
				targetArchive = stripPMTilesSuffix(`${archiveName}/${manifest.overview}`)
			} else {
				const shift = z - manifest.cell_zoom
				const cellX = x >>> shift
				const cellY = y >>> shift
				const cellFile = manifest.cells[`${manifest.cell_zoom}/${cellX}/${cellY}`]

				if (cellFile == null) {
					return { kind: "empty" }
				}

				targetArchive = stripPMTilesSuffix(`${archiveName}/${cellFile}`)
			}
		}

		const pm = await this.#openPMTiles(targetArchive)

		if (!pm) {
			return { kind: "not_found", detail: `Backing PMTiles archive "${targetArchive}" was not found` }
		}

		const header = await pm.getHeader()

		if (z < header.minZoom || z > header.maxZoom) {
			return {
				kind: "out_of_bounds",
				detail: `Tile matrix ${z} is outside tileset zoom range [${header.minZoom}, ${header.maxZoom}]`,
			}
		}

		const range = await pm.getZxy(z, x, y)

		if (!range) {
			return { kind: "empty" }
		}

		const format = mediaTypeForTileType(header.tileType)

		return {
			kind: "tile",
			data: range.data,
			contentType: format.mediaType,
			etag: range.etag,
			cacheControl: range.cacheControl,
			expires: range.expires,
			attribution: entry.attribution,
			license: entry.license,
			vintage: entry.vintage,
		}
	}
}
