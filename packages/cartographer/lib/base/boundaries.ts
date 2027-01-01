// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { withLayerToggle } from "#layer-toggles"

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

const REGION_BOUNDARY_MIN_ZOOM = 1
const REGION_BOUNDARY_FULL_ZOOM = 1.6
const COUNTY_BOUNDARY_MIN_ZOOM = 8
const COUNTY_BOUNDARY_FULL_ZOOM = 8.6
const LOCALITY_BOUNDARY_MIN_ZOOM = 10
const LOCALITY_BOUNDARY_FULL_ZOOM = 10.6
const PROTECTED_BOUNDARY_MIN_ZOOM = 9
const PROTECTED_BOUNDARY_FULL_ZOOM = 9.6

/**
 * Regional, county, municipal, park, indigenous, and military perimeters drawn beneath the ocean fill.
 *
 * Municipal borders default to hidden (`visibility: "none"`) so dense township lines stay off mid-zoom maps.
 * Each border tier fades in over `0.6z` at the zoom where its vector features enter the geography tiles.
 */
export const SubNationalBoundaryLayers: LayerSpecification[] = [
	withLayerToggle(
		{
			id: "boundaries_region_band",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "boundaries",
			minzoom: REGION_BOUNDARY_MIN_ZOOM,
			filter: regionBoundaryFilter,
			paint: {
				"line-color": GuideMapPalette.boundaryBand,
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					REGION_BOUNDARY_MIN_ZOOM,
					0,
					REGION_BOUNDARY_FULL_ZOOM,
					0.18,
				],
				"line-blur": 2,
				"line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 4, 15, 6],
			},
		},
		"region-borders"
	),
	withLayerToggle(
		{
			id: "boundaries_region",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "boundaries",
			minzoom: REGION_BOUNDARY_MIN_ZOOM,
			filter: regionBoundaryFilter,
			paint: {
				"line-color": GuideMapPalette.boundaryLine,
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					REGION_BOUNDARY_MIN_ZOOM,
					0,
					REGION_BOUNDARY_FULL_ZOOM,
					0.85,
				],
				"line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 12, 1.2, 16, 1.5],
				"line-dasharray": [6, 2, 1.5, 2],
			},
		},
		"region-borders"
	),
	withLayerToggle(
		{
			id: "boundaries_county",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "boundaries",
			minzoom: COUNTY_BOUNDARY_MIN_ZOOM,
			filter: countyBoundaryFilter,
			paint: {
				"line-color": "#8a857e",
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					COUNTY_BOUNDARY_MIN_ZOOM,
					0,
					COUNTY_BOUNDARY_FULL_ZOOM,
					0.45,
				],
				"line-width": ["interpolate", ["linear"], ["zoom"], COUNTY_BOUNDARY_MIN_ZOOM, 0.45, 12, 0.75, 16, 1.1],
				"line-dasharray": [6, 2, 1.5, 2],
			},
		},
		"county-borders"
	),
	withLayerToggle(
		{
			id: "boundaries_locality",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "boundaries",
			minzoom: LOCALITY_BOUNDARY_MIN_ZOOM,
			filter: municipalBoundaryFilter,
			layout: {
				visibility: "none",
			},
			paint: {
				"line-color": GuideMapPalette.boundaryLine,
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					LOCALITY_BOUNDARY_MIN_ZOOM,
					0,
					LOCALITY_BOUNDARY_FULL_ZOOM,
					0.65,
				],
				"line-width": ["interpolate", ["linear"], ["zoom"], LOCALITY_BOUNDARY_MIN_ZOOM, 0.55, 12, 0.9, 16, 1.2],
				"line-dasharray": [5, 2.5],
			},
		},
		"municipal-borders"
	),
	withLayerToggle(
		{
			id: "boundaries_protected_band",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "boundaries",
			minzoom: PROTECTED_BOUNDARY_MIN_ZOOM,
			filter: protectedBoundaryFilter,
			paint: {
				"line-color": protectedBandColor,
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					PROTECTED_BOUNDARY_MIN_ZOOM,
					0,
					PROTECTED_BOUNDARY_FULL_ZOOM,
					0.18,
				],
				"line-blur": 2,
				"line-width": ["interpolate", ["linear"], ["zoom"], PROTECTED_BOUNDARY_MIN_ZOOM, 2.6, 11, 4, 15, 6],
			},
		},
		"protected-borders"
	),
	withLayerToggle(
		{
			id: "boundaries_protected",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "boundaries",
			minzoom: PROTECTED_BOUNDARY_MIN_ZOOM,
			filter: protectedBoundaryFilter,
			paint: {
				"line-color": protectedLineColor,
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					PROTECTED_BOUNDARY_MIN_ZOOM,
					0,
					PROTECTED_BOUNDARY_FULL_ZOOM,
					0.85,
				],
				"line-width": ["interpolate", ["linear"], ["zoom"], PROTECTED_BOUNDARY_MIN_ZOOM, 0.9, 12, 1.2, 16, 1.5],
				"line-dasharray": [6, 2, 1.5, 2],
			},
		},
		"protected-borders"
	),
	withLayerToggle(
		{
			id: "boundaries_military",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "landuse",
			minzoom: PROTECTED_BOUNDARY_MIN_ZOOM,
			filter: ["in", ["get", "kind"], ["literal", ["military", "naval_base", "airfield"]]],
			paint: {
				"line-color": "#736f67",
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					PROTECTED_BOUNDARY_MIN_ZOOM,
					0,
					PROTECTED_BOUNDARY_FULL_ZOOM,
					0.62,
				],
				"line-width": ["interpolate", ["linear"], ["zoom"], PROTECTED_BOUNDARY_MIN_ZOOM, 0.75, 12, 1.1, 16, 1.4],
				"line-dasharray": [6, 2, 1.5, 2],
			},
		},
		"protected-borders"
	),
]

/**
 * International borders drawn above the ocean fill.
 */
export const NationalBoundaryLayer: LayerSpecification = withLayerToggle(
	{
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
	},
	"national-borders"
)
