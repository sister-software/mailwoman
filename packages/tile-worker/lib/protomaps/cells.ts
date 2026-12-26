// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Two-tier cell-partitioned PMTiles routing backed by `cells-manifest.json` in R2.
 *
 *   A cell-partitioned tileset stores zooms `0..=cell_zoom` in one overview archive
 *   and each high-zoom land cell in a content-addressed archive under `cells/`.
 *   Tilesets without a manifest resolve directly to `<tileSetName>.pmtiles`.
 */

import type { TileCoords, TileJSON } from "@mailwoman/cartographer"
import { ResourceError } from "@mailwoman/core/errors"

/**
 * Manifest written by `hrt build-cells` at `<pathPrefix>/<tileSetName>/cells-manifest.json`.
 */
interface CellTilesetManifest {
	schema_version: number
	cell_zoom: number
	min_zoom: number
	max_zoom: number
	tile_type: string
	overview: string
	bounds: [number, number, number, number]
	center: [number, number, number]
	vector_layers?: TileJSON["vector_layers"]
	name?: string
	description?: string
	version?: string
	attribution?: string
	cells: Readonly<Record<string, string>>
}

/**
 * Target PMTiles archive resolved from a two-tier cell manifest.
 */
interface ResolvedCellArchive {
	archiveName: string
	immutable: boolean
}

interface ManifestBucket {
	get(key: string): Promise<{ json(): Promise<unknown> } | null>
}

const MANIFEST_HIT_TTL_MS = 60_000
const MANIFEST_MISS_TTL_MS = 900_000

/**
 * Maximum number of tileset manifest entries retained per Worker isolate so random 404 probes stay bounded.
 */
const MANIFEST_CACHE_MAX_ENTRIES = 128

const manifestCache = new Map<string, { manifest: CellTilesetManifest | null; expiresAt: number }>()
const inFlightManifests = new Map<string, Promise<CellTilesetManifest | null>>()

function setCachedManifest(key: string, manifest: CellTilesetManifest | null, expiresAt: number): void {
	if (!manifestCache.has(key) && manifestCache.size >= MANIFEST_CACHE_MAX_ENTRIES) {
		const oldest = manifestCache.keys().next().value

		if (oldest != null) {
			manifestCache.delete(oldest)
		}
	}

	manifestCache.set(key, { manifest, expiresAt })
}

function stripPMTilesSuffix(path: string): string {
	return path.endsWith(".pmtiles") ? path.slice(0, -".pmtiles".length) : path
}

/**
 * Loads `<pathPrefix>/<tileSetName>/cells-manifest.json` from R2 with a bounded cache.
 *
 * Concurrent callers share one in-flight read per key.
 * Returns `null` when the tileset is a direct single-archive PMTiles file.
 */
export async function loadCellManifest(
	bucket: ManifestBucket,
	pathPrefix: string,
	tileSetName: string
): Promise<CellTilesetManifest | null> {
	const key = `${pathPrefix}/${tileSetName}/cells-manifest.json`
	const now = Date.now()
	const cached = manifestCache.get(key)

	if (cached != null && cached.expiresAt > now) {
		return cached.manifest
	}

	const pending = inFlightManifests.get(key)

	if (pending != null) {
		return pending
	}

	const load = (async (): Promise<CellTilesetManifest | null> => {
		const object = await bucket.get(key)

		if (object == null) {
			setCachedManifest(key, null, Date.now() + MANIFEST_MISS_TTL_MS)

			return null
		}

		const manifest = (await object.json()) as CellTilesetManifest

		setCachedManifest(key, manifest, Date.now() + MANIFEST_HIT_TTL_MS)

		return manifest
	})()

	inFlightManifests.set(key, load)

	try {
		return await load
	} finally {
		inFlightManifests.delete(key)
	}
}

/**
 * Resolves the PMTiles archive name for one `(z, x, y)` request against a cell manifest.
 *
 * Returns `null` when a high-zoom coordinate falls in an absent ocean or empty cell,
 * letting the caller answer 204 without an R2 archive read.
 */
export function resolveCellArchiveName(
	manifest: CellTilesetManifest,
	tileSetName: string,
	[zoom, x, y]: TileCoords
): ResolvedCellArchive | null {
	if (zoom < manifest.min_zoom) {
		throw ResourceError.from(400, `Zoom level ${zoom} is below the minimum level of ${manifest.min_zoom}`)
	}

	if (zoom > manifest.max_zoom) {
		throw ResourceError.from(404, `Zoom level ${zoom} is above the maximum level of ${manifest.max_zoom}`)
	}

	if (zoom <= manifest.cell_zoom) {
		return {
			archiveName: stripPMTilesSuffix(`${tileSetName}/${manifest.overview}`),
			immutable: false,
		}
	}

	const shift = zoom - manifest.cell_zoom
	const cellX = x >>> shift
	const cellY = y >>> shift
	const cellFile = manifest.cells[`${manifest.cell_zoom}/${cellX}/${cellY}`]

	if (cellFile == null) {
		return null
	}

	return {
		archiveName: stripPMTilesSuffix(`${tileSetName}/${cellFile}`),
		immutable: true,
	}
}

/**
 * Builds the TileJSON 3.0 document for a cell-partitioned tileset from its manifest.
 */
export function tileJSONFromCellManifest(
	manifest: CellTilesetManifest,
	tileSetName: string,
	origin = "https://tiles.mailwoman.post"
): TileJSON {
	const fileExtension = manifest.tile_type === "bin" ? "bin" : manifest.tile_type || "mvt"
	const base = origin.endsWith("/") ? origin.slice(0, -1) : origin

	return {
		tilejson: "3.0.0",
		name: manifest.name ?? tileSetName,
		description: manifest.description,
		attribution: manifest.attribution,
		scheme: "xyz",
		tiles: [`${base}/${tileSetName}/{z}/{x}/{y}.${fileExtension}`],
		version: manifest.version ?? "1.0.0",
		bounds: manifest.bounds,
		center: manifest.center,
		minzoom: manifest.min_zoom,
		maxzoom: manifest.max_zoom,
		vector_layers: manifest.vector_layers ?? [],
	}
}
