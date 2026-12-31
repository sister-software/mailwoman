// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import {
	GuideMapPalette,
	MailwomanBaseCoarseTileSetID,
	MailwomanBaseGlobeTileSetID,
	MailwomanBaseTileSetID,
} from "#base/theme"
import { MAP_FONT_MEDIUM } from "#styles/fonts"
import { LayerID } from "#styles/layers"

/**
 * Zoom where z1 Natural Earth super-lakes enter the geography tiles.
 */
export const INLAND_WATER_GLOBE_MIN_ZOOM = 1

/**
 * Zoom where z1 Natural Earth super-lakes reach full opacity.
 */
export const INLAND_WATER_GLOBE_FULL_ZOOM = 1.6

/**
 * Zoom where regional Natural Earth lakes replace z1 super-lakes in geography tiles.
 */
export const INLAND_WATER_REGIONAL_MIN_ZOOM = 2

/**
 * Zoom where z2–z5 regional Natural Earth lakes reach full opacity.
 */
export const INLAND_WATER_REGIONAL_FULL_ZOOM = 2.6

/**
 * Zoom where the z1 Natural Earth lake underlay finishes fading out beneath regional lakes.
 */
export const INLAND_WATER_GLOBE_MAX_ZOOM = 2.75

/**
 * Zoom where OSM inland water polygons replace Natural Earth coarse lakes in geography tiles.
 */
export const INLAND_WATER_DETAIL_MIN_ZOOM = 6

/**
 * Zoom where detailed OSM inland water polygons and shorelines reach full opacity.
 */
export const INLAND_WATER_DETAIL_FULL_ZOOM = 6.6

/**
 * Zoom where the z5 Natural Earth lake underlay finishes fading out beneath full-opacity OSM water.
 */
export const INLAND_WATER_COARSE_MAX_ZOOM = 6.75

/**
 * z1 Natural Earth super-lake underlay overzoomed across the z2 tile switch.
 *
 * Continental lakes stay opaque while regional lakes fade in over `2.0z..2.6z`.
 */
export const InlandWaterGlobeFillLayer: LayerSpecification = {
	id: "water_globe",
	type: "fill",
	source: MailwomanBaseGlobeTileSetID,
	"source-layer": "water",
	minzoom: INLAND_WATER_GLOBE_MIN_ZOOM,
	maxzoom: INLAND_WATER_GLOBE_MAX_ZOOM,
	filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "ocean"]],
	paint: {
		"fill-color": GuideMapPalette.water,
		"fill-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			INLAND_WATER_GLOBE_MIN_ZOOM,
			0,
			INLAND_WATER_GLOBE_FULL_ZOOM,
			["case", ["==", ["get", "intermittent"], true], 0.48, 1],
			2.55,
			["case", ["==", ["get", "intermittent"], true], 0.48, 1],
			INLAND_WATER_GLOBE_MAX_ZOOM,
			0,
		],
	},
}

/**
 * z2–z5 Natural Earth lake underlay that fades in over `2.0z..2.6z` and stays opaque across
 * the z6 tile switch while newly appearing OSM lakes and reservoirs fade in over `6.0z..6.6z`.
 */
export const InlandWaterCoarseFillLayer: LayerSpecification = {
	id: "water_coarse",
	type: "fill",
	source: MailwomanBaseCoarseTileSetID,
	"source-layer": "water",
	minzoom: INLAND_WATER_REGIONAL_MIN_ZOOM,
	maxzoom: INLAND_WATER_COARSE_MAX_ZOOM,
	filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "ocean"]],
	paint: {
		"fill-color": GuideMapPalette.water,
		"fill-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			INLAND_WATER_REGIONAL_MIN_ZOOM,
			0,
			INLAND_WATER_REGIONAL_FULL_ZOOM,
			["case", ["==", ["get", "intermittent"], true], 0.48, 1],
			6.55,
			["case", ["==", ["get", "intermittent"], true], 0.48, 1],
			INLAND_WATER_COARSE_MAX_ZOOM,
			0,
		],
	},
}

/**
 * Inland lake, river, and canal polygons drawn above the ocean fill and coast glow.
 *
 * Starts at `z6` with a quick opacity fade-in (`6.0z..6.6z`) so OSM lakes and reservoirs
 * that enter the vector tiles at z6 fade in rather than popping on at `~5.95z`.
 */
export const InlandWaterFillLayer: LayerSpecification = {
	id: "water",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "water",
	minzoom: INLAND_WATER_DETAIL_MIN_ZOOM,
	filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "ocean"]],
	paint: {
		"fill-color": GuideMapPalette.water,
		"fill-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			INLAND_WATER_DETAIL_MIN_ZOOM,
			0,
			INLAND_WATER_DETAIL_FULL_ZOOM,
			["case", ["==", ["get", "intermittent"], true], 0.48, 1],
		],
	},
}

/**
 * Linear streams, rivers, canals, weirs, and rapids, with intermittent channels drawn dashed.
 */
