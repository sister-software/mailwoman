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
import { get_country_name, get_multiline_name } from "@protomaps/basemaps"

import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "#base/road-width"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"
import { LayerID } from "#styles/layers"

const STREET_FURNITURE_MIN_ZOOM = 19.5

const MULTILINE_NAME = get_multiline_name("en", undefined, MAP_FONT_REGULAR) as ExpressionSpecification
const COUNTRY_NAME = get_country_name("en") as ExpressionSpecification

const STANDARD_POI_KINDS = [
	"beach",
	"forest",
	"marina",
	"park",
	"peak",
	"zoo",
	"garden",
	"bench",
	"aerodrome",
	"station",
	"bus_stop",
	"ferry_terminal",
	"stadium",
	"university",
	"library",
	"school",
	"animal",
	"toilets",
	"drinking_water",
	"post_office",
	"building",
	"townhall",
	"restaurant",
	"fast_food",
	"cafe",
	"bar",
	"supermarket",
	"convenience",
	"books",
	"beauty",
	"electronics",
	"clothes",
	"attraction",
	"museum",
	"theatre",
	"artwork",
]

const MICRO_STREET_FURNITURE_KINDS = [
	"bench",
	"waste_basket",
	"recycling",
	"bicycle_parking",
	"drinking_water",
	"bollard",
	"post_box",
	"vending_machine",
	"toilets",
	"atm",
	"telephone",
	"charging_station",
]

const LANDMARK_POI_KINDS = [
	"aerodrome",
	"station",
	"ferry_terminal",
	"park",
	"national_park",
	"nature_reserve",
	"protected_area",
	"aboriginal_lands",
	"indigenous_land",
	"water",
	"garden",
	"beach",
	"forest",
	"marina",
	"peak",
	"zoo",
	"stadium",
	"university",
	"college",
	"hospital",
	"museum",
	"gallery",
	"arts_centre",
	"theatre",
	"cinema",
	"attraction",
	"castle",
	"monument",
	"cathedral",
	"townhall",
	"courthouse",
	"library",
]

const CULTURAL_LANDMARK_KINDS = [
	"attraction",
	"museum",
	"gallery",
	"arts_centre",
	"theatre",
	"cinema",
	"castle",
	"monument",
	"artwork",
]

const CIVIC_LANDMARK_KINDS = [
	"stadium",
	"university",
	"college",
	"hospital",
	"library",
	"school",
	"post_office",
	"townhall",
	"courthouse",
	"cathedral",
]

const EVEN_MULTI_LANE_EXPRESSION: ExpressionSpecification = [
	"all",
	[">=", ["to-number", ["coalesce", ["get", "lanes"], 0]], 2],
	["==", ["%", ["to-number", ["coalesce", ["get", "lanes"], 0]], 2], 0],
]

/**
 * One-way directional arrows drawn along non-path streets in the direction of travel.
 *
 * Even-lane one-way roads have a dashed white lane divider on the carriageway centerline,
 * so their arrows offset sideways into an adjacent lane rather than overlapping the stripe.
 */
export const OneWayArrowLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "oneway-arrows"),
	type: "symbol",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: ASPHALT_START_ZOOM,
	filter: ["all", ["in", ["get", "oneway"], ["literal", ["yes", "-1"]]], ["!=", ["get", "kind"], "path"]],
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
			ASPHALT_START_ZOOM,
			GuideMapPalette.oneway,
			ASPHALT_END_ZOOM,
			GuideMapPalette.asphaltOneway,
		],
		"text-halo-color": [
			"interpolate",
			["linear"],
			["zoom"],
			ASPHALT_START_ZOOM,
			"rgba(255, 255, 255, 0.85)",
			ASPHALT_END_ZOOM,
			"rgba(32, 38, 44, 0.72)",
		],
		"text-halo-width": 1,
	},
}

