// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { OceanPalette } from "#base/ocean"
import {
	GuideMapPalette,
	MailwomanBaseTileSetID,
	MailwomanCommercialTileSetID,
	MailwomanLandTextureTileSetID,
} from "#base/theme"
import { NatureLandcoverLayer, NatureLandcoverZ11Layer, NatureLandcoverZ12Layer } from "#base/trees"
import { withLayersToggle, withLayerToggle } from "#layer-toggles"

/**
 * The land fill color by zoom.
 *
 * Up to z8.5 the generalized land cover stops short of the coast, so the land fill takes lawn green there.
 * It fades to the ground color as the overview land cover fades out.
 */
const earthFillColor: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	5,
	GuideMapPalette.lawn,
	8.5,
	GuideMapPalette.ground,
]

/**
 * Urban and managed ground uses kept in `landuse_park` while WorldCover renders regional natural landcover.
 */
const URBAN_PARK_LANDUSE_KINDS = ["park", "cemetery", "golf_course", "grass", "sand"]

const LOCAL_LANDUSE_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 12, 0, 13.5, 0.85]

/**
 * Deep ocean background fill shown before tiles load at globe zoom.
 */
export const BackgroundLayer: LayerSpecification = withLayerToggle(
	{
		id: "background",
		type: "background",
		paint: {
			"background-color": OceanPalette.abyss,
		},
	},
	"canvas"
)

/**
 * Land polygon fill drawn above the coarse 1:110m underlay and beneath landcover fills.
 */
export const EarthFillLayer: LayerSpecification = withLayerToggle(
	{
		id: "earth",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "earth",
		filter: ["==", ["geometry-type"], "Polygon"],
		paint: {
			"fill-color": earthFillColor,
		},
	},
	"canvas"
)

/**
 * Generalized global landcover overview (z0–z8.5) that hands off to `NatureLandcoverLayer`.
 */
export const LandcoverOverviewLayer: LayerSpecification = withLayerToggle(
	{
		id: "landcover",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landcover",
		paint: {
			"fill-color": [
				"match",
				["get", "kind"],
				"grassland",
				GuideMapPalette.lawn,
				"barren",
				GuideMapPalette.ground,
				"urban_area",
				GuideMapPalette.ground,
				"farmland",
				"#e6efc4",
				"glacier",
				"#f4f7fb",
				"scrub",
				GuideMapPalette.lawn,
				GuideMapPalette.planted,
			],
			"fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 1, 7.5, 0.85, 8.5, 0],
		},
	},
	"land-use"
)

/**
 * Soft warm cream ground shading underlying clustered commercial corridors and retail areas.
 */
const CommercialAreaLayer: LayerSpecification = {
	id: "landuse_commercial_area",
	type: "fill",
	source: MailwomanCommercialTileSetID,
	"source-layer": "landuse",
	minzoom: 11,
	filter: ["==", ["get", "kind"], "commercial_area"],
	paint: {
		"fill-color": GuideMapPalette.commercialGround,
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12, 0.72, 15, 0.85],
	},
}

/**
 * Natural surface fills for shingle, scree, bare rock, playas, quarries, and snowfields.
 */
const NaturalSurfaceLanduseLayer: LayerSpecification = {
	id: "landuse_natural_surface",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "landuse",
	minzoom: 9,
	filter: [
		"in",
		["get", "kind"],
		["literal", ["shingle", "scree", "bare_rock", "glacier", "playa", "quarry", "winter_sports"]],
	],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			"glacier",
			GuideMapPalette.glacier,
			"winter_sports",
			"#edf2f7",
			"playa",
			"#f0ece0",
			"shingle",
			"#dbd6ca",
			["scree", "bare_rock"],
			"#dfd9cc",
			"quarry",
			"#dcd6c8",
			GuideMapPalette.barren,
		],
		"fill-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			9,
			0,
			9.6,
			["match", ["get", "kind"], "winter_sports", 0.3, 0.45],
			12,
			["match", ["get", "kind"], "winter_sports", 0.45, 0.78],
			15,
			["match", ["get", "kind"], "winter_sports", 0.5, 0.85],
		],
	},
}

