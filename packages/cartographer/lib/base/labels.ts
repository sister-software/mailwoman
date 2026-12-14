// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Guide-map symbol label styling for POIs, landmarks, streets, shields, places,
 *   house numbers, and one-way directional arrows.
 */

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM, legacyFilterToExpression } from "#base/road-width"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"
import { LayerID } from "#styles/layers"

const STREET_FURNITURE_MIN_ZOOM = 19.5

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

/**
 * Expands and restyles Protomaps symbol layers for crisp contrast over shaded 3D buildings and asphalt.
 */
export function toGuideMapLabels(layer: LayerSpecification): LayerSpecification[] {
	if (layer.id === "pois" && layer.type === "symbol") {
		const iconImage: ExpressionSpecification = [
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
			iconImage,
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
		const minZoomFilter: ExpressionSpecification = [">=", ["zoom"], ["coalesce", ["get", "min_zoom"], 15]]
		const sortKey: ExpressionSpecification = ["coalesce", ["get", "min_zoom"], 16]
		const baseFilter = layer.filter ? [legacyFilterToExpression(layer.filter)] : []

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

		const poiTextSize: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 15, 11, 17, 12.5, 19, 14.5]

		const crispHaloPaint = {
			...layer.paint,
			"text-color": poiTextColor,
			"text-halo-color": "#ffffff",
			"text-halo-width": 2.25,
			"text-halo-blur": 0.25,
		}

		return [
			{
				...layer,
				id: "pois_street_furniture",
				minzoom: STREET_FURNITURE_MIN_ZOOM,
				filter: ["all", ...baseFilter, isMicroFurniture],
				layout: {
					...layer.layout,
					"icon-image": iconImage,
					"icon-size": 0.78,
					"text-font": [MAP_FONT_MEDIUM],
					"text-size": poiTextSize,
					"symbol-sort-key": sortKey,
				},
				paint: crispHaloPaint,
			},
			{
				...layer,
				filter: ["all", ...baseFilter, ["!", isMicroFurniture], ["!", isLandmark]],
				layout: {
					...layer.layout,
					"icon-image": iconImage,
					"icon-padding": 14,
					"text-padding": 8,
					"text-font": [MAP_FONT_MEDIUM],
					"text-size": poiTextSize,
					"symbol-sort-key": sortKey,
				},
				paint: crispHaloPaint,
			},
			{
				...layer,
				id: "pois_landmarks",
				filter: ["all", isLandmark, minZoomFilter, ["any", ["has", "name"], ["has", "pgf:name"]]],
				layout: {
					...layer.layout,
					"icon-image": landmarkIconImage,
					"icon-padding": 6,
					"text-field": landmarkTextField,
					"text-padding": 5,
					"text-font": [
						"case",
						["==", ["get", "kind"], "water"],
						["literal", [MAP_FONT_ITALIC]],
						["literal", [MAP_FONT_MEDIUM]],
					],
					"text-size": ["interpolate", ["linear"], ["zoom"], 8, 12.5, 10, 13.5, 12, 14.5, 15, 15.5, 19, 16.5],
					"symbol-sort-key": sortKey,
				},
				paint: {
					...crispHaloPaint,
					"text-color": landmarkTextColor,
				},
			},
		]
	}

	return [toGuideMapLabel(layer)]
}