const minorStreetLabelLayer: SymbolLayerSpecification = {
	id: "roads_labels_minor",
	type: "symbol",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 15,
	filter: ["in", ["get", "kind"], ["literal", ["minor_road", "other", "path"]]],
	layout: {
		"symbol-sort-key": ["get", "min_zoom"],
		"symbol-placement": "line",
		"text-font": [MAP_FONT_MEDIUM],
		"text-field": MULTILINE_NAME,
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
		"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0.04, 16.5, 0.12],
		"text-transform": ["step", ["zoom"], "none", ASPHALT_END_ZOOM, "uppercase"],
	},
	paint: {
		"text-color": [
			"interpolate",
			["linear"],
			["zoom"],
			ASPHALT_START_ZOOM,
			"#444444",
			ASPHALT_END_ZOOM,
			["case", ["==", ["get", "kind"], "path"], "#444444", "#ffffff"],
		],
		"text-halo-color": [
			"interpolate",
			["linear"],
			["zoom"],
			ASPHALT_START_ZOOM,
			"#ffffff",
			ASPHALT_END_ZOOM,
			["case", ["==", ["get", "kind"], "path"], "#ffffff", "rgba(32, 38, 44, 0.92)"],
		],
		"text-halo-width": 1.85,
		"text-halo-blur": 0.25,
	},
}

const roadShieldsLayer: SymbolLayerSpecification = {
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
}

const majorStreetLabelLayer: SymbolLayerSpecification = {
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
		"text-field": MULTILINE_NAME,
		"text-size": ["interpolate", ["linear"], ["zoom"], 12, 10.5, 15, 12.5, 16.5, 14.5, 17.5, 16.5, 19, 19.5, 20.5, 22],
		"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0.04, 16.5, 0.12],
		"text-transform": ["step", ["zoom"], "none", ASPHALT_END_ZOOM, "uppercase"],
	},
	paint: {
		"text-color": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, "#333333", ASPHALT_END_ZOOM, "#ffffff"],
		"text-halo-color": [
			"interpolate",
			["linear"],
			["zoom"],
			ASPHALT_START_ZOOM,
			"#ffffff",
			ASPHALT_END_ZOOM,
			"rgba(32, 38, 44, 0.92)",
		],
		"text-halo-width": 1.85,
		"text-halo-blur": 0.25,
	},
}

/**
 * Street name and route-shield layers partitioned into surface and bridge road passes.
 */
export const PavementLabelLayers: LayerSpecification[] = [
	minorStreetLabelLayer,
	roadShieldsLayer,
	majorStreetLabelLayer,
]

const poiIconImage: ExpressionSpecification = [
	"coalesce",
	[
		"image",
		[
			"match",
			["get", "kind"],
			"station",
			"train_station",
			"national_park",
			"park",
			"nature_reserve",
			"park",
			"protected_area",
			"park",
			"gallery",
			"museum",
			"arts_centre",
			"theatre",
			"cinema",
			"theatre",
			"college",
			"school",
			"university",
			"school",
			"hospital",
			"pharmacy",
			"townhall",
			"library",
			"courthouse",
			"library",
			"castle",
			"museum",
			"monument",
			"museum",
			"cathedral",
			"library",
			["get", "kind"],
		],
	],
	["image", "townspot"],
]

const landmarkIconImage: ExpressionSpecification = [
	"case",
	["in", ["get", "kind"], ["literal", ["water", "aboriginal_lands", "indigenous_land"]]],
	"",
	poiIconImage,
]

const landmarkTextField: ExpressionSpecification = [
	"case",
	["all", ["==", ["get", "kind"], "aerodrome"], ["has", "iata"]],
	["concat", ["coalesce", ["get", "name:en"], ["get", "name"], ["get", "pgf:name"]], " (", ["get", "iata"], ")"],
	["all", ["==", ["get", "kind"], "peak"], ["has", "elevation"]],
	[
		"concat",
		["coalesce", ["get", "name:en"], ["get", "name"], ["get", "pgf:name"]],
		"\n",
		["to-string", ["round", ["to-number", ["get", "elevation"]]]],
		" m",
	],
	["coalesce", ["get", "name:en"], ["get", "name"], ["get", "pgf:name"]],
]

