// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"

const subNationalBoundaryFilter: ExpressionSpecification = [
	"any",
	[">", ["coalesce", ["get", "kind_detail"], 0], 2],
	[
		"in",
		["get", "kind"],
		["literal", ["indigenous_land", "aboriginal_lands", "national_park", "protected_area", "nature_reserve"]],
	],
]

const boundaryBandColor: ExpressionSpecification = [
	"match",
	["get", "kind"],
	["indigenous_land", "aboriginal_lands"],
	"#7d6370",
	["national_park", "protected_area", "nature_reserve"],
	"#4d7c49",
	"county",
	"rgba(0, 0, 0, 0)",
	GuideMapPalette.boundaryBand,
]

const boundaryLineColor: ExpressionSpecification = [
	"match",
	["get", "kind"],
	["indigenous_land", "aboriginal_lands"],
	"#7a5f6d",
	["national_park", "protected_area", "nature_reserve"],
	"#4c7a48",
	"county",
	"#8a857e",
	GuideMapPalette.boundaryLine,
]

/**
 * Regional, municipal, park, and indigenous perimeters drawn beneath the ocean fill.
 */
export const SubNationalBoundaryLayers: LayerSpecification[] = [
	{
		id: "boundaries_band",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		filter: subNationalBoundaryFilter,
		paint: {
			"line-color": boundaryBandColor,
			"line-opacity": 0.18,
			"line-blur": 2,
			"line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 4, 15, 6],
		},
	},
	{
		id: "boundaries",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "boundaries",
		filter: subNationalBoundaryFilter,
		paint: {
			"line-color": boundaryLineColor,
			"line-opacity": ["match", ["get", "kind"], "county", 0.45, 0.85],
			"line-width": [
				"interpolate",
				["linear"],
				["zoom"],
				5,
				["match", ["get", "kind"], "county", 0.4, 0.6],
				12,
				["match", ["get", "kind"], "county", 0.75, 1.2],
				16,
				1.5,
			],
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
