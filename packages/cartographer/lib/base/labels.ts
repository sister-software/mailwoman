// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Native guide-map symbol layers for streets, shields, POIs, places, water, and numbers.
 */

import type {
	ExpressionSpecification,
	LayerSpecification,
	SymbolLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { getCountryNameExpression, getMultilineNameExpression } from "#base/i18n"
import { createPOILabelLayers } from "#base/poi-labels"
import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "#base/road-width"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { withLayerToggle } from "#layer-toggles"
import type { LookConfig } from "#look/types"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"
import { LayerID } from "#styles/layers"

function hasLocalizedName(language: string): ExpressionSpecification {
	if (language === "en") return ["any", ["has", "name:en"], ["has", "name"]]

	return ["any", ["has", `name:${language}`], ["has", "name:en"], ["has", "name"]]
}

function trailNameExpression(language: string): ExpressionSpecification {
	if (language === "en") {
		return [
			"coalesce",
			["get", "name:en"],
			["get", "name"],
			["get", "route_name"],
			["concat", "Trail #", ["get", "route_ref"]],
		]
	}

	return [
		"coalesce",
		["get", `name:${language}`],
		["get", "name:en"],
		["get", "name"],
		["get", "route_name"],
		["concat", "Trail #", ["get", "route_ref"]],
	]
}

function regionRefExpression(language: string, multilineName: ExpressionSpecification): ExpressionSpecification {
	if (language === "en") {
		return ["coalesce", ["get", "ref:en"], ["get", "ref"], multilineName]
	}

	return ["coalesce", ["get", `ref:${language}`], ["get", "ref:en"], ["get", "ref"], multilineName]
}

const EVEN_MULTI_LANE_EXPRESSION: ExpressionSpecification = [
	"all",
	[">=", ["to-number", ["coalesce", ["get", "lanes"], 0]], 2],
	["==", ["%", ["to-number", ["coalesce", ["get", "lanes"], 0]], 2], 0],
]

/**
 * Builds the one-way directional arrow layer parameterized by optional `LookConfig` asphalt crossfade stops.
 */
export function createOneWayArrowLayer(look?: LookConfig): LayerSpecification {
	const crossfade = look?.transitions?.zoom?.roadAsphaltCrossfade
	const asphaltStart = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
	const asphaltEnd = crossfade ? Math.max(asphaltStart + 0.05, crossfade[1]) : ASPHALT_END_ZOOM

	return withLayerToggle(
		{
			id: LayerID(MailwomanBaseTileSetID, "oneway-arrows"),
			type: "symbol",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 16,
			filter: [
				"all",
				["in", ["get", "oneway"], ["literal", ["yes", "-1"]]],
				["!=", ["get", "kind"], "path"],
				["!", ["has", "is_tunnel"]],
			],
			layout: {
				"symbol-placement": "line",
				"symbol-spacing": 110,
				"text-field": ["case", ["==", ["get", "oneway"], "-1"], "←", "→"],
				"text-font": [MAP_FONT_MEDIUM],
				"text-size": ["interpolate", ["linear"], ["zoom"], 16, 13, 18, 16, 20, 18],
				"text-offset": [
					"step",
					["zoom"],
					["case", EVEN_MULTI_LANE_EXPRESSION, ["literal", [0, 0.28]], ["literal", [0, 0]]],
					17.5,
					["case", EVEN_MULTI_LANE_EXPRESSION, ["literal", [0, 0.55]], ["literal", [0, 0]]],
					19,
					["case", EVEN_MULTI_LANE_EXPRESSION, ["literal", [0, 0.95]], ["literal", [0, 0]]],
				],
				"text-keep-upright": false,
				"text-rotation-alignment": "map",
			},
			paint: {
				"text-color": [
					"interpolate",
					["linear"],
					["zoom"],
					asphaltStart,
					GuideMapPalette.oneway,
					asphaltEnd,
					GuideMapPalette.asphaltOneway,
				],
				"text-halo-color": [
					"interpolate",
					["linear"],
					["zoom"],
					asphaltStart,
					"rgba(255, 255, 255, 0.85)",
					asphaltEnd,
					"rgba(32, 38, 44, 0.72)",
				],
				"text-halo-width": 1,
				"text-opacity": ["interpolate", ["linear"], ["zoom"], 17, 0, 17.4, 1],
			},
		},
		"one-way",
		["oneway-arrows"]
	)
}

/**
 * One-way directional arrows drawn along non-path streets in the direction of travel.
 *
 * Even-lane one-way roads have a dashed white lane divider on the carriageway centerline,
 * so their arrows offset sideways into an adjacent lane rather than overlapping the stripe.
 */
export const OneWayArrowLayer: LayerSpecification = createOneWayArrowLayer()

function buildMinorStreetLabelLayer(
	multilineName: ExpressionSpecification,
	asphaltStart: number,
	asphaltEnd: number
): SymbolLayerSpecification {
	const letterSpacingEnd = Math.max(asphaltStart + 0.5, 16.5)

	return withLayerToggle(
		{
			id: "roads_labels_minor",
			type: "symbol",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 15,
			filter: [
				"any",
				["in", ["get", "kind"], ["literal", ["minor_road", "other"]]],
				[
					"all",
					["==", ["get", "kind"], "path"],
					[
						"in",
						["coalesce", ["get", "kind_detail"], ""],
						["literal", ["sidewalk", "pedestrian", "steps", "cycleway", "corridor"]],
					],
				],
			],
			layout: {
				"symbol-sort-key": ["get", "min_zoom"],
				"symbol-placement": "line",
				"text-font": [MAP_FONT_MEDIUM],
				"text-field": multilineName,
				"text-size": [
					"interpolate",
					["linear"],
					["zoom"],
					15,
					11.5,
					16.5,
					13.5,
					17.5,
					["case", ["==", ["get", "kind"], "path"], 12, 15.5],
					19,
					["case", ["==", ["get", "kind"], "path"], 13, 18],
					20.5,
					["case", ["==", ["get", "kind"], "path"], 14, 20.5],
				],
				"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0.04, letterSpacingEnd, 0.12],
				"text-transform": ["step", ["zoom"], "none", asphaltEnd, "uppercase"],
			},
			paint: {
				"text-color": [
					"interpolate",
					["linear"],
					["zoom"],
					asphaltStart,
					"#444444",
					asphaltEnd,
					["case", ["==", ["get", "kind"], "path"], "#444444", "#ffffff"],
				],
				"text-halo-color": [
					"interpolate",
					["linear"],
					["zoom"],
					asphaltStart,
					"#ffffff",
					asphaltEnd,
					["case", ["==", ["get", "kind"], "path"], "#ffffff", "rgba(32, 38, 44, 0.92)"],
				],
				"text-halo-width": 1.85,
				"text-halo-blur": 0.25,
				"text-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 11.6, 1],
			},
		},
		"road-names",
		["minor-road-labels"]
	)
}

const roadShieldsLayer: SymbolLayerSpecification = withLayerToggle(
	{
		id: "roads_shields",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		filter: [
			"all",
			["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
			["has", "shield_text"],
			["<=", ["length", ["get", "shield_text"]], 5],
		],
		layout: {
			"icon-image": [
				"match",
				["get", "network"],
				"US:I",
				["concat", "US:I-", ["length", ["get", "shield_text"]], "char"],
				"NL:S-road",
				["concat", "NL:S-road-", ["length", ["get", "shield_text"]], "char"],
				["concat", "generic_shield-", ["length", ["get", "shield_text"]], "char"],
			],
			"text-field": ["get", "shield_text"],
			"text-font": [MAP_FONT_MEDIUM],
			"text-size": ["interpolate", ["linear"], ["zoom"], 8, 10.5, 10, 11.5, 14, 12.5, 18, 13.5],
			"icon-size": 0.8,
			"symbol-placement": "line",
			"symbol-spacing": 260,
			"icon-rotation-alignment": "viewport",
			"text-rotation-alignment": "viewport",
		},
		paint: {
			"text-color": "#1f2428",
			"text-halo-color": "#ffffff",
			"text-halo-width": 2,
			"text-halo-blur": 0.2,
		},
	},
	"road-names",
	["major-road-labels"]
)

function buildMajorStreetLabelLayer(
	multilineName: ExpressionSpecification,
	asphaltStart: number,
	asphaltEnd: number
): SymbolLayerSpecification {
	const letterSpacingEnd = Math.max(asphaltStart + 0.5, 16.5)

	return withLayerToggle(
		{
			id: "roads_labels_major",
			type: "symbol",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 11,
			filter: ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
			layout: {
				"symbol-sort-key": ["get", "min_zoom"],
				"symbol-placement": "line",
				"text-font": [MAP_FONT_MEDIUM],
				"text-field": multilineName,
				"text-size": [
					"interpolate",
					["linear"],
					["zoom"],
					12,
					10.5,
					15,
					12.5,
					16.5,
					14.5,
					17.5,
					16.5,
					19,
					19.5,
					20.5,
					22,
				],
				"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0.04, letterSpacingEnd, 0.12],
				"text-transform": ["step", ["zoom"], "none", asphaltEnd, "uppercase"],
			},
			paint: {
				"text-color": ["interpolate", ["linear"], ["zoom"], asphaltStart, "#333333", asphaltEnd, "#ffffff"],
				"text-halo-color": [
					"interpolate",
					["linear"],
					["zoom"],
					asphaltStart,
					"#ffffff",
					asphaltEnd,
					"rgba(32, 38, 44, 0.92)",
				],
				"text-halo-width": 1.85,
				"text-halo-blur": 0.25,
				"text-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 11.6, 1],
			},
		},
		"road-names",
		["major-road-labels"]
	)
}

/**
 * Builds street name and route-shield layers localized for `language` (defaults to `"en"`).
 */
export function createPavementLabelLayers(language = "en", look?: LookConfig): LayerSpecification[] {
	const multilineName = getMultilineNameExpression(language, undefined, MAP_FONT_REGULAR)
	const crossfade = look?.transitions?.zoom?.roadAsphaltCrossfade
	const asphaltStart = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
	const asphaltEnd = crossfade ? Math.max(asphaltStart + 0.05, crossfade[1]) : ASPHALT_END_ZOOM

	return [
		buildMinorStreetLabelLayer(multilineName, asphaltStart, asphaltEnd),
		roadShieldsLayer,
		buildMajorStreetLabelLayer(multilineName, asphaltStart, asphaltEnd),
	]
}

const popRank: ExpressionSpecification = ["coalesce", ["get", "population_rank"], 0]

/**
 * Builds map-top symbol layers split at `water_label_ocean` so undersea labels sit directly
 * beneath ocean/sea names and `districtLabelLayer` sits directly beneath `places_subplace`.
 */
export function createOverlayLabelBands(
	language = "en",
	districtLabelLayer?: LayerSpecification
): { preOcean: LayerSpecification[]; pointLabels: LayerSpecification[] } {
	const multilineName = getMultilineNameExpression(language, undefined, MAP_FONT_REGULAR)
	const countryName = getCountryNameExpression(language)

	const trailFilter: ExpressionSpecification =
		language === "en"
			? ["any", ["has", "name:en"], ["has", "name"], ["has", "route_name"], ["has", "route_ref"]]
			: [
					"any",
					["has", `name:${language}`],
					["has", "name:en"],
					["has", "name"],
					["has", "route_name"],
					["has", "route_ref"],
				]

	const preOcean: LayerSpecification[] = [
		withLayerToggle(
			{
				id: "roads_labels_trails",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "roads",
				minzoom: 12.5,
				filter: [
					"all",
					["==", ["get", "kind"], "path"],
					[
						"!",
						["in", ["coalesce", ["get", "kind_detail"], ""], ["literal", ["sidewalk", "crossing", "corridor", "pier"]]],
					],
					trailFilter,
				],
				layout: {
					"symbol-placement": "line",
					"symbol-spacing": 180,
					"symbol-sort-key": ["coalesce", ["get", "min_zoom"], 13],
					"text-font": [MAP_FONT_MEDIUM],
					"text-field": trailNameExpression(language),
					"text-max-angle": 85,
					"text-padding": 2,
					"text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 10.5, 14, 12, 16, 13.5],
					"text-letter-spacing": 0.04,
				},
				paint: {
					"text-color": "#3e4c42",
					"text-halo-color": "rgba(255, 255, 255, 0.9)",
					"text-halo-width": 2.2,
					"text-halo-blur": 0.25,
					"text-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 13.1, 1],
				},
			},
			"paths-trails"
		),
		withLayerToggle(
			{
				id: "roads_labels_ferry",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "roads",
				minzoom: 10,
				filter: ["all", ["==", ["get", "kind"], "ferry"], hasLocalizedName(language)],
				layout: {
					"symbol-placement": "line",
					"symbol-spacing": 320,
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": ["interpolate", ["linear"], ["zoom"], 10, 10.5, 14, 12.5],
					"text-letter-spacing": 0.08,
				},
				paint: {
					"text-color": "#1a568a",
					"text-halo-color": "rgba(255, 255, 255, 0.9)",
					"text-halo-width": 1.8,
					"text-halo-blur": 0.25,
					"text-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0, 10.6, 1],
				},
			},
			"ferries"
		),
		withLayerToggle(
			{
				id: "earth_labels_cliff",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "earth",
				minzoom: 12.5,
				filter: ["all", ["==", ["get", "kind"], "cliff"], hasLocalizedName(language)],
				layout: {
					"symbol-placement": "line",
					"symbol-spacing": 280,
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": ["interpolate", ["linear"], ["zoom"], 12.5, 10.5, 15, 12.5],
					"text-letter-spacing": 0.08,
				},
				paint: {
					"text-color": "#5d5247",
					"text-halo-color": "rgba(255, 255, 255, 0.9)",
					"text-halo-width": 1.8,
					"text-halo-blur": 0.25,
					"text-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 13.1, 1],
				},
			},
			"relief"
		),
		withLayerToggle(
			{
				id: "water_waterway_label",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "water",
				minzoom: 9,
				filter: ["in", ["get", "kind"], ["literal", ["river", "canal", "stream"]]],
				layout: {
					"symbol-placement": "line",
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": ["interpolate", ["linear"], ["zoom"], 9, 10.5, 12, 11.5, 15, 13.5, 18, 15],
					"text-letter-spacing": 0.2,
				},
				paint: {
					"text-color": "#1a568a",
					"text-halo-color": "rgba(255, 255, 255, 0.88)",
					"text-halo-width": 1.8,
					"text-halo-blur": 0.3,
				},
			},
			"inland-water"
		),
		withLayerToggle(
			{
				id: "water_label_coastal",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "water",
				minzoom: 11,
				filter: ["in", ["get", "kind"], ["literal", ["bay", "strait", "fjord"]]],
				layout: {
					"symbol-sort-key": ["+", 100, ["coalesce", ["get", "min_zoom"], 12]],
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": ["interpolate", ["linear"], ["zoom"], 11, 10.5, 13, 12, 16, 13.5],
					"text-letter-spacing": 0.08,
					"text-max-width": 8,
					"text-transform": "none",
				},
				paint: {
					"text-color": "#1d5b92",
					"text-halo-color": "rgba(255, 255, 255, 0.88)",
					"text-halo-width": 1.6,
					"text-halo-blur": 0.3,
					"text-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 11.6, 1],
				},
			},
			"water-names"
		),
	]

	const pointLabels: LayerSpecification[] = [
		withLayerToggle(
			{
				id: "address_label",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "buildings",
				minzoom: 17,
				filter: ["==", ["get", "kind"], "address"],
				layout: {
					"symbol-placement": "point",
					"text-field": ["coalesce", ["get", "addr_housenumber"], ["get", "addr_block_number"]],
					"text-font": [MAP_FONT_MEDIUM],
					"text-padding": 14,
					"text-size": ["interpolate", ["linear"], ["zoom"], 17, 10.5, 18.5, 11.5, 20, 13],
				},
				paint: {
					"text-color": "#5c3b28",
					"text-opacity": ["interpolate", ["linear"], ["zoom"], 17, 0, 17.5, 1],
					"text-halo-color": "#ffffff",
					"text-halo-width": 2,
					"text-halo-blur": 0.25,
				},
			},
			"house-numbers"
		),
		withLayerToggle(
			{
				id: "water_label_ocean",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "water",
				filter: ["in", ["get", "kind"], ["literal", ["sea", "ocean"]]],
				layout: {
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": ["interpolate", ["linear"], ["zoom"], 2, 12, 6, 14.5, 10, 17],
					"text-letter-spacing": 0.16,
					"text-max-width": 9,
					"text-transform": "uppercase",
				},
				paint: {
					"text-color": "#f4fbff",
					"text-halo-color": "rgba(14, 58, 112, 0.78)",
					"text-halo-width": 1.5,
					"text-halo-blur": 0.5,
				},
			},
			"water-names"
		),
		withLayerToggle(
			{
				id: "earth_label_islands",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "earth",
				filter: ["==", ["get", "kind"], "island"],
				layout: {
					"symbol-sort-key": ["-", 10, ["coalesce", ["get", "area_rank"], 5]],
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": [
						"interpolate",
						["linear"],
						["zoom"],
						4,
						["step", ["coalesce", ["get", "area_rank"], 5], 11, 8, 13, 10, 15],
						8,
						["step", ["coalesce", ["get", "area_rank"], 5], 12, 6, 14.5, 8, 17, 10, 19.5],
						10,
						["step", ["coalesce", ["get", "area_rank"], 5], 13, 5, 15.5, 7, 18.5, 9, 21],
						13,
						["step", ["coalesce", ["get", "area_rank"], 5], 13, 5, 15, 7, 18],
					],
					"text-letter-spacing": 0.08,
					"text-max-width": 8,
					"text-transform": "none",
				},
				paint: {
					"text-color": "#343e37",
					"text-halo-color": "rgba(255, 255, 255, 0.9)",
					"text-halo-width": 2.4,
					"text-halo-blur": 0.35,
				},
			},
			"water-names"
		),
		withLayerToggle(
			{
				id: "water_label_lakes",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "water",
				filter: ["in", ["get", "kind"], ["literal", ["lake", "water"]]],
				layout: {
					"text-font": [MAP_FONT_ITALIC],
					"text-field": multilineName,
					"text-size": ["interpolate", ["linear"], ["zoom"], 5, 11.5, 9, 13, 12, 14.5, 15, 16],
					"text-letter-spacing": 0.1,
					"text-max-width": 9,
				},
				paint: {
					"text-color": "#17538a",
					"text-halo-color": "rgba(255, 255, 255, 0.88)",
					"text-halo-width": 1.8,
					"text-halo-blur": 0.3,
				},
			},
			"inland-water"
		),
		...createPOILabelLayers(language),
		...(districtLabelLayer ? [districtLabelLayer] : []),
		withLayerToggle(
			{
				id: "places_subplace",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "places",
				filter: ["in", ["get", "kind"], ["literal", ["neighbourhood", "macrohood"]]],
				layout: {
					"symbol-sort-key": ["case", ["has", "sort_key"], ["get", "sort_key"], ["get", "min_zoom"]],
					"text-field": multilineName,
					"text-font": [MAP_FONT_MEDIUM],
					"text-max-width": 7,
					"text-letter-spacing": 0.1,
					"text-padding": ["interpolate", ["linear"], ["zoom"], 5, 2, 8, 4, 12, 18, 15, 20],
					"text-size": ["interpolate", ["linear"], ["zoom"], 11, 11.5, 14, 15.5, 18, 22],
					"text-transform": "uppercase",
				},
				paint: {
					"text-color": "#45423d",
					"text-halo-color": "#ffffff",
					"text-halo-width": 2.2,
					"text-halo-blur": 0.25,
				},
			},
			"neighborhoods"
		),
		withLayerToggle(
			{
				id: "places_region",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "places",
				filter: ["==", ["get", "kind"], "region"],
				layout: {
					"symbol-sort-key": ["get", "sort_key"],
					"text-field": ["step", ["zoom"], regionRefExpression(language, multilineName), 6, multilineName],
					"text-font": [MAP_FONT_MEDIUM],
					"text-letter-spacing": 0.14,
					"text-size": ["interpolate", ["linear"], ["zoom"], 3, 12, 6, 16, 9, 20],
					"text-radial-offset": 0.2,
					"text-anchor": "center",
					"text-transform": "uppercase",
				},
				paint: {
					"text-color": "#4a4f54",
					"text-halo-color": "#ffffff",
					"text-halo-width": 2.2,
					"text-halo-blur": 0.3,
				},
			},
			"regions"
		),
		withLayerToggle(
			{
				id: "places_locality",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "places",
				filter: ["==", ["get", "kind"], "locality"],
				layout: {
					"icon-image": ["step", ["zoom"], ["case", ["==", ["get", "capital"], "yes"], "capital", "townspot"], 8, ""],
					"icon-size": 0.7,
					"text-field": multilineName,
					"text-font": ["case", [">=", popRank, 6], ["literal", [MAP_FONT_MEDIUM]], ["literal", [MAP_FONT_REGULAR]]],
					"symbol-sort-key": ["case", ["has", "sort_key"], ["get", "sort_key"], ["get", "min_zoom"]],
					"text-padding": ["interpolate", ["linear"], ["zoom"], 5, 3, 8, 7, 12, 11],
					"text-size": [
						"interpolate",
						["linear"],
						["zoom"],
						4,
						["step", popRank, 11, 10, 13.5, 12, 16, 13, 19],
						8,
						["step", popRank, 12, 5, 13.5, 6, 15, 7, 17.5, 9, 20, 11, 23],
						10,
						["step", popRank, 13, 5, 14.5, 6, 16.5, 7, 19.5, 9, 22, 11, 25],
						14,
						["step", popRank, 14, 5, 16, 6, 18, 7, 21, 9, 24, 11, 26],
					],
					"icon-padding": ["interpolate", ["linear"], ["zoom"], 0, 0, 8, 4, 10, 8, 12, 6, 22, 2],
					"text-justify": "auto",
					"text-variable-anchor": [
						"step",
						["zoom"],
						["literal", ["bottom", "left", "right", "top"]],
						8,
						["literal", ["center"]],
					],
					"text-radial-offset": 0.3,
				},
				paint: {
					"text-color": ["step", popRank, "#3c4247", 6, "#262b30", 7, "#171a1d"],
					"text-halo-color": "#ffffff",
					"text-halo-width": 2.4,
					"text-halo-blur": 0.25,
				},
			},
			"cities"
		),
		withLayerToggle(
			{
				id: "places_country",
				type: "symbol",
				source: MailwomanBaseTileSetID,
				"source-layer": "places",
				filter: ["==", ["get", "kind"], "country"],
				layout: {
					"symbol-sort-key": ["case", ["has", "sort_key"], ["get", "sort_key"], ["get", "min_zoom"]],
					"text-field": countryName,
					"text-font": [MAP_FONT_MEDIUM],
					"text-letter-spacing": 0.12,
					"text-size": [
						"interpolate",
						["linear"],
						["zoom"],
						2,
						["step", popRank, 10, 10, 14],
						5,
						["step", popRank, 13, 8, 19],
						8,
						["step", popRank, 15, 7, 23],
					],
					"icon-padding": ["interpolate", ["linear"], ["zoom"], 0, 2, 14, 2, 16, 20, 17, 2, 22, 2],
					"text-transform": "uppercase",
				},
				paint: {
					"text-color": "#24282c",
					"text-halo-color": "#ffffff",
					"text-halo-width": 2.3,
					"text-halo-blur": 0.3,
				},
			},
			"countries"
		),
	]

	return { preOcean, pointLabels }
}

/**
 * Builds map-top symbol layers localized for `language` (defaults to `"en"`).
 */
export function createOverlayLabelLayers(language = "en"): LayerSpecification[] {
	const { preOcean, pointLabels } = createOverlayLabelBands(language)

	return [...preOcean, ...pointLabels]
}
