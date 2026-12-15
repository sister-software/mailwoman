// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"

const regionBoundaryFilter: ExpressionSpecification = [
	"in",
	["get", "kind"],
	["literal", ["region", "macroregion", "unrecognized_region", "unrecognized_macroregion"]],
]

const countyBoundaryFilter: ExpressionSpecification = ["==", ["get", "kind"], "county"]

const protectedBoundaryFilter: ExpressionSpecification = [
	"in",
	["get", "kind"],
	["literal", ["indigenous_land", "aboriginal_lands", "national_park", "protected_area", "nature_reserve", "military"]],
]

const municipalBoundaryFilter: ExpressionSpecification = [
	"all",
	[">", ["coalesce", ["get", "kind_detail"], 0], 2],
	["!", regionBoundaryFilter],
	["!", countyBoundaryFilter],
	["!", protectedBoundaryFilter],
]

const protectedBandColor: ExpressionSpecification = [
	"match",
	["get", "kind"],
	["indigenous_land", "aboriginal_lands"],
	"#7d6370",
	"military",
	"#7a766e",
	"#4d7c49",
]

const protectedLineColor: ExpressionSpecification = [
	"match",
	["get", "kind"],
	["indigenous_land", "aboriginal_lands"],
	"#7a5f6d",
	"military",
	"#736f67",
	"#4c7a48",
]

/**
 * Regional, county, municipal, park, indigenous, and military perimeters drawn beneath the ocean fill.
 *
 * Municipal borders default to hidden (`visibility: "none"`) so dense township
 * lines do not clutter mid-zoom maps.
 */
export const SubNationalBoundaryLayers: LayerSpecification[] = [
	{
		id: "boundaries_region_band",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		filter: regionBoundaryFilter,
		paint: {
			"line-color": GuideMapPalette.boundaryBand,
			"line-opacity": 0.18,
			"line-blur": 2,
			"line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 4, 15, 6],
		},
	},
	{
		id: "boundaries_region",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		filter: regionBoundaryFilter,
		paint: {
			"line-color": GuideMapPalette.boundaryLine,
			"line-opacity": 0.85,
			"line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 12, 1.2, 16, 1.5],
			"line-dasharray": [6, 2, 1.5, 2],
		},
	},
	{
		id: "boundaries_county",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		minzoom: 7,
		filter: countyBoundaryFilter,
		paint: {
			"line-color": "#8a857e",
			"line-opacity": 0.45,
			"line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.45, 12, 0.75, 16, 1.1],
			"line-dasharray": [6, 2, 1.5, 2],
		},
	},
	{
		id: "boundaries_locality",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		minzoom: 9,
		filter: municipalBoundaryFilter,
		layout: {
			visibility: "none",
		},
		paint: {
			"line-color": GuideMapPalette.boundaryLine,
			"line-opacity": 0.65,
			"line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.55, 12, 0.9, 16, 1.2],
			"line-dasharray": [5, 2.5],
		},
	},
	{
		id: "boundaries_protected_band",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		filter: protectedBoundaryFilter,
		paint: {
			"line-color": protectedBandColor,
			"line-opacity": 0.18,
			"line-blur": 2,
			"line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 4, 15, 6],
		},
	},
	{
		id: "boundaries_protected",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		filter: protectedBoundaryFilter,
		paint: {
			"line-color": protectedLineColor,
			"line-opacity": 0.85,
			"line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 12, 1.2, 16, 1.5],
			"line-dasharray": [6, 2, 1.5, 2],
		},
	},
	{
		id: "boundaries_military",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "landuse",
		minzoom: 9,
		filter: ["in", ["get", "kind"], ["literal", ["military", "naval_base", "airfield"]]],
		paint: {
			"line-color": "#736f67",
			"line-opacity": 0.62,
			"line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.75, 12, 1.1, 16, 1.4],
			"line-dasharray": [6, 2, 1.5, 2],
		},
	},
]

/**
 * International borders drawn above the ocean fill.
 */
export const NationalBoundaryLayer: LayerSpecification = {
	id: "boundaries_country",
	type: "line",
	source: MailwomanBaseTileSetID,
	"source-layer": "boundaries",
	filter: ["<=", ["coalesce", ["get", "kind_detail"], 99], 2],
	paint: {
		"line-color": GuideMapPalette.boundaryLine,
		"line-width": 0.7,
		"line-dasharray": ["step", ["zoom"], ["literal", [2, 0]], 4, ["literal", [2, 1]]],
	},
}
