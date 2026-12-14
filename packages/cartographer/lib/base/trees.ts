// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanBaseTileSetID, MailwomanNatureTileSetID, MailwomanTreesTileSetID } from "#base/theme"
import { LayerID } from "#styles/layers"

/**
 * Default opacity ramp for `NatureLandcoverLayer` when no biome raster (`land-texture.v1`) is active.
 */
export const NATURE_LANDCOVER_DEFAULT_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	7.5,
	0,
	8.5,
	0.58,
	12,
	0.62,
	15,
	0.66,
]

/**
 * Cross-fade opacity ramp for `NatureLandcoverLayer` when `LandTextureLayer` covers z0–z11.5.
 *
 * Keeps `layout.visibility: "visible"` so high-zoom tree staging always receives `landcover` polygons.
 */
export const NATURE_LANDCOVER_CROSSFADE_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	11.5,
	0,
	13.2,
	0.62,
	15,
	0.66,
]

/**
 * Colors of extruded trees.
 *
 * Broad-leaved crowns are a lighter green than needle-leaved ones, as on Japanese park maps.
 */
export const TreePalette = {
	trunk: "#8a6d55",
	crown: "#8fc46e",
	needleCrown: "#6ea65a",
} as const

const TreeLayerID = LayerID.bind(null, MailwomanBaseTileSetID)

/**
 * High-resolution landcover polygons (ESA WorldCover 10 m, zooms 8 to 13, overzoomed through z22).
 *
 * Reads the `landcover` source layer of a standalone `nature.pmtiles` archive
 * or a basemap built with `worldcover=`.
 *
 * Drawn beneath sports grounds, roads, water and ocean fills so woodland, scrub, wetland
 * and alpine terrain remain distinct from human settlements across mid- and street-level zooms.
 */
export const NatureLandcoverLayer: LayerSpecification = {
	id: "landcover_nature_detail",
	type: "fill",
	source: MailwomanNatureTileSetID,
	"source-layer": "landcover",
	minzoom: 7.5,
	filter: [
		"in",
		["get", "kind"],
		["literal", ["forest", "scrub", "grassland", "farmland", "barren", "glacier", "wetland", "mangrove"]],
	],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			"forest",
			GuideMapPalette.planted,
			"scrub",
			GuideMapPalette.scrub,
			"grassland",
			GuideMapPalette.lawn,
			"farmland",
			GuideMapPalette.paddy,
			"wetland",
			GuideMapPalette.wetland,
			"mangrove",
			GuideMapPalette.mangrove,
			"glacier",
			GuideMapPalette.glacier,
			GuideMapPalette.barren,
		],
		"fill-opacity": NATURE_LANDCOVER_DEFAULT_OPACITY,
	},
}

/**
 * Zero-opacity circle anchor that keeps `trees` vector tiles fetching when WebGL2
 * `InstancedTreesLayer` hides extruded `TreeLayers` via `visibility: "none"`.
 */
export const TreePointsAnchorLayer: LayerSpecification = {
	id: TreeLayerID("tree-points"),
	type: "circle",
	source: MailwomanTreesTileSetID,
	"source-layer": "trees",
	minzoom: 13.5,
	filter: ["in", ["get", "kind"], ["literal", ["tree", "chm_coverage"]]],
	paint: {
		"circle-radius": 1,
		"circle-opacity": 0,
	},
}

/**
 * Trees from a standalone `trees.pmtiles`, a combined `nature.pmtiles`, or a basemap build.
 *
 * Each tree is a trunk and a crown polygon with `min_height` and `height` in meters.
 * The tiles show them at z15, and the map overzooms them above that.
 *
 * They fade in over z15–16, where a crown first covers a few pixels.
 */
export const TreeLayers: LayerSpecification[] = [
	{
		id: TreeLayerID("tree-trunks"),
		type: "fill-extrusion",
		source: MailwomanTreesTileSetID,
		"source-layer": "trees",
		minzoom: 16,
		filter: ["==", ["get", "kind"], "trunk"],
		paint: {
			"fill-extrusion-color": TreePalette.trunk,
			"fill-extrusion-height": ["get", "height"],
			"fill-extrusion-base": ["get", "min_height"],
			"fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 16, 0, 16.5, 1],
		},
	},
	{
		id: TreeLayerID("tree-crowns"),
		type: "fill-extrusion",
		source: MailwomanTreesTileSetID,
		"source-layer": "trees",
		minzoom: 13.5,
		filter: ["==", ["get", "kind"], "crown"],
		paint: {
			"fill-extrusion-color": [
				"match",
				["get", "leaf_type"],
				"needleleaved",
				TreePalette.needleCrown,
				TreePalette.crown,
			],
			"fill-extrusion-height": ["get", "height"],
			"fill-extrusion-base": ["get", "min_height"],
			"fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 16, 0.9],
			// The gradient darkens the lower crown to represent shading under the leaves.
			"fill-extrusion-vertical-gradient": true,
		},
	},
]
