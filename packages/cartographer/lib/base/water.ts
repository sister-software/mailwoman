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
	},
}

/**
 * Linear streams and rivers, with intermittent waterways drawn at reduced opacity.
 */
export const WaterLineLayers: LayerSpecification[] = [
	{
		id: "water_stream",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 14,
		filter: ["==", ["get", "kind"], "stream"],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": 0.5,
			"line-opacity": ["case", ["==", ["get", "intermittent"], true], 0.52, 1],
		},
	},
	{
		id: "water_river",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 9,
		filter: ["==", ["get", "kind"], "river"],
		paint: {
			"line-color": GuideMapPalette.water,
			"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 1, 18, 12],
			"line-opacity": ["case", ["==", ["get", "intermittent"], true], 0.52, 1],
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
	minzoom: 11,
	filter: ["==", ["get", "kind"], "ferry"],
	paint: {
		"line-color": GuideMapPalette.ferry,
		"line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 16, 1.75],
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
	minzoom: 11,
	filter: ["==", ["get", "kind"], "ferry"],
	layout: {
		"symbol-placement": "line",
		"symbol-spacing": 18,
		"text-field": "—",
		"text-font": [MAP_FONT_MEDIUM],
		"text-size": ["interpolate", ["linear"], ["zoom"], 11, 8, 16, 11],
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