function toGuideMapLabel(layer: LayerSpecification): LayerSpecification {
	if (layer.id === "water_label_ocean" && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				"text-size": ["interpolate", ["linear"], ["zoom"], 2, 12, 6, 14.5, 10, 17],
				"text-letter-spacing": 0.16,
			},
			paint: {
				...layer.paint,
				"text-color": "#f4fbff",
				"text-halo-color": "rgba(14, 58, 112, 0.78)",
				"text-halo-width": 1.5,
				"text-halo-blur": 0.5,
			},
		}
	}

	if (layer.id === "water_waterway_label" && layer.type === "symbol") {
		return {
			...layer,
			minzoom: 12,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_ITALIC],
				"text-size": ["interpolate", ["linear"], ["zoom"], 12, 11.5, 15, 13.5, 18, 15],
			},
			paint: {
				...layer.paint,
				"text-color": "#1a568a",
				"text-halo-color": "rgba(255, 255, 255, 0.88)",
				"text-halo-width": 1.8,
				"text-halo-blur": 0.3,
			},
		}
	}

	if (layer.id === "water_label_lakes" && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_ITALIC],
				"text-size": ["interpolate", ["linear"], ["zoom"], 5, 11.5, 9, 13, 12, 14.5, 15, 16],
			},
			paint: {
				...layer.paint,
				"text-color": "#17538a",
				"text-halo-color": "rgba(255, 255, 255, 0.88)",
				"text-halo-width": 1.8,
				"text-halo-blur": 0.3,
			},
		}
	}

	if (layer.id === "earth_label_islands" && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_ITALIC],
				"text-size": ["interpolate", ["linear"], ["zoom"], 5, 13, 8, 17, 10, 21, 13, 18],
				"text-letter-spacing": 0.08,
				"text-transform": "none",
			},
			paint: {
				...layer.paint,
				"text-color": "#343e37",
				"text-halo-color": "rgba(255, 255, 255, 0.9)",
				"text-halo-width": 2.4,
				"text-halo-blur": 0.35,
			},
		}
	}

	if ((layer.id === "roads_labels_major" || layer.id === "roads_labels_minor") && layer.type === "symbol") {
		const baseTextColor = typeof layer.paint?.["text-color"] === "string" ? layer.paint["text-color"] : "#52585c"

		const baseHaloColor =
			typeof layer.paint?.["text-halo-color"] === "string" ? layer.paint["text-halo-color"] : "#ffffff"

		const isMinor = layer.id === "roads_labels_minor"

		const pavementColor: ExpressionSpecification | string = isMinor
			? ["case", ["==", ["get", "kind"], "path"], baseTextColor, "#ffffff"]
			: "#ffffff"

		const pavementHalo: ExpressionSpecification | string = isMinor
			? ["case", ["==", ["get", "kind"], "path"], baseHaloColor, "rgba(32, 38, 44, 0.92)"]
			: "rgba(32, 38, 44, 0.92)"

		const streetTextSize: ExpressionSpecification = isMinor
			? [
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
				]
			: ["interpolate", ["linear"], ["zoom"], 12, 10.5, 15, 12.5, 16.5, 14.5, 17.5, 16.5, 19, 19.5, 20.5, 22]

		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_MEDIUM],
				"text-size": streetTextSize,
				"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0.04, 16.5, 0.12],
				"text-transform": ["step", ["zoom"], "none", ASPHALT_END_ZOOM, "uppercase"],
			},
			paint: {
				...layer.paint,
				"text-color": [
					"interpolate",
					["linear"],
					["zoom"],
					ASPHALT_START_ZOOM,
					baseTextColor,
					ASPHALT_END_ZOOM,
					pavementColor,
				],
				"text-halo-color": [
					"interpolate",
					["linear"],
					["zoom"],
					ASPHALT_START_ZOOM,
					baseHaloColor,
					ASPHALT_END_ZOOM,
					pavementHalo,
				],
				"text-halo-width": 1.85,
				"text-halo-blur": 0.25,
			},
		}
	}

	if (layer.id === "roads_shields" && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_MEDIUM],
				"text-size": ["interpolate", ["linear"], ["zoom"], 8, 10.5, 10, 11.5, 14, 12.5, 18, 13.5],
				"symbol-spacing": 260,
			},
			paint: {
				...layer.paint,
				"text-color": "#1f2428",
				"text-halo-color": "#ffffff",
				"text-halo-width": 2,
				"text-halo-blur": 0.2,
			},
		}
	}

	if (layer.id === "places_country" && layer.type === "symbol") {
		const popRank: ExpressionSpecification = ["coalesce", ["get", "population_rank"], 0]

		return {
			...layer,
			layout: {
				...layer.layout,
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
			},
			paint: {
				...layer.paint,
				"text-color": "#24282c",
				"text-halo-color": "#ffffff",
				"text-halo-width": 2.3,
				"text-halo-blur": 0.3,
			},
		}
	}

	if (layer.id === "places_region" && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_MEDIUM],
				"text-letter-spacing": 0.14,
				"text-transform": "uppercase",
				"text-size": ["interpolate", ["linear"], ["zoom"], 3, 12, 6, 16, 9, 20],
			},
			paint: {
				...layer.paint,
				"text-color": "#4a4f54",
				"text-halo-color": "#ffffff",
				"text-halo-width": 2.2,
				"text-halo-blur": 0.3,
			},
		}
	}

	if (layer.id === "places_locality" && layer.type === "symbol") {
		const popRank: ExpressionSpecification = ["coalesce", ["get", "population_rank"], 0]

		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": ["case", [">=", popRank, 6], ["literal", [MAP_FONT_MEDIUM]], ["literal", [MAP_FONT_REGULAR]]],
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
			},
			paint: {
				...layer.paint,
				"text-color": ["step", popRank, "#3c4247", 6, "#262b30", 7, "#171a1d"],
				"text-halo-color": "#ffffff",
				"text-halo-width": 2.4,
				"text-halo-blur": 0.25,
			},
		}
	}

	if (layer.id.startsWith("places_") && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				...(layer.id === "places_subplace"
					? {
							"text-font": [MAP_FONT_MEDIUM],
							"text-size": ["interpolate", ["linear"], ["zoom"], 11, 11.5, 14, 15.5, 18, 22],
						}
					: {}),
			},
			paint: {
				...layer.paint,
				...(layer.id === "places_subplace" ? { "text-color": "#45423d" } : {}),
				"text-halo-color": "#ffffff",
				"text-halo-width": 2.2,
				"text-halo-blur": 0.25,
			},
		}
	}

	if (layer.id !== "address_label" || layer.type !== "symbol") return layer

	return {
		...layer,
		minzoom: 16,
		layout: {
			...layer.layout,
			"text-field": ["coalesce", ["get", "addr_housenumber"], ["get", "addr_block_number"]],
			"text-font": [MAP_FONT_MEDIUM],
			"text-size": ["interpolate", ["linear"], ["zoom"], 16, 10.5, 18, 12.5, 20, 14],
		},
		paint: {
			...layer.paint,
			"text-color": "#5c3b28",
			"text-halo-color": "#ffffff",
			"text-halo-width": 2,
			"text-halo-blur": 0.25,
		},
	}
}
