// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	LayerSpecification,
	LineLayerSpecification,
	SymbolLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanDistrictsTileSetID } from "#base/theme"
import { withLayerToggle } from "#layer-toggles"
import { MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"

/**
 * Subtle dashed outlines of sub-municipal urban districts (boroughs, Tokyo special wards,
 * macrohoods, and neighborhoods) from the `districts` vector layer.
 *
 * Drawn beneath the ocean fill so coastal land polygons stay crisp against water.
 */
export const DistrictBoundaryLayer: LineLayerSpecification = withLayerToggle(
	{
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
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0, 10.6, 0.45, 13, 0.65, 15, 0.5],
		},
	},
	"district-borders"
)

/**
 * Interior labels for sub-municipal districts from `hrt-profile::layers::districts`.
 *
 * Excludes `kind = "locality"` so cities and towns never duplicate `places_locality`.
 */
export const DistrictLabelLayer: SymbolLayerSpecification = withLayerToggle(
	{
		id: "districts_label",
		type: "symbol",
		source: MailwomanDistrictsTileSetID,
		"source-layer": "districts",
		minzoom: 10,
		filter: ["all", ["==", ["get", "label"], true], ["!=", ["get", "kind"], "locality"]],
		layout: {
			"text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
			"text-font": [
				"match",
				["get", "kind"],
				["borough", "localadmin", "macrohood"],
				["literal", [MAP_FONT_MEDIUM]],
				["literal", [MAP_FONT_REGULAR]],
			],
			"text-transform": ["match", ["get", "kind"], ["borough", "localadmin", "macrohood"], "uppercase", "none"],
			"text-size": [
				"interpolate",
				["linear"],
				["zoom"],
				10,
				["match", ["get", "kind"], ["borough", "localadmin"], 12.5, "macrohood", 11.5, 10.5],
				13,
				["match", ["get", "kind"], ["borough", "localadmin"], 14.5, "macrohood", 13, "neighborhood", 12, 11],
				15,
				["match", ["get", "kind"], ["borough", "localadmin"], 16, "macrohood", 14, "neighborhood", 13, 11.5],
			],
			"text-letter-spacing": ["match", ["get", "kind"], ["borough", "localadmin"], 0.1, "macrohood", 0.07, 0.03],
			"text-max-width": 8,
			"text-padding": 6,
		},
		paint: {
			"text-color": "#6b5563",
			"text-halo-color": "rgba(255, 255, 255, 0.9)",
			"text-halo-width": 2.1,
			"text-halo-blur": 0.25,
			"text-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0, 10.6, 1],
		},
	},
	"districts"
)

/**
 * All style layers that render Overture sub-municipal `districts`.
 *
 * @public
 */
export const DistrictLayers: LayerSpecification[] = [DistrictBoundaryLayer, DistrictLabelLayer]