/**
 * Topographic cliff rims and escarpments drawn from the `earth` source layer.
 */
export const EarthCliffLayer: LayerSpecification = withLayerToggle(
	{
		id: "earth_cliffs",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "earth",
		minzoom: 12,
		filter: ["==", ["get", "kind"], "cliff"],
		paint: {
			"line-color": "#8b8175",
			"line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.8, 15, 1.5],
			"line-dasharray": [4, 2],
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 0.78],
		},
	},
	"relief"
)

/**
 * Managed grounds, gardens, pitches, running tracks, and rice paddies drawn above parks.
 */
const GuideMapLanduseLayer: LayerSpecification = {
	id: "landuse_guide_map",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "landuse",
	filter: ["in", ["get", "kind"], ["literal", ["sports_centre", "stadium", "garden", "paddy", "pitch", "track"]]],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			["sports_centre", "stadium"],
			GuideMapPalette.sportsGround,
			"garden",
			GuideMapPalette.lawn,
			"paddy",
			GuideMapPalette.paddy,
			"pitch",
			GuideMapPalette.pitch,
			GuideMapPalette.track,
		],
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12, 1],
	},
	layout: {
		"fill-sort-key": ["match", ["get", "kind"], ["sports_centre", "stadium", "paddy", "garden"], 0, "track", 1, 2],
	},
}

/**
 * Style layer id of the z0–z11 biome raster drawn beneath hillshade and ocean fills.
 */
export const LAND_TEXTURE_LAYER_ID = "land_texture"

/**
 * Zoom opacity ramp fading the z0–z11 biome raster out into vector landcover over z10–z11.2.
 */
export const LAND_TEXTURE_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 10, 1, 11.2, 0]

/**
 * Unified z0–z11 albedo-only biome raster (`land-texture.v1.pmtiles`).
 *
 * Cross-fades to vector landcover over z10–z11.2 beneath hillshade and ocean fills.
 */
export const LandTextureLayer: LayerSpecification = withLayerToggle(
	{
		id: LAND_TEXTURE_LAYER_ID,
		type: "raster",
		source: MailwomanLandTextureTileSetID,
		minzoom: 0,
		maxzoom: 11.5,
		paint: {
			"raster-opacity": LAND_TEXTURE_OPACITY,
			"raster-resampling": "linear",
			"raster-fade-duration": 0,
		},
	},
	"biome-texture"
)

/**
 * Landcover and urban land-use polygon fills drawn beneath hillshade and ocean fills.
 *
 * `LandTextureLayer` and `NatureLandcoverLayer` sit below `landuse_commercial_area` and `landuse_park`.
 */
