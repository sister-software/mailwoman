// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	LayerSpecification,
	RasterDEMSourceSpecification,
	RasterSourceSpecification,
	VectorSourceSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { withLayerToggle } from "#layer-toggles"
import { LayerID } from "#styles/layers"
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

/**
 * Layer id for the z4 low-zoom multidirectional hillshade underlay.
 */
export const HillsZ4LayerID = LayerID(HillshadeTileSetID, "hills-z4")

/**
 * Layer id for the z5 low-zoom multidirectional hillshade underlay.
 */
export const HillsZ5LayerID = LayerID(HillshadeTileSetID, "hills-z5")

/**
 * Layer id for the primary multidirectional hillshade raster drawn beneath the ocean fill.
 */
export const HillsLayerID = LayerID(HillshadeTileSetID, "hills")

/**
 * Layer id for the secondary slope-weighted relief raster drawn directly above {@link HillsLayerID}.
 */
export const HillsSlopeLayerID = LayerID(HillshadeTileSetID, "hills-slope")

const MULTIDIRECTIONAL_HILLSHADE_BASE_PAINT = {
	"hillshade-method": "multidirectional" as const,
	"hillshade-illumination-anchor": "map" as const,
	"hillshade-illumination-direction": [315, 270, 20],
	"hillshade-illumination-altitude": [30, 30, 30],
	"hillshade-highlight-color": ["rgba(255, 252, 238, 0.62)", "rgba(252, 248, 236, 0.45)", "rgba(244, 248, 252, 0.35)"],
	"hillshade-shadow-color": ["rgba(48, 68, 86, 0.46)", "rgba(62, 78, 92, 0.34)", "rgba(72, 86, 98, 0.28)"],
}

/**
 * z4 Terrarium multidirectional hillshade underlay.
 *
 * Fades in from z3 to z3.45 and dissolves into z5 relief from z3.55 to z4.05.
 */
export const HillsZ4Layer: LayerSpecification = withLayerToggle(
	{
		id: HillsZ4LayerID,
		type: "hillshade",
		source: HillshadeCoarseZ4TileSetID,
		minzoom: 3,
		maxzoom: 4.1,
		paint: {
			...MULTIDIRECTIONAL_HILLSHADE_BASE_PAINT,
			"hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 3, 0, 3.45, 0.32, 3.55, 0.32, 4.05, 0],
		},
	},
	"relief"
)

/**
 * z5 Terrarium multidirectional hillshade underlay.
 *
 * Fades in from z3.55 to z4.05 and dissolves into z6+ relief from z4.5 to z5.05.
 */
export const HillsZ5Layer: LayerSpecification = withLayerToggle(
	{
		id: HillsZ5LayerID,
		type: "hillshade",
		source: HillshadeCoarseZ5TileSetID,
		minzoom: 3.55,
		maxzoom: 5.1,
		paint: {
			...MULTIDIRECTIONAL_HILLSHADE_BASE_PAINT,
			"hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 3.55, 0, 4.05, 0.38, 4.5, 0.42, 5.05, 0],
		},
	},
	"relief"
)

/**
 * Swiss-style multidirectional terrain hillshade drawn over land fills and beneath the ocean fill.
 */
export const HillsLayer: LayerSpecification = withLayerToggle(
	{
		id: HillsLayerID,
		type: "hillshade",
		source: HillshadeTileSetID,
		minzoom: 4.55,
		maxzoom: 16.5,
		paint: {
			...MULTIDIRECTIONAL_HILLSHADE_BASE_PAINT,
			"hillshade-exaggeration": [
				"interpolate",
				["linear"],
				["zoom"],
				4.55,
				0,
				5.05,
				0.46,
				6,
				0.52,
				9,
				0.58,
				12.5,
				0.48,
				14.5,
				0.28,
				16,
				0,
			],
		},
	},
	"relief"
)

/**
 * Slope-weighted secondary relief pass using MapLibre's `combined` shader.
 */
export const HillsSlopeLayer: LayerSpecification = withLayerToggle(
	{
		id: HillsSlopeLayerID,
		type: "hillshade",
		source: HillshadeTileSetID,
		minzoom: 6,
		maxzoom: 16,
		paint: {
			"hillshade-method": "combined",
			"hillshade-illumination-anchor": "map",
			"hillshade-illumination-direction": 315,
			"hillshade-illumination-altitude": 35,
			"hillshade-highlight-color": "rgba(255, 252, 242, 0.26)",
			"hillshade-shadow-color": "rgba(52, 68, 84, 0.28)",
			"hillshade-exaggeration": [
				"interpolate",
				["linear"],
				["zoom"],
				6,
				0,
				6.8,
				0.18,
				10,
				0.26,
				13,
				0.3,
				15,
				0.14,
				16,
				0,
			],
		},
	},
	"relief"
)

/**
 * Ordered hillshade relief band spanning z3 through z16.5.
 */
export const ReliefLayers: LayerSpecification[] = [HillsZ4Layer, HillsZ5Layer, HillsLayer, HillsSlopeLayer]