export const WaterLineLayers: LayerSpecification[] = [
	{
		id: "water_stream",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 13,
		filter: ["all", ["==", ["get", "kind"], "stream"], ["!=", ["get", "intermittent"], true]],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.55, 16, 1.1],
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 1],
		},
	},
	{
		id: "water_stream_intermittent",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 13,
		filter: ["all", ["==", ["get", "kind"], "stream"], ["==", ["get", "intermittent"], true]],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.55, 16, 1],
			"line-dasharray": [4, 3],
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 0.65],
		},
	},
	{
		id: "water_canal",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 9,
		filter: ["==", ["get", "kind"], "canal"],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0.6, 12, 1.4, 18, 9],
			"line-opacity": [
				"interpolate",
				["linear"],
				["zoom"],
				9,
				0,
				9.6,
				["case", ["==", ["get", "intermittent"], true], 0.55, 1],
			],
		},
	},
	{
		id: "water_river",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 9,
		filter: ["all", ["==", ["get", "kind"], "river"], ["!=", ["get", "intermittent"], true]],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 1, 18, 12],
		},
	},
	{
		id: "water_river_intermittent",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 9,
		filter: ["all", ["==", ["get", "kind"], "river"], ["==", ["get", "intermittent"], true]],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 0.9, 18, 9],
			"line-dasharray": [5, 3],
			"line-opacity": 0.62,
		},
	},
	{
		id: "water_weir_rapids",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 13,
		filter: ["in", ["get", "kind"], ["literal", ["weir", "rapids"]]],
		paint: {
			"line-color": ["match", ["get", "kind"], "weir", "#6f8699", "#e6f5fc"],
			"line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.1, 16, 2],
			"line-dasharray": [2, 2],
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 1],
		},
	},
]

/**
 * Crisp edge stroke around z1 Natural Earth super-lakes.
 *
 * Crossfades out as z2 regional shorelines fade in over `2.0z..2.6z`.
 */
export const WaterGlobeOutlineLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "water-outline-globe"),
	type: "line",
	source: MailwomanBaseGlobeTileSetID,
	"source-layer": "water",
	minzoom: INLAND_WATER_GLOBE_MIN_ZOOM,
	maxzoom: INLAND_WATER_GLOBE_MAX_ZOOM,
	filter: [
		"all",
		["==", ["geometry-type"], "Polygon"],
		["in", ["get", "kind"], ["literal", ["water", "river", "lake", "other"]]],
	],
	paint: {
		"line-color": GuideMapPalette.waterEdge,
		"line-width": 1,
		"line-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			INLAND_WATER_GLOBE_MIN_ZOOM,
			0,
			INLAND_WATER_GLOBE_FULL_ZOOM,
			1,
			2.2,
			1,
			INLAND_WATER_REGIONAL_FULL_ZOOM,
			0,
		],
	},
}

/**
 * Crisp edge stroke around z2–z5 Natural Earth lakes.
 *
 * Fades in over `2.0z..2.6z` and crossfades out as z6+ OSM shorelines fade in.
 */
export const WaterCoarseOutlineLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "water-outline-coarse"),
	type: "line",
	source: MailwomanBaseCoarseTileSetID,
	"source-layer": "water",
	minzoom: INLAND_WATER_REGIONAL_MIN_ZOOM,
	maxzoom: INLAND_WATER_COARSE_MAX_ZOOM,
	filter: [
		"all",
		["==", ["geometry-type"], "Polygon"],
		["in", ["get", "kind"], ["literal", ["water", "river", "lake", "other"]]],
	],
	paint: {
		"line-color": GuideMapPalette.waterEdge,
		"line-width": 1,
		"line-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			INLAND_WATER_REGIONAL_MIN_ZOOM,
			0,
			INLAND_WATER_REGIONAL_FULL_ZOOM,
			1,
			6.2,
			1,
			INLAND_WATER_DETAIL_FULL_ZOOM,
			0,
		],
	},
}

/**
 * Crisp edge stroke around inland water polygons, matching {@link InlandWaterFillLayer}'s z6 fade-in.
 */
export const WaterOutlineLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "water-outline"),
	type: "line",
	source: MailwomanBaseTileSetID,
	"source-layer": "water",
	minzoom: INLAND_WATER_DETAIL_MIN_ZOOM,
	filter: [
		"all",
		["==", ["geometry-type"], "Polygon"],
		["in", ["get", "kind"], ["literal", ["water", "river", "lake", "other"]]],
	],
	paint: {
		"line-color": GuideMapPalette.waterEdge,
		"line-width": 1,
		"line-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			INLAND_WATER_DETAIL_MIN_ZOOM,
			0,
			INLAND_WATER_DETAIL_FULL_ZOOM,
			1,
		],
	},
}

/**
 * Ferry routes drawn as a subtle solid guide line over water.
 */
export const FerryLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "ferry"),
	type: "line",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 8,
	filter: ["==", ["get", "kind"], "ferry"],
	paint: {
		"line-color": GuideMapPalette.ferry,
		"line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.85, 11, 1, 16, 1.75],
		"line-opacity": 0.28,
	},
}

/**
 * Evenly spaced line-placed ferry dashes drawn above water without zoom-crossfaded flicker.
 */
export const FerryDashesLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "ferry-dashes"),
	type: "symbol",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 8,
	filter: ["==", ["get", "kind"], "ferry"],
	layout: {
		"symbol-placement": "line",
		"symbol-spacing": 18,
		"text-field": "—",
		"text-font": [MAP_FONT_MEDIUM],
		"text-size": ["interpolate", ["linear"], ["zoom"], 8, 7, 11, 8, 16, 11],
		"text-keep-upright": false,
		"text-rotation-alignment": "map",
		"text-allow-overlap": true,
		"text-ignore-placement": true,
	},
	paint: {
		"text-color": GuideMapPalette.ferry,
		"text-opacity": 0.82,
	},
}
