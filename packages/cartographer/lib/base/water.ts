// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { MAP_FONT_MEDIUM } from "#styles/fonts"
import { LayerID } from "#styles/layers"

/**
 * Inland lake, river, and canal polygons drawn above the ocean fill and coast glow.
 */
export const InlandWaterFillLayer: LayerSpecification = {
	id: "water",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "water",
	filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "ocean"]],
	paint: {
		"fill-color": GuideMapPalette.water,
		"fill-opacity": ["case", ["==", ["get", "intermittent"], true], 0.48, 1],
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
 * Crisp edge stroke around inland water polygons.
 */
export const WaterOutlineLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "water-outline"),
	type: "line",
	source: MailwomanBaseTileSetID,
	"source-layer": "water",
	filter: [
		"all",
		["==", ["geometry-type"], "Polygon"],
		["in", ["get", "kind"], ["literal", ["water", "river", "lake", "other"]]],
	],
	paint: {
		"line-color": GuideMapPalette.waterEdge,
		"line-width": 1,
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
