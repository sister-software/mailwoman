// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { decompressPMTileBuffer } from "@mailwoman/api/tiles/compression"
import type { TileCoords, TileJSON } from "@mailwoman/cartographer"
import { ResourceError } from "@mailwoman/sdk/errors/schema"
import { type TileType, PMTiles, type RangeResponse, ResolvedValueCache } from "pmtiles"

import { TileTypeFileExtensionMap, TileTypeToContentType } from "#protomaps/files"
import { R2Source, type R2SourceConfig } from "#protomaps/R2Source"

export interface ReadTileParams {
	tileCoords: TileCoords
	tileType: TileType
}

export interface TileRangeResult extends RangeResponse {
	contentType: string
}

/**
 * Capacity of the shared PMTiles header and directory cache per Worker isolate.
 *
 * Holds headers and directories for six split planet archives plus overlays.
 */
const SHARED_RESOLVED_VALUE_CACHE_ENTRIES = 256

export class CloudflareWorkerPMTiles extends PMTiles {
	/**
	 * A shared cache for resolved PMTiles values.
	 *
	 * @singleton
	 */
	static readonly SharedResolvedValueCache = new ResolvedValueCache(
		SHARED_RESOLVED_VALUE_CACHE_ENTRIES,
		false,
		decompressPMTileBuffer
	)
	static from(sourceConfig: R2SourceConfig) {
		const source = new R2Source(sourceConfig)

		const pm = new CloudflareWorkerPMTiles(source, this.SharedResolvedValueCache, decompressPMTileBuffer)

		return pm
	}

	public async retrieveTile({ tileType, tileCoords }: ReadTileParams): Promise<TileRangeResult | null> {
		const header = await this.getHeader()

		if (header.tileType !== tileType)
			throw ResourceError.from(400, `Tile type mismatch: ${tileType} !== ${header.tileType}`)

		const [zoom, x, y] = tileCoords

		if (zoom < header.minZoom) {
			throw ResourceError.from(400, `Zoom level ${zoom} is below the minimum level of ${header.minZoom}`)
		}

		if (zoom > header.maxZoom) {
			throw ResourceError.from(404, `Zoom level ${zoom} is above the maximum level of ${header.maxZoom}`)
		}

		const range = await this.getZxy(zoom, x, y)

		if (!range) return null

		return {
			...range,
			contentType: TileTypeToContentType[header.tileType],
		}
	}

	/**
	 * Retrieve the TileJSON metadata for a tileset.
	 */
	public async retrieveTileJSON(tilesetName: string, origin = "https://tiles.mailwoman.post"): Promise<TileJSON> {
		const [header, rawMetadata] = await Promise.all([this.getHeader(), this.getMetadata()])

		const fileExtension = TileTypeFileExtensionMap.get(header.tileType)
		const base = origin.endsWith("/") ? origin.slice(0, -1) : origin
		const url = `${base}/${tilesetName}/{z}/{x}/{y}.${fileExtension}`

		const { vector_layers, name, description, version, attribution } = rawMetadata as TileJSON

		return {
			tilejson: "3.0.0",
			name,
			description,
			attribution,
			scheme: "xyz",
			tiles: [url],
			version,
			bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat],
			center: [header.centerLon, header.centerLat, header.centerZoom],
			minzoom: header.minZoom,
			maxzoom: header.maxZoom,
			vector_layers,
		}
	}
}
