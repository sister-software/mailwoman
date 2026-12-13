// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Guide-map symbol label styling for POIs, landmarks, streets, shields, places,
 *   house numbers, and one-way directional arrows.
 */

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { legacyFilterToExpression } from "#base/road-width"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { MAP_FONT_MEDIUM } from "#styles/fonts"
import { LayerID } from "#styles/layers"

const ASPHALT_START_ZOOM = 16.5
const ASPHALT_LABEL_UPPERCASE_ZOOM = 17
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

/**
 * One-way directional arrows drawn along non-path streets in the direction of travel.
 */
export const OneWayArrowLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "oneway-arrows"),
	type: "symbol",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 16,
	filter: ["all", ["==", ["get", "oneway"], "yes"], ["!=", ["get", "kind"], "path"]],
	layout: {
		"symbol-placement": "line",
		"symbol-spacing": 110,
		"text-field": "→",
		"text-font": [MAP_FONT_MEDIUM],
		"text-size": ["interpolate", ["linear"], ["zoom"], 16, 13, 18, 16, 20, 18],
		"text-keep-upright": false,
		"text-rotation-alignment": "map",
	},
	paint: {
		"text-color": [
			"interpolate",
			["linear"],
			["zoom"],
			16.65,
			GuideMapPalette.oneway,
			16.82,
			GuideMapPalette.asphaltOneway,
		],
		"text-halo-color": [
			"interpolate",
			["linear"],
			["zoom"],
			16.65,
			"rgba(255, 255, 255, 0.85)",
			16.82,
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

		const isMicroFurniture: ExpressionSpecification = ["in", ["get", "kind"], ["literal", MICRO_STREET_FURNITURE_KINDS]]
		const isLandmark: ExpressionSpecification = ["in", ["get", "kind"], ["literal", LANDMARK_POI_KINDS]]
		const minZoomFilter: ExpressionSpecification = [">=", ["zoom"], ["coalesce", ["get", "min_zoom"], 15]]
		const sortKey: ExpressionSpecification = ["coalesce", ["get", "min_zoom"], 16]
		const baseFilter = layer.filter ? [legacyFilterToExpression(layer.filter)] : []

		const landmarkTextColor: ExpressionSpecification = [
			"case",
			["in", ["get", "kind"], ["literal", ["beach", "forest", "marina", "park", "peak", "zoo", "garden"]]],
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
					"icon-image": iconImage,
					"icon-padding": 6,
					"text-padding": 4,
					"text-font": [MAP_FONT_MEDIUM],
					"text-size": ["interpolate", ["linear"], ["zoom"], 14, 11.5, 17, 13, 19, 15],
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
			paint: {
				...layer.paint,
				"text-color": "#f4fbff",
				"text-halo-color": "rgba(14, 58, 112, 0.78)",
				"text-halo-width": 1.5,
				"text-halo-blur": 0.5,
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
				"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0.04, 17.2, 0.12],
				"text-transform": ["step", ["zoom"], "none", ASPHALT_LABEL_UPPERCASE_ZOOM, "uppercase"],
			},
			paint: {
				...layer.paint,
				"text-color": ["interpolate", ["linear"], ["zoom"], 16.65, baseTextColor, 16.82, pavementColor],
				"text-halo-color": ["interpolate", ["linear"], ["zoom"], 16.65, baseHaloColor, 16.82, pavementHalo],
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
				"text-size": ["interpolate", ["linear"], ["zoom"], 10, 9.5, 16, 11],
			},
			paint: {
				...layer.paint,
				"text-halo-color": "#ffffff",
				"text-halo-width": 1.5,
				"text-halo-blur": 0.25,
			},
		}
	}

	if (layer.id.startsWith("places_") && layer.type === "symbol") {
		return {
			...layer,
			layout: {
				...layer.layout,
				...(layer.id === "places_subplace" ? { "text-font": [MAP_FONT_MEDIUM] } : {}),
			},
			paint: {
				...layer.paint,
				...(layer.id === "places_subplace" ? { "text-color": "#45423d" } : {}),
				"text-halo-color": "#ffffff",
				"text-halo-width": 2,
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