const isMicroFurniture: ExpressionSpecification = ["in", ["get", "kind"], ["literal", MICRO_STREET_FURNITURE_KINDS]]
const isLandmark: ExpressionSpecification = ["in", ["get", "kind"], ["literal", LANDMARK_POI_KINDS]]
const isStandardPOI: ExpressionSpecification = ["in", ["get", "kind"], ["literal", STANDARD_POI_KINDS]]
const poiMinZoomFilter: ExpressionSpecification = [">=", ["zoom"], ["coalesce", ["get", "min_zoom"], 15]]
const poiSortKey: ExpressionSpecification = ["coalesce", ["get", "min_zoom"], 16]
const poiTextSize: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 15, 11, 17, 12.5, 19, 14.5]

const landmarkTextColor: ExpressionSpecification = [
	"case",
	["==", ["get", "kind"], "peak"],
	"#6b4c3b",
	["==", ["get", "kind"], "water"],
	"#17538a",
	["in", ["get", "kind"], ["literal", ["aboriginal_lands", "indigenous_land"]]],
	"#6d5462",
	[
		"in",
		["get", "kind"],
		[
			"literal",
			["beach", "forest", "marina", "park", "national_park", "nature_reserve", "protected_area", "zoo", "garden"],
		],
	],
	"#2f5c20",
	["in", ["get", "kind"], ["literal", ["aerodrome", "station", "ferry_terminal"]]],
	GuideMapPalette.stationName,
	["in", ["get", "kind"], ["literal", CULTURAL_LANDMARK_KINDS]],
	"#7a2e29",
	["in", ["get", "kind"], ["literal", CIVIC_LANDMARK_KINDS]],
	"#2c2a27",
	"#2c2a27",
]

const poiTextColor: ExpressionSpecification = [
	"case",
	["in", ["get", "kind"], ["literal", ["restaurant", "cafe", "bar", "pub", "bakery", "fast_food"]]],
	"#6e3c1b",
	["in", ["get", "kind"], ["literal", ["park", "garden", "playground", "pitch"]]],
	"#2f5c20",
	["in", ["get", "kind"], ["literal", ["bus_stop", "station", "tram_stop", "subway"]]],
	GuideMapPalette.stationName,
	"#2c2a27",
]

const poiCrispHaloPaint = {
	"text-color": poiTextColor,
	"text-halo-color": "#ffffff",
	"text-halo-width": 2.25,
	"text-halo-blur": 0.25,
} as const

const popRank: ExpressionSpecification = ["coalesce", ["get", "population_rank"], 0]

/**
 * Map-top symbol layers drawn above buildings, trees, and water fills: house numbers,
 * waterways, oceans, islands, lakes, tiered POIs, landmarks, and place hierarchy labels.
 */
