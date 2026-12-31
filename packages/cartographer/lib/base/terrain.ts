// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	RasterDEMSourceSpecification,
	RasterSourceSpecification,
	VectorSourceSpecification,
} from "@maplibre/maplibre-gl-style-spec"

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
 * The PMTiles archive name served by the tile worker for Earth's vector bathymetric contour lines.
 */
export const BATHYMETRY_CONTOURS_TILESET_NAME = "bathymetry-contours.v2"

/**
 * Vector source-layer name inside {@link BATHYMETRY_CONTOURS_TILESET_NAME}.
 */
export const BATHYMETRY_CONTOURS_SOURCE_LAYER = "isobaths"

/**
 * Shallowest zoom level in {@link BATHYMETRY_CONTOURS_TILESET_NAME}.
 */
export const BATHYMETRY_CONTOURS_MIN_ZOOM = 4

/**
 * Deepest native zoom level in {@link BATHYMETRY_CONTOURS_TILESET_NAME}.
 */
export const BATHYMETRY_CONTOURS_MAX_ZOOM = 10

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
 * Creates the vector tile source for smoothed ocean depth contour lines (isobaths).
 *
 * Tiles derive from NOAA ETOPO 2022 15s relief and cover z4 through z10.
 * MapLibre overzooms vector lines past z10 with sharp geometry.
 */
export function createBathymetryContoursSource(): VectorSourceSpecification {
	return {
		type: "vector",
		tiles: [`https://tiles.mailwoman.post/${BATHYMETRY_CONTOURS_TILESET_NAME}/{z}/{x}/{y}.mvt`],
		minzoom: BATHYMETRY_CONTOURS_MIN_ZOOM,
		maxzoom: BATHYMETRY_CONTOURS_MAX_ZOOM,
	}
}

/**
 * Identifier for the bathymetry source the ocean layers read.
 */
export const BathymetryTileSetID = TileSetSourceID("bathymetry")

/**
 * Identifier for the vector bathymetric contour source the ocean layers read.
 */
export const BathymetryContoursTileSetID = TileSetSourceID("bathymetry-contours")

/**
 * Identifier for the hillshade DEM tileset.
 */
export const HillshadeTileSetID = TileSetSourceID("hillshade")

/**
 * Identifier for the `maxzoom: 4` hillshade DEM clone.
 *
 * Holds z4 Terrarium relief steady across `3.5z` while z5 relief fades in.
 */
export const HillshadeCoarseZ4TileSetID = TileSetSourceID("hillshade-z4")

/**
 * Identifier for the `maxzoom: 5` hillshade DEM clone.
 *
 * Holds z5 Terrarium relief steady across `4.5z` while z6+ relief fades in.
 */
export const HillshadeCoarseZ5TileSetID = TileSetSourceID("hillshade-z5")

/**
 * Identifier for the 3D terrain mesh DEM tileset.
 *
 * Separate from {@link HillshadeTileSetID} so MapLibre avoids shared-source contention.
 * Both sources share the same edge-cached Terrarium tile URL.
 */
export const TerrainTileSetID = TileSetSourceID("terrain")
