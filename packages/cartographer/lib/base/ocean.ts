// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { GeoJSONSourceSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import {
	BATHYMETRY_CONTOURS_MIN_ZOOM,
	BATHYMETRY_CONTOURS_SOURCE_LAYER,
	BathymetryContoursTileSetID,
	BathymetryTileSetID,
} from "#base/terrain"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { withLayerToggle } from "#layer-toggles"
import type { LookConfig } from "#look/types"
import { MAP_FONT_REGULAR } from "#styles/fonts"
import { LayerID } from "#styles/layers"
import { TileSetSourceID } from "#styles/sources"

const OceanLayerID = LayerID.bind(null, MailwomanBaseTileSetID)

/**
 * Identifier for the coarse land source drawn while basemap tiles load.
 */
export const LandUnderlayTileSetID = TileSetSourceID("land-underlay")

/**
 * The zoom at which the coarse land layer stops drawing.
 */
const LAND_UNDERLAY_MAX_ZOOM = 6

/**
 * Creates the coarse land source: Natural Earth's 1:110m land polygons, rounded to two decimal places.
 *
 * The file is 87 KB, so it arrives before the basemap tiles and the globe shows
 * its continents from the first frame.
 */
export function createLandUnderlaySource(): GeoJSONSourceSpecification {
	return { type: "geojson", data: "https://public.mailwoman.post/natural-earth/land-110m.json" }
}

/**
 * Colors of the sea by depth, from the shelf to the trenches.
 *
 * The sea is a tropical blue that darkens with depth, as water does when it is deep.
 */
export const OceanPalette = {
	/**
	 * The ocean fill: water over the continental shelf, down to about 100 m.
	 */
	shelf: GuideMapPalette.water,
	slope: "#5cc4f2",
	deep: "#35ace8",
	abyss: "#2396de",
	trench: "#1679c9",
	/**
	 * The color of the blurred line along the coast.
	 */
	coastGlow: "#d6f4fd",
} as const

/**
 * The depth below which the depth shading starts to darken the ocean fill, in meters.
 *
 * Depth shading draws over both ocean and land fills.
 * Depths shallower than this threshold stay transparent so land pixels remain untouched.
 */
const DEPTH_SHADING_START_M = -100

/**
 * One elevation-to-RGBA stop in the ocean depth ramp, ordered from deepest trench to shelf.
 */
export interface OceanDepthStop {
	readonly elevationM: number
	readonly rgba: readonly [red: number, green: number, blue: number, alpha: number]
}

/**
 * The RGBA stops shared between the offline bathymetry color-relief build and the ocean palette.
 *
 * The transparent shelf stop uses `OceanPalette.shelf` RGB `(143, 218, 247)` with zero alpha,
 * so bilinear and cubic interpolation toward transparency stays shelf blue without dark fringes.
 */
export const OCEAN_DEPTH_STOPS: readonly OceanDepthStop[] = [
	{ elevationM: -9000, rgba: [22, 121, 201, 255] },
	{ elevationM: -4000, rgba: [35, 150, 222, 255] },
	{ elevationM: -1500, rgba: [53, 172, 232, 255] },
	{ elevationM: -400, rgba: [92, 196, 242, 255] },
	{ elevationM: DEPTH_SHADING_START_M, rgba: [143, 218, 247, 0] },
] as const

/**
 * The land fill drawn under the basemap's land while its tiles load, at globe zoom.
 *
 * The basemap's land fill covers this layer once its tiles load.
 * At 1:110m the coast fills in bays such as Tokyo Bay, so the layer stops at globe scale.
 *
 * It is lawn green because at that scale the land cover over it is mostly vegetation.
 */
export const LandUnderlayLayers: LayerSpecification[] = [
	withLayerToggle(
		{
			id: OceanLayerID("land-underlay"),
			type: "fill",
			source: LandUnderlayTileSetID,
			maxzoom: LAND_UNDERLAY_MAX_ZOOM,
			paint: { "fill-color": GuideMapPalette.lawn },
		},
		"canvas"
	),
]

/**
 * Minimum zoom at which major isobath depth labels appear along contour lines.
 */
const ISOBATH_LABEL_MIN_ZOOM = 6

/**
 * Maximum zoom at which bathymetry isobaths and depth labels remain active.
 */
const ISOBATH_MAX_ZOOM = 14

/**
 * Builds ocean fill, bathymetry depth raster, and isobath contour layers parameterized by `LookConfig`.
 */
