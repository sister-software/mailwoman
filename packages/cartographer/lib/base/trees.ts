// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import {
	GuideMapPalette,
	MailwomanBaseTileSetID,
	MailwomanNatureTileSetID,
	MailwomanNatureZ11TileSetID,
	MailwomanNatureZ12TileSetID,
	MailwomanTreesTileSetID,
} from "#base/theme"
import { withLayersToggle, withLayerToggle } from "#layer-toggles"
import { LayerID } from "#styles/layers"
import type { TileSetSourceID } from "#styles/sources"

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
 * Cross-fade opacity ramp for `NatureLandcoverLayer` when `LandTextureLayer` covers z0–z10.
 *
 * Keeps `layout.visibility: "visible"` so high-zoom tree staging always receives `landcover` polygons.
 */
export const NATURE_LANDCOVER_CROSSFADE_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	10,
	0,
	11.2,
	0.62,
	15,
	0.66,
]

/**
 * Opacity ramp for the z11 WorldCover underlay when `LandTextureLayer` is hidden.
 *
 * Matches {@link NATURE_LANDCOVER_DEFAULT_OPACITY} through z12, then dissolves into z12 detail.
 */
export const NATURE_LANDCOVER_Z11_DEFAULT_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	7.5,
	0,
	8.5,
	0.58,
	12,
	0.62,
	12.25,
	0.384,
	12.5,
	0,
]

/**
 * Opacity ramp for the z11 WorldCover underlay when `LandTextureLayer` covers z0–z10.
 *
 * Fades in over z10–z11.2, then dissolves into z12 detail over z12–z12.5 with constant combined alpha.
 */
export const NATURE_LANDCOVER_Z11_CROSSFADE_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	10,
	0,
	11.2,
	0.62,
	12,
	0.62,
	12.25,
	0.384,
	12.5,
	0,
]

/**
 * Opacity ramp for the z13 WorldCover detail layer when z11 and z12 underlays are mounted.
 */
export const NATURE_LANDCOVER_Z13_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	13,
	0,
	13.25,
	0.384,
	13.5,
	0.62,
	15,
	0.66,
]

const NATURE_LANDCOVER_FILTER: ExpressionSpecification = [
	"in",
	["get", "kind"],
	["literal", ["forest", "scrub", "grassland", "farmland", "barren", "glacier", "wetland", "mangrove"]],
]

const NATURE_LANDCOVER_FILL_COLOR: ExpressionSpecification = [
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
]

interface NatureLandcoverLayerSpec {
	readonly id: string
	readonly source: TileSetSourceID
	readonly minzoom: number
	readonly maxzoom?: number
	readonly opacity: ExpressionSpecification
}

function createNatureLandcoverLayer(spec: NatureLandcoverLayerSpec): LayerSpecification {
	return withLayerToggle(
		{
			id: spec.id,
			type: "fill",
			source: spec.source,
			"source-layer": "landcover",
			minzoom: spec.minzoom,
			...(spec.maxzoom != null ? { maxzoom: spec.maxzoom } : {}),
			filter: NATURE_LANDCOVER_FILTER,
			paint: {
				"fill-color": NATURE_LANDCOVER_FILL_COLOR,
				"fill-opacity": spec.opacity,
			},
		},
		"land-use"
	)
}

/**
 * Colors of extruded trees.
 */
export const TreePalette = {
	trunk: "#8a6d55",
	crown: "#8fc46e",
	needleCrown: "#6ea65a",
} as const

const TreeLayerID = LayerID.bind(null, MailwomanBaseTileSetID)

/**
 * z11 WorldCover landcover underlay dissolving into z12 detail over z12–z12.5.
 */
export const NatureLandcoverZ11Layer: LayerSpecification = createNatureLandcoverLayer({
	id: "landcover_nature_detail_z11",
	source: MailwomanNatureZ11TileSetID,
	minzoom: 7.5,
	maxzoom: 12.55,
	opacity: NATURE_LANDCOVER_Z11_DEFAULT_OPACITY,
})

/**
 * z12 WorldCover landcover underlay dissolving in over z12–z12.5 and out over z13–z13.5.
 */
export const NatureLandcoverZ12Layer: LayerSpecification = createNatureLandcoverLayer({
	id: "landcover_nature_detail_z12",
	source: MailwomanNatureZ12TileSetID,
	minzoom: 12,
	maxzoom: 13.55,
	opacity: ["interpolate", ["linear"], ["zoom"], 12, 0, 12.25, 0.384, 12.5, 0.62, 13, 0.62, 13.25, 0.384, 13.5, 0],
})

/**
 * High-resolution landcover polygons (ESA WorldCover 10 m, zooms 8 to 13, overzoomed through z22).
 */
export const NatureLandcoverLayer: LayerSpecification = createNatureLandcoverLayer({
	id: "landcover_nature_detail",
	source: MailwomanNatureTileSetID,
	minzoom: 7.5,
	opacity: NATURE_LANDCOVER_DEFAULT_OPACITY,
})

/**
 * Zero-opacity circle anchor that keeps `trees` vector tiles fetching when WebGL2
 * `InstancedTreesLayer` hides extruded `TreeLayers` via `visibility: "none"`.
 */
export const TreePointsAnchorLayer: LayerSpecification = withLayerToggle(
	{
		id: TreeLayerID("tree-points"),
		type: "circle",
		source: MailwomanTreesTileSetID,
		"source-layer": "trees",
		minzoom: 14.5,
		filter: ["in", ["get", "kind"], ["literal", ["tree", "chm_coverage"]]],
		paint: {
			"circle-radius": 1,
			"circle-opacity": 0,
		},
	},
	"trees"
)

/**
 * Trees from a standalone `trees.pmtiles`, a combined `nature.pmtiles`, or a basemap build.
 */
export const TreeLayers: LayerSpecification[] = withLayersToggle(
	[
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
			minzoom: 15,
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
				"fill-extrusion-vertical-gradient": true,
			},
		},
	],
	"trees"
)
