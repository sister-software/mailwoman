// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tiles and TileJSON from the PMTiles archives in R2.
 *
 *   The tiger and provider routes serve the same archives under a longer tile set name,
 *   so they call the handlers here.
 */

import { parseTileCoordParams } from "@mailwoman/cartographer/tiles/coords"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { Context } from "hono"
import { TileType } from "pmtiles"

import { cacheResponse, type TileWorkerHono } from "#caching"
import { CloudflareWorkerPMTiles } from "#protomaps"
import { loadCellManifest, resolveCellArchiveName, tileJSONFromCellManifest } from "#protomaps/cells"
import { TileFileExtensionMap, type TileTypeFileExtension } from "#protomaps/files"

/**
 * A tile's last path segment, the row and the file extension, such as `12905.mvt`.
 */
const TILE_FILE = /^(\d+)\.([a-z0-9]+)$/

/**
 * The row and extension of a tile's last path segment, or null when the segment has another shape.
 */
export function parseTileFile(segment: string): { y: string; fileExtension: string } | null {
	const match = TILE_FILE.exec(segment)

	return match ? { y: match[1]!, fileExtension: match[2]! } : null
}

/**
 * The tile set a TileJSON path segment names, such as `planet.v4` for `planet.v4.json`.
 */
export function tileSetOfMetadataFile(segment: string): string {
	return segment.slice(0, -".json".length)
}

/**
 * Serves one tile of `tileSetName` at the request's `z`, `x` and tile file.
 *
 * A coordinate the archive holds no tile for answers 204.
 */
export async function serveTile(c: Context<TileWorkerHono>, tileSetName: string): Promise<Response> {
	const { z, x, tile } = c.req.param() as { z?: string; x?: string; tile?: string }
	const file = parseTileFile(tile ?? "")
	const tileCoords = file ? parseTileCoordParams({ z, x, y: file.y }) : null

	if (!file || !tileCoords) throw ResourceError.from(400, "Invalid tile coordinates")

	const manifest = await loadCellManifest(c.env.MAILWOMAN_TILES_BUCKET, c.env.PMTILES_PATH, tileSetName)
	let resolvedTileSetName = tileSetName

	if (manifest != null) {
		const target = resolveCellArchiveName(manifest, tileSetName, tileCoords)

		if (target == null) {
			const response = new Response(undefined, {
				status: 204,
				headers: { "Cache-Control": "public, max-age=86400" },
			})

			cacheResponse(c, response)

			return response
		}

		resolvedTileSetName = target.archiveName
	}

	const pm = CloudflareWorkerPMTiles.from({
		bucket: c.env.MAILWOMAN_TILES_BUCKET,
		pathPrefix: c.env.PMTILES_PATH,
		tileSetName: resolvedTileSetName,
	})

	const tileType = TileFileExtensionMap.get(file.fileExtension as TileTypeFileExtension) || TileType.Unknown
	const tileRange = await pm.retrieveTile({ tileCoords, tileType })

	if (!tileRange) {
		const response = new Response(undefined, {
			status: 204,
			headers: { "Cache-Control": "public, max-age=86400" },
		})

		cacheResponse(c, response)

		return response
	}

	const defaultCacheControl = "public, max-age=86400"

	const response = new Response(tileRange.data, {
		headers: [
			["Content-Type", tileRange.contentType],
			["Etag", tileRange.etag],
			["Cache-Control", tileRange.cacheControl || defaultCacheControl],
			["Expires", tileRange.expires],
		].filter((entry): entry is [string, string] => !!entry[1]),
	})

	cacheResponse(c, response)

	return response
}

/**
 * Serves the TileJSON metadata of `tileSetName`.
 * Clients read it before requesting tiles.
 */
export async function serveTileMetadata(c: Context<TileWorkerHono>, tileSetName: string): Promise<Response> {
	const manifest = await loadCellManifest(c.env.MAILWOMAN_TILES_BUCKET, c.env.PMTILES_PATH, tileSetName)
	const origin = c.env.MAILWOMAN_TILES_ORIGIN ?? "https://tiles.mailwoman.post"

	const tileMetadata =
		manifest != null
			? tileJSONFromCellManifest(manifest, tileSetName, origin)
			: await CloudflareWorkerPMTiles.from({
					bucket: c.env.MAILWOMAN_TILES_BUCKET,
					pathPrefix: c.env.PMTILES_PATH,
					tileSetName,
				}).retrieveTileJSON(tileSetName, origin)

	const response = new Response(stringifyJSON(tileMetadata), {
		headers: {
			"Content-Type": "application/json",
			"Cache-Control": "public, max-age=86400",
		},
		status: 200,
	})

	cacheResponse(c, response)

	return response
}
