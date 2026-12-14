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
import { NatureLandcoverLayer } from "#base/trees"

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
const URBAN_PARK_LANDUSE_KINDS = [
	"park",
	"cemetery",
	"golf_course",
	"grass",
	"sand",
	"military",
	"naval_base",
	"airfield",
]

/**
 * Deep ocean background fill shown before tiles load at globe zoom.
 */
export const BackgroundLayer: LayerSpecification = {
	id: "background",
	type: "background",
	paint: {
		"background-color": OceanPalette.abyss,
	},
}

/**
 * Land polygon fill drawn above the coarse 1:110m underlay and beneath landcover fills.
 */
export const EarthFillLayer: LayerSpecification = {
	id: "earth",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "earth",
	filter: ["==", ["geometry-type"], "Polygon"],
	paint: {
		"fill-color": earthFillColor,
	},
}

/**
 * Generalized global landcover overview (z0–z8.5) that hands off to `NatureLandcoverLayer`.
 */
export const LandcoverOverviewLayer: LayerSpecification = {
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
}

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
 * Natural surface fills for braided gravel bars, volcanic scree, exposed rock, and mudflats.
 */
const NaturalSurfaceLanduseLayer: LayerSpecification = {
	id: "landuse_natural_surface",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "landuse",
	minzoom: 9,
	filter: ["in", ["get", "kind"], ["literal", ["shingle", "shoal", "scree", "bare_rock", "mud", "glacier"]]],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			"glacier",
			GuideMapPalette.glacier,
			["shingle", "shoal"],
			"#dbd6ca",
			["scree", "bare_rock"],
			"#dfd9cc",
			"mud",
			"#d3cec2",
			GuideMapPalette.barren,
		],
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.45, 12, 0.78, 15, 0.85],
	},
}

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
 * Unified z0–z11 albedo-only biome raster (`land-texture.v1.pmtiles`).
 *
 * Cross-fades to vector landcover over z11.5–z13.2 beneath hillshade and ocean fills.
 */
export const LandTextureLayer: LayerSpecification = {
	id: "land_texture",
	type: "raster",
	source: MailwomanLandTextureTileSetID,
	minzoom: 0,
	maxzoom: 14,
	paint: {
		"raster-opacity": ["interpolate", ["linear"], ["zoom"], 11.5, 1, 13.2, 0],
		"raster-resampling": "linear",
		"raster-fade-duration": 0,
	},
}

/**
 * Landcover and urban land-use polygon fills drawn beneath hillshade and ocean fills.
 *
 * `LandTextureLayer` and `NatureLandcoverLayer` sit below `landuse_commercial_area` and `landuse_park`.
 */
export const BelowOceanLanduseLayers: LayerSpecification[] = [
	LandTextureLayer,
	NatureLandcoverLayer,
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
				["in", ["get", "kind"], ["literal", ["military", "naval_base", "airfield"]]],
				GuideMapPalette.lawn,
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
		filter: ["in", ["get", "kind"], ["literal", ["allotments", "village_green", "playground"]]],
		paint: {
			"fill-color": GuideMapPalette.lawn,
			"fill-opacity": 0.7,
		},
	},
	{
		id: "landuse_hospital",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["==", ["get", "kind"], "hospital"],
		paint: { "fill-color": GuideMapPalette.paved },
	},
	{
		id: "landuse_industrial",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["==", ["get", "kind"], "industrial"],
		paint: { "fill-color": GuideMapPalette.railwayLand },
	},
	{
		id: "landuse_school",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["in", ["get", "kind"], ["literal", ["school", "university", "college"]]],
		paint: { "fill-color": GuideMapPalette.school },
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
		filter: ["==", ["get", "kind"], "zoo"],
		paint: { "fill-color": GuideMapPalette.lawn },
	},
	{
		id: "landuse_aerodrome",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["==", ["get", "kind"], "aerodrome"],
		paint: { "fill-color": GuideMapPalette.railwayLand },
	},
]

/**
 * Airport runway and taxiway surface polygons drawn after runway line strokes and before water.
 */
export const AirportLanduseLayer: LayerSpecification = {
	id: "landuse_runway",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "landuse",
	filter: ["in", ["get", "kind"], ["literal", ["runway", "taxiway"]]],
	paint: { "fill-color": GuideMapPalette.railwayLand },
}

/**
 * Pedestrian plazas, dams, and piers drawn above the ocean and inland water fills.
 */
export const AboveOceanLanduseLayers: LayerSpecification[] = [
	{
		id: "landuse_pedestrian",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["in", ["get", "kind"], ["literal", ["pedestrian", "dam"]]],
		paint: { "fill-color": GuideMapPalette.paved },
	},
	{
		id: "landuse_pier",
		type: "fill",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		filter: ["==", ["get", "kind"], "pier"],
		paint: { "fill-color": GuideMapPalette.railwayLand },
	},
]