export const BelowOceanLanduseLayers: LayerSpecification[] = [
	LandTextureLayer,
	NatureLandcoverZ11Layer,
	NatureLandcoverZ12Layer,
	NatureLandcoverLayer,
	...withLayersToggle(
		[
			CommercialAreaLayer,
			{
				id: "landuse_park",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				filter: ["in", ["get", "kind"], ["literal", URBAN_PARK_LANDUSE_KINDS]],
				paint: {
					"fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 11, 1],
					"fill-color": [
						"case",
						["in", ["get", "kind"], ["literal", ["park", "cemetery", "golf_course", "grass"]]],
						GuideMapPalette.lawn,
						["==", ["get", "kind"], "sand"],
						GuideMapPalette.sand,
						GuideMapPalette.ground,
					],
				},
			},
			NaturalSurfaceLanduseLayer,
			GuideMapLanduseLayer,
			{
				id: "landuse_urban_green",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				minzoom: 12,
				filter: ["in", ["get", "kind"], ["literal", ["allotments", "village_green", "playground"]]],
				paint: {
					"fill-color": GuideMapPalette.lawn,
					"fill-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 13.5, 0.7],
				},
			},
			{
				id: "landuse_hospital",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				minzoom: 12,
				filter: ["==", ["get", "kind"], "hospital"],
				paint: {
					"fill-color": GuideMapPalette.paved,
					"fill-opacity": LOCAL_LANDUSE_OPACITY,
				},
			},
			{
				id: "landuse_industrial",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				minzoom: 12,
				filter: ["==", ["get", "kind"], "industrial"],
				paint: {
					"fill-color": GuideMapPalette.railwayLand,
					"fill-opacity": LOCAL_LANDUSE_OPACITY,
				},
			},
			{
				id: "landuse_school",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				minzoom: 12,
				filter: ["in", ["get", "kind"], ["literal", ["school", "university", "college"]]],
				paint: {
					"fill-color": GuideMapPalette.school,
					"fill-opacity": LOCAL_LANDUSE_OPACITY,
				},
			},
			{
				id: "landuse_beach",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				filter: ["==", ["get", "kind"], "beach"],
				paint: { "fill-color": GuideMapPalette.sand },
			},
			{
				id: "landuse_zoo",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				minzoom: 12,
				filter: ["==", ["get", "kind"], "zoo"],
				paint: {
					"fill-color": GuideMapPalette.lawn,
					"fill-opacity": LOCAL_LANDUSE_OPACITY,
				},
			},
			{
				id: "landuse_parking",
				type: "fill",
				source: MailwomanBaseTileSetID,
				"source-layer": "landuse",
				minzoom: 13,
				filter: ["==", ["get", "kind"], "parking"],
				paint: {
					"fill-color": GuideMapPalette.paved,
					"fill-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 14, 1],
				},
			},
		],
		"land-use"
	),
	withLayerToggle(
		{
			id: "landuse_aerodrome",
			type: "fill",
			source: MailwomanBaseTileSetID,
			"source-layer": "landuse",
			filter: ["==", ["get", "kind"], "aerodrome"],
			paint: { "fill-color": GuideMapPalette.railwayLand },
		},
		"airports"
	),
]

/**
 * Airport runway and taxiway surface polygons drawn after runway line strokes and before water.
 */
export const AirportLanduseLayer: LayerSpecification = withLayerToggle(
	{
		id: "landuse_runway",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["in", ["get", "kind"], ["literal", ["runway", "taxiway", "apron", "helipad"]]],
		paint: { "fill-color": GuideMapPalette.railwayLand },
	},
	"airports"
)

/**
 * Coastal tidal flats, pedestrian plazas, dams, and piers drawn above the ocean and inland water fills.
 */
export const AboveOceanLanduseLayers: LayerSpecification[] = withLayersToggle(
	[
		{
			id: "landuse_tidal_flat",
			type: "fill",
			source: MailwomanBaseTileSetID,
			"source-layer": "landuse",
			minzoom: 10,
			filter: ["in", ["get", "kind"], ["literal", ["shoal", "mud"]]],
			paint: {
				"fill-color": ["match", ["get", "kind"], "shoal", "#d7d4c8", "#cdc8bc"],
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0, 10.6, 0.35, 13, 0.62, 15, 0.72],
			},
		},
		{
			id: "landuse_pedestrian",
			type: "fill",
			source: MailwomanBaseTileSetID,
			"source-layer": "landuse",
			minzoom: 12,
			filter: ["in", ["get", "kind"], ["literal", ["pedestrian", "dam"]]],
			paint: {
				"fill-color": GuideMapPalette.paved,
				"fill-opacity": LOCAL_LANDUSE_OPACITY,
			},
		},
		{
			id: "landuse_pier",
			type: "fill",
			source: MailwomanBaseTileSetID,
			"source-layer": "landuse",
			minzoom: 12,
			filter: ["==", ["get", "kind"], "pier"],
			paint: {
				"fill-color": GuideMapPalette.railwayLand,
				"fill-opacity": LOCAL_LANDUSE_OPACITY,
			},
		},
	],
	"land-use"
)