export function createOceanLayers(look?: LookConfig): LayerSpecification[] {
	const isobathIn = look?.transitions?.zoom?.isobathFadeIn
	const isobathOut = look?.transitions?.zoom?.isobathFadeOut
	const inStart = isobathIn ? isobathIn[0] : 4
	const inEnd = isobathIn ? Math.max(inStart + 0.1, isobathIn[1]) : 5.5
	const outStart = isobathOut ? Math.max(inEnd + 0.2, isobathOut[0]) : 12.5
	const outEnd = isobathOut ? Math.max(outStart + 0.1, isobathOut[1]) : ISOBATH_MAX_ZOOM
	const midZoom = Math.min(outStart - 0.1, Math.max(inEnd + 0.1, 8))

	return [
		withLayerToggle(
			{
				id: OceanLayerID("ocean-fill"),
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "water",
				filter: ["==", ["get", "kind"], "ocean"],
				paint: {
					"fill-color": OceanPalette.shelf,
				},
			},
			"canvas"
		),
		withLayerToggle(
			{
				id: OceanLayerID("ocean-depth"),
				type: "raster",
				source: BathymetryTileSetID,
				paint: {
					"raster-resampling": "linear",
					"raster-fade-duration": 200,
				},
			},
			"ocean-depth"
		),
		withLayerToggle(
			{
				id: OceanLayerID("ocean-isobaths"),
				type: "line",
				source: BathymetryContoursTileSetID,
				"source-layer": BATHYMETRY_CONTOURS_SOURCE_LAYER,
				minzoom: Math.min(BATHYMETRY_CONTOURS_MIN_ZOOM, inStart),
				maxzoom: outEnd,
				layout: {
					"line-join": "round",
					"line-cap": "round",
				},
				paint: {
					"line-color": [
						"interpolate",
						["linear"],
						["get", "depthM"],
						100,
						"rgba(22, 104, 174, 0.32)",
						1000,
						"rgba(14, 80, 148, 0.34)",
						4000,
						"rgba(196, 234, 252, 0.28)",
						10_000,
						"rgba(214, 244, 253, 0.38)",
					],
					"line-width": [
						"interpolate",
						["linear"],
						["zoom"],
						4,
						["case", ["==", ["get", "tier"], "major"], 0.7, 0.45],
						10,
						["case", ["==", ["get", "tier"], "major"], 1.15, 0.75],
						14,
						["case", ["==", ["get", "tier"], "major"], 1.4, 0.9],
					],
					"line-opacity": [
						"interpolate",
						["linear"],
						["zoom"],
						inStart,
						0,
						inEnd,
						0.85,
						midZoom,
						1,
						outStart,
						1,
						outEnd,
						0,
					],
				},
			},
			"ocean-depth"
		),
	]
}

/**
 * The ocean, drawn over the land layers.
 *
 * - `ocean-fill` is opaque, so a land-use polygon or boundary that runs out to sea is hidden under it.
 *   Marine reserves and city limits drawn in OSM over the water are two such cases.
 *   It stays `OceanPalette.shelf` at every zoom because `ocean-depth` is transparent above `-100 m`,
 *   letting shallow continental shelves read consistently from globe view through coastal zoom.
 * - `ocean-depth` darkens the fill with pre-colored RGBA tiles from NOAA ETOPO 2022 15s bathymetry.
 *   The shading stays a smooth gradient without relief shading, so the sea floor reads as water depth.
 * - `ocean-isobaths` draws smoothed vector contour lines over the depth raster from z4 upward.
 */
export const OceanLayers: LayerSpecification[] = createOceanLayers()

/**
 * Depth labels placed along major isobath contours (such as `200 m`, `1,000 m`, `4,000 m`).
 *
 * Ordered beneath `water_label_ocean` and undersea feature layers so sea and trench labels win collisions.
 */
export const OceanIsobathLabelLayers: LayerSpecification[] = [
	withLayerToggle(
		{
			id: OceanLayerID("ocean-isobath-labels"),
			type: "symbol",
			source: BathymetryContoursTileSetID,
			"source-layer": BATHYMETRY_CONTOURS_SOURCE_LAYER,
			minzoom: ISOBATH_LABEL_MIN_ZOOM,
			maxzoom: ISOBATH_MAX_ZOOM,
			filter: ["==", ["get", "tier"], "major"],
			layout: {
				"symbol-placement": "line",
				"symbol-spacing": 450,
				"text-field": ["concat", ["number-format", ["get", "depthM"], { locale: "en-US" }], " m"],
				"text-font": [MAP_FONT_REGULAR],
				"text-size": ["interpolate", ["linear"], ["zoom"], 6, 9, 10, 10.5, 14, 11.5],
				"text-max-angle": 25,
				"text-optional": true,
			},
			paint: {
				"text-color": "#e6f6fe",
				"text-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 7, 0.72, 12.5, 0.72, ISOBATH_MAX_ZOOM, 0],
				"text-halo-color": "rgba(18, 96, 166, 0.65)",
				"text-halo-width": 1.2,
			},
		},
		"ocean-depth"
	),
]

/**
 * Soft coastal glow drawn over the ocean fill from globe through regional zoom.
 *
 * Fades out over `z10..z12.5` so detailed shorelines and islets render with unoutlined edges.
 */
export const OceanCoastLayers: LayerSpecification[] = [
	withLayerToggle(
		{
			id: OceanLayerID("ocean-coast-glow"),
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			maxzoom: 12.5,
			filter: ["==", ["get", "kind"], "ocean"],
			layout: {
				"line-join": "round",
				"line-cap": "round",
			},
			paint: {
				"line-color": OceanPalette.coastGlow,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0, 5, 0.45, 10, 0.45, 12.5, 0],
				"line-width": ["interpolate", ["exponential", 1.5], ["zoom"], 4, 2, 10, 5],
				"line-blur": ["interpolate", ["exponential", 1.5], ["zoom"], 4, 2, 10, 4],
			},
		},
		"ocean-depth"
	),
]