export const OverlayLabelLayers: LayerSpecification[] = [
	{
		id: "address_label",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "buildings",
		minzoom: 16,
		filter: ["==", ["get", "kind"], "address"],
		layout: {
			"symbol-placement": "point",
			"text-field": ["coalesce", ["get", "addr_housenumber"], ["get", "addr_block_number"]],
			"text-font": [MAP_FONT_MEDIUM],
			"text-size": ["interpolate", ["linear"], ["zoom"], 16, 10.5, 18, 12.5, 20, 14],
		},
		paint: {
			"text-color": "#5c3b28",
			"text-halo-color": "#ffffff",
			"text-halo-width": 2,
			"text-halo-blur": 0.25,
		},
	},
	{
		id: "water_waterway_label",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		minzoom: 12,
		filter: ["in", ["get", "kind"], ["literal", ["river", "stream"]]],
		layout: {
			"symbol-placement": "line",
			"text-font": [MAP_FONT_ITALIC],
			"text-field": MULTILINE_NAME,
			"text-size": ["interpolate", ["linear"], ["zoom"], 12, 11.5, 15, 13.5, 18, 15],
			"text-letter-spacing": 0.2,
		},
		paint: {
			"text-color": "#1a568a",
			"text-halo-color": "rgba(255, 255, 255, 0.88)",
			"text-halo-width": 1.8,
			"text-halo-blur": 0.3,
		},
	},
	{
		id: "water_label_ocean",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		filter: ["in", ["get", "kind"], ["literal", ["sea", "ocean", "bay", "strait", "fjord"]]],
		layout: {
			"text-font": [MAP_FONT_ITALIC],
			"text-field": MULTILINE_NAME,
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
	{
		id: "earth_label_islands",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "earth",
		filter: ["==", ["get", "kind"], "island"],
		layout: {
			"text-font": [MAP_FONT_ITALIC],
			"text-field": MULTILINE_NAME,
			"text-size": ["interpolate", ["linear"], ["zoom"], 5, 13, 8, 17, 10, 21, 13, 18],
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
	{
		id: "water_label_lakes",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		filter: ["in", ["get", "kind"], ["literal", ["lake", "water"]]],
		layout: {
			"text-font": [MAP_FONT_ITALIC],
			"text-field": MULTILINE_NAME,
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
	{
		id: "pois_street_furniture",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "pois",
		minzoom: STREET_FURNITURE_MIN_ZOOM,
		filter: ["all", isStandardPOI, poiMinZoomFilter, isMicroFurniture],
		layout: {
			"icon-image": poiIconImage,
			"icon-size": 0.78,
			"text-font": [MAP_FONT_MEDIUM],
			"text-justify": "auto",
			"text-field": MULTILINE_NAME,
			"text-size": poiTextSize,
			"text-max-width": 8,
			"text-offset": [1.1, 0],
			"text-variable-anchor": ["left", "right"],
			"symbol-sort-key": poiSortKey,
		},
		paint: poiCrispHaloPaint,
	},
	{
		id: "pois",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "pois",
		filter: ["all", isStandardPOI, poiMinZoomFilter, ["!", isMicroFurniture], ["!", isLandmark]],
		layout: {
			"icon-image": poiIconImage,
			"icon-padding": 14,
			"text-padding": 8,
			"text-font": [MAP_FONT_MEDIUM],
			"text-justify": "auto",
			"text-field": MULTILINE_NAME,
			"text-size": poiTextSize,
			"text-max-width": 8,
			"text-offset": [1.1, 0],
			"text-variable-anchor": ["left", "right"],
			"symbol-sort-key": poiSortKey,
		},
		paint: poiCrispHaloPaint,
	},
	{
		id: "pois_landmarks",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "pois",
		filter: ["all", isLandmark, poiMinZoomFilter, ["any", ["has", "name"], ["has", "pgf:name"]]],
		layout: {
			"icon-image": landmarkIconImage,
			"icon-padding": 6,
			"text-field": landmarkTextField,
			"text-padding": 5,
			"text-justify": "auto",
			"text-max-width": 8,
			"text-offset": [1.1, 0],
			"text-variable-anchor": ["left", "right"],
			"text-font": [
				"case",
				["==", ["get", "kind"], "water"],
				["literal", [MAP_FONT_ITALIC]],
				["literal", [MAP_FONT_MEDIUM]],
			],
			"text-size": ["interpolate", ["linear"], ["zoom"], 8, 12.5, 10, 13.5, 12, 14.5, 15, 15.5, 19, 16.5],
			"symbol-sort-key": poiSortKey,
		},
		paint: {
			...poiCrispHaloPaint,
			"text-color": landmarkTextColor,
		},
	},
	{
		id: "places_subplace",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "places",
		filter: ["in", ["get", "kind"], ["literal", ["neighbourhood", "macrohood"]]],
		layout: {
			"symbol-sort-key": ["case", ["has", "sort_key"], ["get", "sort_key"], ["get", "min_zoom"]],
			"text-field": MULTILINE_NAME,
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
	{
		id: "places_region",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "places",
		filter: ["==", ["get", "kind"], "region"],
		layout: {
			"symbol-sort-key": ["get", "sort_key"],
			"text-field": ["step", ["zoom"], ["coalesce", ["get", "ref:en"], ["get", "ref"]], 6, MULTILINE_NAME],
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
	{
		id: "places_locality",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "places",
		filter: ["==", ["get", "kind"], "locality"],
		layout: {
			"icon-image": ["step", ["zoom"], ["case", ["==", ["get", "capital"], "yes"], "capital", "townspot"], 8, ""],
			"icon-size": 0.7,
			"text-field": MULTILINE_NAME,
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
	{
		id: "places_country",
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "places",
		filter: ["==", ["get", "kind"], "country"],
		layout: {
			"symbol-sort-key": ["case", ["has", "sort_key"], ["get", "sort_key"], ["get", "min_zoom"]],
			"text-field": COUNTRY_NAME,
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
]
