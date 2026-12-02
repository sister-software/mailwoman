// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { RasterDEMSourceSpecification, RasterSourceSpecification } from "@maplibre/maplibre-gl-style-spec"

import { TileSetSourceID } from "#styles/sources"

/**
 * The PMTiles archive name served by the tile worker for Earth's ocean bathymetry.
 */
export const BATHYMETRY_TILESET_NAME = "bathymetry.v1"

/**
 * The deepest zoom level in {@link BATHYMETRY_TILESET_NAME}.
 *
 * At z9, Web Mercator tiles sample at about 306 m per pixel at the equator,
 * finer than ETOPO 2022's 15-arc-second (~463 m) native spacing.
 */
export const BATHYMETRY_MAX_ZOOM = 9

/**
 * Creates a raster DEM source specification for terrain data.
 *
 * The tile worker serves the AWS terrarium tiles from Cloudflare's edge cache.
 */
export function createTerrainDEMSource(): RasterDEMSourceSpecification {
	const terrainSource: RasterDEMSourceSpecification = {
		type: "raster-dem",
		encoding: "terrarium",
		tiles: ["https://tiles.mailwoman.post/terrain/terrarium/{z}/{x}/{y}.png"],
		tileSize: 256,
		maxzoom: 15,
	}

	return terrainSource
}

/**
 * Creates the pre-colored RGBA raster source the ocean depth layer reads.
 *
 * Tiles come from NOAA ETOPO 2022 15-arc-second relief resampled offline with cubic spline.
 * Offline color mapping eliminates MapLibre Terrarium byte-wrap artifacts under linear filtering.
 *
 * Pure-land tiles are omitted from the archive and return HTTP 204.
 * MapLibre overzooms z9 tiles smoothly at higher zooms.
 */
export function createBathymetrySource(): RasterSourceSpecification {
	return {
		type: "raster",
		tiles: [`https://tiles.mailwoman.post/${BATHYMETRY_TILESET_NAME}/{z}/{x}/{y}.png`],
		tileSize: 256,
		minzoom: 0,
		maxzoom: BATHYMETRY_MAX_ZOOM,
	}
}

/**
 * Identifier for the bathymetry source the ocean layers read.
 */
export const BathymetryTileSetID = TileSetSourceID("bathymetry")

/**
 * Identifier for the terrain tileset.
 */
export const HillshadeTileSetID = TileSetSourceID("hillshade")
