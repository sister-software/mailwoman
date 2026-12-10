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
export interface CellTilesetManifest {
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
export interface ResolvedCellArchive {
	archiveName: string
	immutable: boolean
}

const MANIFEST_CACHE_TTL_MS = 60_000

const manifestCache = new Map<string, { manifest: CellTilesetManifest | null; expiresAt: number }>()

/**
 * Clears the in-isolate manifest cache.
 * Tests call this between cases to avoid cross-test bleed.
 */
export function clearCellManifestCache(): void {
	manifestCache.clear()
}

function stripPMTilesSuffix(path: string): string {
	return path.endsWith(".pmtiles") ? path.slice(0, -".pmtiles".length) : path
}

/**
 * Loads `<pathPrefix>/<tileSetName>/cells-manifest.json` from R2 with a short isolate cache.
 *
 * Returns `null` when the tileset is a direct single-archive PMTiles file without a manifest.
 */
export async function loadCellManifest(
	bucket: R2Bucket,
	pathPrefix: string,
	tileSetName: string
): Promise<CellTilesetManifest | null> {
	const key = `${pathPrefix}/${tileSetName}/cells-manifest.json`
	const now = Date.now()
	const cached = manifestCache.get(key)

	if (cached != null && cached.expiresAt > now) {
		return cached.manifest
	}

	const object = await bucket.get(key)

	if (object == null) {
		manifestCache.set(key, { manifest: null, expiresAt: now + MANIFEST_CACHE_TTL_MS })

		return null
	}

	const manifest = (await object.json()) as CellTilesetManifest

	manifestCache.set(key, { manifest, expiresAt: now + MANIFEST_CACHE_TTL_MS })

	return manifest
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
export function tileJSONFromCellManifest(manifest: CellTilesetManifest, tileSetName: string): TileJSON {
	const fileExtension = manifest.tile_type === "bin" ? "bin" : manifest.tile_type || "mvt"

	return {
		tilejson: "3.0.0",
		name: manifest.name ?? tileSetName,
		description: manifest.description,
		attribution: manifest.attribution,
		scheme: "xyz",
		tiles: [`https://tiles.mailwoman.post/${tileSetName}/{z}/{x}/{y}.${fileExtension}`],
		version: manifest.version ?? "1.0.0",
		bounds: manifest.bounds,
		center: manifest.center,
		minzoom: manifest.min_zoom,
		maxzoom: manifest.max_zoom,
		vector_layers: manifest.vector_layers ?? [],
	}
}
