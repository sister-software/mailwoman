// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	LayerSpecification,
	LineLayerSpecification,
	SymbolLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanDistrictsTileSetID } from "#base/theme"
import { MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"

/**
 * Subtle dashed outlines of sub-municipal urban districts (boroughs, Tokyo special wards,
 * macrohoods, and neighborhoods) from the `districts` vector layer.
 *
 * Drawn beneath the ocean fill so coastal land polygons stay crisp against water.
 */
export const DistrictBoundaryLayer: LineLayerSpecification = {
	id: "districts_boundary",
	type: "line",
	source: MailwomanDistrictsTileSetID,
	"source-layer": "districts",
	minzoom: 10,
	filter: [
		"all",
		["!=", ["get", "label"], true],
		["in", ["get", "kind"], ["literal", ["borough", "locality", "localadmin", "macrohood"]]],
	],
	paint: {
		"line-color": GuideMapPalette.districtBoundary,
		"line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.7, 13, 1.1, 15, 1.4],
		"line-dasharray": [4, 3],
		"line-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.45, 13, 0.65, 15, 0.5],
	},
}

/**
 * Interior labels for sub-municipal urban districts (`borough`, `locality`, `localadmin`,
 * `macrohood`, `neighborhood`, `microhood`) emitted by `hrt-profile::layers::districts`.
 */
export const DistrictLabelLayer: SymbolLayerSpecification = {
	id: "districts_label",
	type: "symbol",
	source: MailwomanDistrictsTileSetID,
	"source-layer": "districts",
	minzoom: 10,
	filter: ["==", ["get", "label"], true],
	layout: {
		"text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
		"text-font": [
			"match",
			["get", "kind"],
			["borough", "locality", "localadmin"],
			["literal", [MAP_FONT_MEDIUM]],
			["literal", [MAP_FONT_REGULAR]],
		],
		"text-size": [
			"interpolate",
			["linear"],
			["zoom"],
			10,
			["match", ["get", "kind"], ["borough", "locality", "localadmin"], 11, "macrohood", 10, 9.5],
			13,
			[
				"match",
				["get", "kind"],
				["borough", "locality", "localadmin"],
				13,
				"macrohood",
				11.5,
				"neighborhood",
				10.5,
				9.5,
			],
			15,
			[
				"match",
				["get", "kind"],
				["borough", "locality", "localadmin"],
				14,
				"macrohood",
				12.5,
				"neighborhood",
				11.5,
				10.5,
			],
		],
		"text-letter-spacing": [
			"match",
			["get", "kind"],
			["borough", "locality", "localadmin"],
			0.08,
			"macrohood",
			0.05,
			0.02,
		],
		"text-max-width": 8,
		"text-padding": 6,
	},
	paint: {
		"text-color": GuideMapPalette.districtLabel,
		"text-halo-color": GuideMapPalette.districtLabelHalo,
		"text-halo-width": 1.6,
		"text-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.85, 14, 0.95],
	},
}

/**
 * All style layers that render Overture sub-municipal `districts`.
 *
 * @public
 */
export const DistrictLayers: LayerSpecification[] = [DistrictBoundaryLayer, DistrictLabelLayer]
