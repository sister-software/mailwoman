// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { layers } from "@protomaps/basemaps"
import type { ExpressionSpecification, LayerSpecification } from "maplibre-gl"

import { buildingColor, BuildingLayers } from "#base/buildings"
import { DistrictBoundaryLayer, DistrictLabelLayer } from "#base/districts"
import { InfrastructureLayers } from "#base/infrastructure"
import { LandUnderlayLayers, OceanCoastLayers, OceanIsobathLabelLayers, OceanLayers } from "#base/ocean"
import { expandGroundWidthLayers, legacyFilterToExpression, metersToPixelsCurve } from "#base/road-width"
import { HillshadeTileSetID } from "#base/terrain"
import {
	GuideMapPalette,
	MailwomanBaseFlavor,
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanCommercialTileSetID,
	MailwomanStreetsTileSetID,
} from "#base/theme"
import { NatureLandcoverLayer, TreeLayers } from "#base/trees"
import { MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"
import { LayerID } from "#styles/layers"

/**
 * Layer id for the hillshade raster, referenced by style definitions that draw terrain beneath the base map.
 */
export const HillsLayerID = LayerID(HillshadeTileSetID, "hills")

/**
 * Splits `layers()` into non-label and label groups.
 *
 * The interval between base geometry and labels holds water outlines, infrastructure, footprints and trees.
 *
 * `@protomaps/basemaps@5.x` doesn't expose a `noLabels` helper.
 * `labelsOnly: true` gives only the label layers.
 *
 * The full list minus that set yields the non-label group.
 */
const allBaseLayers = layers(MailwomanBaseTileSetID, MailwomanBaseFlavor, { lang: "en" })
const labelLayers = layers(MailwomanBaseTileSetID, MailwomanBaseFlavor, { lang: "en", labelsOnly: true })
const labelLayerIDs = new Set(labelLayers.map((layer) => layer.id))

/**
 * Major-road color by administrative class.
 *
 * Protomaps files national and prefectural roads under one `major_road` kind
 * and keeps the OSM class in `kind_detail`.
 * In Japanese OSM data, national routes are tagged `trunk` or `primary` and prefectural
 * roads `secondary` or `tertiary`, so the class picks orange or yellow.
 */
const isPrefecturalRoad: ExpressionSpecification = [
	"any",
	["==", ["get", "kind_detail"], "secondary"],
	// A `tertiary` road is a prefectural road only when it includes a route number.
	// Unnumbered `tertiary` roads are municipal and draw as white streets.
	["all", ["==", ["get", "kind_detail"], "tertiary"], ["has", "ref"]],
]

/**
 * Zoom at which guide-map road fills begin shifting into paved asphalt slate.
 */
const ASPHALT_START_ZOOM = 16.5

/**
 * Zoom at which paved street labels switch to uppercase pavement ink.
 */
const ASPHALT_LABEL_UPPERCASE_ZOOM = 16.75

/**
 * Zoom at which roads, sidewalk aprons, lane markings, and pavement labels complete the asphalt shift.
 */
const ASPHALT_END_ZOOM = 17

const PAVEMENT_LABEL_LAYER_IDS = new Set(["roads_labels_major", "roads_labels_minor", "roads_oneway", "roads_shields"])

const majorRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	[
		"case",
		["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]],
		GuideMapPalette.nationalRoad,
		isPrefecturalRoad,
		GuideMapPalette.prefecturalRoad,
		GuideMapPalette.road,
	],
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltMajor,
]

const highwayRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	GuideMapPalette.expressway,
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltMajor,
]

const minorRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	GuideMapPalette.road,
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltMinor,
]

const serviceRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	GuideMapPalette.road,
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltService,
]

/**
 * Edge color of a major road: the flavor's edge at city zoom, shifting to the
 * cream sidewalk apron at street zoom.
 */
const majorRoadEdge = (edge: unknown): ExpressionSpecification => [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	[
		"case",
		["any", ["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]], isPrefecturalRoad],
		edge as string,
		"rgba(0, 0, 0, 0)",
	],
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltSidewalk,
]

/**
 * Ground-meter sidewalk apron width (2.2 m) scaling at exact base-2 lockstep through
 * z24 alongside `expandGroundWidthLayers`'s `line-gap-width`.
 */
const sidewalkApronWidth: ExpressionSpecification = metersToPixelsCurve(2.2, {
	rampFromZoom: ASPHALT_START_ZOOM,
	rampFromPixels: 1,
})

const MAJOR_CASING_LAYER_IDS = new Set([
	"roads_major_casing_late",
	"roads_bridges_major_casing",
	"roads_tunnels_major_casing",
	"roads_highway_casing_late",
	"roads_bridges_highway_casing",
	"roads_link_casing",
	"roads_bridges_link_casing",
])

/**
 * Surface railway width.
 *
 * The hatched line is widest at city zoom, where a line stands for a whole route.
 * At street zoom each track is its own feature, so the line thins to a single track.
 */
const railWidth: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 9, 1, 12, 2.5, 14, 3, 15, 1.5, 18, 1.5]

/**
 * Zoom above which surface track draws as a plain thin line rather than a hatched route line.
 */
const RAIL_HATCH_MAXZOOM = 15

const MAJOR_ROAD_LAYER_IDS = new Set(["roads_major", "roads_bridges_major", "roads_tunnels_major"])
const HIGHWAY_ROAD_LAYER_IDS = new Set(["roads_highway", "roads_bridges_highway", "roads_tunnels_highway"])
const LINK_ROAD_LAYER_IDS = new Set(["roads_link", "roads_bridges_link", "roads_tunnels_link"])
const MINOR_ROAD_LAYER_IDS = new Set(["roads_minor", "roads_bridges_minor", "roads_tunnels_minor"])

/**
 * Street casings below the major class that become rounded cream sidewalk aprons at street zoom.
 */
const MINOR_SIDEWALK_CASING_IDS = new Set([
	"roads_minor_casing",
	"roads_minor_service_casing",
	"roads_bridges_minor_casing",
])

/**
 * Edges of non-paved paths and tunnels left hidden.
 */
const HIDDEN_CASING_LAYER_IDS = new Set([
	"roads_bridges_other_casing",
	"roads_tunnels_minor_casing",
	"roads_tunnels_other_casing",
])

/**
 * Footpaths and narrow lanes.
 *
 * The street map omits them until the blocks are large enough to show them.
 */
const PATH_LAYER_IDS = new Set(["roads_other", "roads_bridges_other", "roads_tunnels_other"])

const pathOpacity: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	13,
	0,
	15,
	1,
	ASPHALT_START_ZOOM,
	1,
	ASPHALT_END_ZOOM,
	["case", ["in", ["get", "kind_detail"], ["literal", ["crossing", "sidewalk"]]], 0, 1],
]

/**
 * Rewrites the Protomaps layers whose Japanese treatment needs more than one flavor color.
 */
/**
 * Land-use kinds the Protomaps styles leave undrawn: sports grounds, gardens and rice paddies.
 *
 * Drawn directly above the park fill, so a pitch or track inside a park sits on top of it.
 */
const GuideMapLanduseLayer: LayerSpecification = {
	id: "landuse_guide_map",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "landuse",
	filter: ["in", ["get", "kind"], ["literal", ["sports_centre", "stadium", "garden", "paddy", "pitch", "track"]]],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			["sports_centre", "stadium"],
			GuideMapPalette.sportsGround,
			"garden",
			GuideMapPalette.lawn,
			"paddy",
			GuideMapPalette.paddy,
			"pitch",
			GuideMapPalette.pitch,
			GuideMapPalette.track,
		],
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12, 1],
	},
	// Grounds draw first, then tracks, then the pitches inside them.
	layout: {
		"fill-sort-key": ["match", ["get", "kind"], ["sports_centre", "stadium", "paddy", "garden"], 0, "track", 1, 2],
	},
}

/**
 * Soft warm cream ground shading underlying clustered commercial corridors and retail areas.
 *
 * Drawn immediately before `landuse_park` so parks, lawns, roads and water stay crisp above it.
 */
const CommercialAreaLayer: LayerSpecification = {
	id: "landuse_commercial_area",
	type: "fill",
	source: MailwomanCommercialTileSetID,
	"source-layer": "landuse",
	minzoom: 11,
	filter: ["==", ["get", "kind"], "commercial_area"],
	paint: {
		"fill-color": GuideMapPalette.commercialGround,
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12, 0.72, 15, 0.85],
	},
}

function toGuideMapLayers(source: LayerSpecification): LayerSpecification[] {
	if (source.id === "landuse_park") return [CommercialAreaLayer, source, NatureLandcoverLayer, GuideMapLanduseLayer]

	// The Protomaps footprint fill reads footprints from the buildings source and uses the
	// warm commercial building palette when a footprint includes `commercial_tint`.
	if (source.id === "buildings" && source.type === "fill") {
		const fallbackFill = source.paint?.["fill-color"]

		const defaultColor: string | ExpressionSpecification =
			typeof fallbackFill === "string" || Array.isArray(fallbackFill) ? fallbackFill : GuideMapPalette.building

		return [
			{
				...source,
				source: MailwomanBuildingsTileSetID,
				paint: {
					...source.paint,
					"fill-color": ["case", ["has", "commercial_tint"], buildingColor, defaultColor],
				},
			},
		]
	}

	if (source.type !== "line") return [source]

	// Protomaps defaults to miter joins.
	// They draw road corners and bends as sharp points.
	// A road's body width follows its ground width at street zoom.
	if (source.id.startsWith("roads_")) {
		const rounded = {
			...source,
			layout: { ...source.layout, "line-join": "round" as const, "line-cap": "round" as const },
		}

		if (MAJOR_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": majorRoadColor } })
		}

		if (HIGHWAY_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": highwayRoadColor } })
		}

		if (LINK_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": majorRoadColor } })
		}

		if (MINOR_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": minorRoadColor } })
		}

		if (source.id === "roads_minor_service") {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": serviceRoadColor } })
		}

		if (MAJOR_CASING_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({
				...rounded,
				paint: {
					...rounded.paint,
					"line-color": majorRoadEdge(rounded.paint?.["line-color"]),
					"line-width": sidewalkApronWidth,
				},
			})
		}

		if (MINOR_SIDEWALK_CASING_IDS.has(source.id)) {
			return expandGroundWidthLayers({
				...rounded,
				paint: {
					...rounded.paint,
					"line-color": GuideMapPalette.asphaltSidewalk,
					"line-width": sidewalkApronWidth,
					"line-opacity": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0, ASPHALT_END_ZOOM, 1],
				},
			})
		}

		if (PATH_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-opacity": pathOpacity } })
		}

		if (HIDDEN_CASING_LAYER_IDS.has(source.id)) {
			return [{ ...rounded, layout: { ...rounded.layout, visibility: "none" } }]
		}

		if (source.id === "roads_rail") {
			// A Japanese railway is a dark line hatched with white dashes.
			// Track in a tunnel is a thin red dashed line at reduced opacity, drawn over the streets above it.
			const surface: ExpressionSpecification = ["all", ["==", ["get", "kind"], "rail"], ["!", ["has", "is_tunnel"]]]
			const tunnel: ExpressionSpecification = ["all", ["==", ["get", "kind"], "rail"], ["has", "is_tunnel"]]

			return [
				{
					...rounded,
					filter: surface,
					paint: { "line-color": GuideMapPalette.railway, "line-width": railWidth },
				},
				{
					...rounded,
					id: "roads_rail_hatch",
					minzoom: 11,
					maxzoom: RAIL_HATCH_MAXZOOM,
					filter: surface,
					paint: {
						"line-color": "#ffffff",
						"line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 1.6],
						"line-dasharray": [3, 3],
					},
				},
				{
					...rounded,
					id: "roads_rail_tunnel",
					minzoom: 12,
					filter: tunnel,
					paint: {
						"line-color": GuideMapPalette.subway,
						"line-opacity": 0.6,
						"line-width": ["interpolate", ["linear"], ["zoom"], 12, 1, 18, 2],
						"line-dasharray": [4, 3],
					},
				},
			]
		}

		return expandGroundWidthLayers(rounded)
	}

	const layer = source

	if (layer.id === "boundaries") {
		// A municipal boundary is a translucent red band under a dark dash-dot line.
		return [
			{
				...layer,
				id: "boundaries_band",
				paint: {
					"line-color": GuideMapPalette.boundaryBand,
					"line-opacity": 0.35,
					"line-width": ["interpolate", ["linear"], ["zoom"], 5, 0, 11, 3, 15, 5, 18, 8],
				},
			},
			{
				...layer,
				paint: {
					"line-color": GuideMapPalette.boundaryLine,
					"line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 16, 1.5],
					"line-dasharray": [6, 2, 1.5, 2],
				},
			},
		]
	}

	return [layer]
}

const nonLabelLayers = allBaseLayers.filter((layer) => !labelLayerIDs.has(layer.id)).flatMap(toGuideMapLayers)

/**
 * Micro street-furniture POI kinds deferred to very high street zoom (`z19.5+`) so benches
 * and bins do not crowd plaza and park views or displace venue labels.
 */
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

/**
 * Major geographic, park, transit, and cultural POI kinds that stay visible for orientation
 * in pitched 3D building views while street-level shops and restaurants wait for closer zoom.
 */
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

const STREET_FURNITURE_MIN_ZOOM = 19.5

function toGuideMapLabels(layer: LayerSpecification): LayerSpecification[] {
	if (layer.id === "pois" && layer.type === "symbol") {
		// The feature's kind selects the POI icon.
		// Kinds missing from the sprite map to a close category icon or the generic marker.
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
			"#3f6b2e",
			["in", ["get", "kind"], ["literal", ["aerodrome", "station", "ferry_terminal"]]],
			GuideMapPalette.stationName,
			["in", ["get", "kind"], ["literal", CULTURAL_LANDMARK_KINDS]],
			"#8a3f3a",
			["in", ["get", "kind"], ["literal", CIVIC_LANDMARK_KINDS]],
			"#3a3a3a",
			"#3a3a3a",
		]

		const crispHaloPaint = {
			...layer.paint,
			"text-halo-color": "#ffffff",
			"text-halo-width": 1.75,
			"text-halo-blur": 0.4,
		}

		// Order street furniture, commercial venues, then landmarks so MapLibre's reverse-order symbol
		// placement gives major buildings, parks, and transit priority over indoor cafes and shops.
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
					"symbol-sort-key": sortKey,
				},
				paint: crispHaloPaint,
			},
			{
				...layer,
				id: "pois_landmarks",
				// Match expanded landmark kinds (such as `gallery`) directly
				// instead of restricting to Protomaps' narrower default `kind` whitelist,
				// while keeping the `min_zoom` threshold and requiring a name.
				filter: ["all", isLandmark, minZoomFilter, ["any", ["has", "name"], ["has", "pgf:name"]]],
				layout: {
					...layer.layout,
					"icon-image": iconImage,
					"icon-padding": 6,
					"text-padding": 4,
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

/**
 * Rewrites the Protomaps label layers for the guide map.
 *
 * House numbers appear from street zoom in an upright face, where Protomaps
 * shows them only at z18 in italic.
 */
function toGuideMapLabel(layer: LayerSpecification): LayerSpecification {
	if (layer.id === "water_label_ocean" && layer.type === "symbol") {
		// Ocean and sea names sit directly over the bathymetry fills, where blue-on-blue loses contrast.
		// Light ink with a deep-ocean halo stays legible across shelf and abyssal water
		// and outranks the dimmer undersea labels beneath it.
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

		// Shift paved street labels to bold high-contrast white pavement ink while keeping park footpaths dark and compact.
		const pavementColor: ExpressionSpecification | string = isMinor
			? ["case", ["==", ["get", "kind"], "path"], baseTextColor, "#ffffff"]
			: "#ffffff"

		const pavementHalo: ExpressionSpecification | string = isMinor
			? ["case", ["==", ["get", "kind"], "path"], baseHaloColor, "rgba(52, 58, 62, 0.85)"]
			: "rgba(52, 58, 62, 0.85)"

		const streetTextSize: ExpressionSpecification = isMinor
			? [
					"interpolate",
					["linear"],
					["zoom"],
					15,
					10.5,
					16.2,
					12,
					17,
					["case", ["==", ["get", "kind"], "path"], 11, 14.5],
					18.5,
					["case", ["==", ["get", "kind"], "path"], 12.5, 17.5],
					20,
					["case", ["==", ["get", "kind"], "path"], 13.5, 20.5],
				]
			: ["interpolate", ["linear"], ["zoom"], 12, 10, 15, 12, 16.2, 13.5, 17, 15.5, 18.5, 18.5, 20, 22]

		return {
			...layer,
			layout: {
				...layer.layout,
				"text-font": [MAP_FONT_MEDIUM],
				"text-size": streetTextSize,
				"text-letter-spacing": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0.04, 17.2, 0.14],
				"text-transform": ["step", ["zoom"], "none", ASPHALT_LABEL_UPPERCASE_ZOOM, "uppercase"],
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
				"text-halo-width": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 1.5, ASPHALT_END_ZOOM, 1.15],
				"text-halo-blur": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0.5, ASPHALT_END_ZOOM, 0.35],
			},
		}
	}

	if (layer.id !== "address_label" || layer.type !== "symbol") return layer

	return {
		...layer,
		minzoom: 16,
		layout: {
			...layer.layout,
			// A Japanese address point may have a block number (番地) without a house number.
			"text-field": ["coalesce", ["get", "addr_housenumber"], ["get", "addr_block_number"]],
			"text-font": [MAP_FONT_REGULAR],
			"text-size": ["interpolate", ["linear"], ["zoom"], 16, 9, 18, 12],
		},
	}
}

/**
 * One-way arrows (一方通行), drawn along the street in the direction of travel.
 *
 * OSM draws a one-way way in its direction of travel, so an arrow placed along
 * the line points the right way.
 */
const OneWayArrowLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "oneway-arrows"),
	type: "symbol",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 16,
	filter: ["all", ["==", ["get", "oneway"], "yes"], ["!=", ["get", "kind"], "path"]],
	layout: {
		"symbol-placement": "line",
		"symbol-spacing": 120,
		"text-field": "→",
		"text-font": [MAP_FONT_REGULAR],
		"text-size": ["interpolate", ["linear"], ["zoom"], 16, 10, 19, 14],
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
	},
}

/**
 * The Protomaps land fill.
 * The land underlay precedes it.
 */
const EARTH_FILL_LAYER_ID = "earth"

/**
 * The Protomaps water fill.
 * The ocean layers precede it and the coast glow follows it.
 */
const WATER_FILL_LAYER_ID = "water"

/**
 * The municipal and regional boundary layers, drawn under the ocean fill.
 */
const SUB_NATIONAL_BOUNDARY_LAYER_IDS = new Set(["boundaries_band", "boundaries"])

/**
 * The land fill's color by zoom.
 *
 * Up to z7 the generalized land cover draws over the land fill, and its polygons stop short of the coast.
 * The land fill shows in that gap, so it takes the lawn color there and fades to the
 * ground color as the land cover fades out between z5 and z7.
 */
const earthFillColor: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	5,
	GuideMapPalette.lawn,
	7,
	GuideMapPalette.ground,
]

const subNationalBoundaryLayers = nonLabelLayers.filter((layer) => SUB_NATIONAL_BOUNDARY_LAYER_IDS.has(layer.id))

/**
 * Regional terrain hillshade drawn over land fills and beneath the ocean fill.
 *
 * Terrarium tiles encode 1-arc-minute ETOPO1 bathymetry through z10.
 * From z11 onward, Tilezen Joerd zeroes every ocean pixel.
 *
 * This layer draws before the opaque ocean fill so ocean slopes stay hidden.
 * ETOPO1 grid steps then stay off the sea floor without a z11 snap.
 */
const HillsLayer: LayerSpecification = {
	id: HillsLayerID,
	type: "hillshade",
	source: HillshadeTileSetID,
	minzoom: 7,
	// Street maps shade terrain at regional zoom and leave the city ground flat.
	maxzoom: 13,
	paint: {
		"hillshade-exaggeration": 0.15,
		"hillshade-accent-color": "#8a908c",
		"hillshade-shadow-color": "#5c625e",
		"hillshade-highlight-color": "#ffffff",
	},
}

/**
 * Places the ocean layers and land hillshade around the Protomaps fills.
 *
 * The opaque ocean fill covers land layers, hillshade and sub-national boundaries.
 * Depth shading draws over the ocean fill.
 *
 * Sub-national boundaries sit under the ocean fill to hide limits drawn at sea.
 * Lakes and rivers keep the Protomaps water fill.
 */
function withOceanLayers(layer: LayerSpecification): LayerSpecification[] {
	if (SUB_NATIONAL_BOUNDARY_LAYER_IDS.has(layer.id)) return []

	if (layer.id === EARTH_FILL_LAYER_ID && layer.type === "fill") {
		return [...LandUnderlayLayers, { ...layer, paint: { ...layer.paint, "fill-color": earthFillColor } }]
	}

	if (layer.id !== WATER_FILL_LAYER_ID || layer.type !== "fill") return [layer]

	const inlandWater: LayerSpecification = {
		...layer,
		filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "ocean"]],
		paint: { ...layer.paint, "fill-color": GuideMapPalette.water },
	}

	// The coast glow draws before inland water, so where a river polygon meets the ocean
	// polygon the river covers the glow along their shared edge.
	return [
		HillsLayer,
		DistrictBoundaryLayer,
		...subNationalBoundaryLayers,
		...OceanLayers,
		...OceanCoastLayers,
		inlandWater,
		FerryLayer,
	]
}

/**
 * Ferry routes: a dashed line over the water, from the `ferry` kind the build writes into `roads` from z11.
 */
const FerryLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "ferry"),
	type: "line",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 11,
	filter: ["==", ["get", "kind"], "ferry"],
	paint: {
		"line-color": GuideMapPalette.ferry,
		"line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 16, 2],
		"line-dasharray": [3, 2],
		"line-opacity": 0.8,
	},
}

const pavementLabelLayers = labelLayers.filter((layer) => PAVEMENT_LABEL_LAYER_IDS.has(layer.id))
const overlayLabelLayers = labelLayers.filter((layer) => !PAVEMENT_LABEL_LAYER_IDS.has(layer.id))

/**
 * Source layers that move to the separate streets tileset when the basemap splits into
 * geography (`earth`, `water`, `landcover`, `boundaries`) and streets archives.
 *
 * `address_label` also moves to the streets tileset because OSM address points build
 * into the streets archive's `buildings` layer with footprints disabled.
 */
const STREETS_SOURCE_LAYERS = new Set(["roads", "transit", "places", "pois", "landuse", "infrastructure"])

function assignStreetsSource(layer: LayerSpecification): LayerSpecification {
	if (!("source" in layer) || !("source-layer" in layer) || layer.source !== MailwomanBaseTileSetID) {
		return layer
	}

	const sourceLayer = String(layer["source-layer"])

	if (STREETS_SOURCE_LAYERS.has(sourceLayer) || layer.id === "address_label") {
		return { ...layer, source: MailwomanStreetsTileSetID }
	}

	return layer
}

const rawBaseLayers: LayerSpecification[] = [
	...nonLabelLayers.flatMap(withOceanLayers),
	{
		id: LayerID(MailwomanBaseTileSetID, "water-outline"),
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		filter: ["any", ["in", "water", "river", "lake", "other"]],
		paint: {
			"line-color": GuideMapPalette.waterEdge,
			"line-width": 1,
		},
	},
	...InfrastructureLayers,
	OneWayArrowLayer,
	...pavementLabelLayers.flatMap(toGuideMapLabels),
	...BuildingLayers,
	...TreeLayers,
	...OceanIsobathLabelLayers,
	DistrictLabelLayer,
	...overlayLabelLayers.flatMap(toGuideMapLabels),
]

/**
 * The base map's layer stack, in draw order: land, hillshade, sub-national boundaries, ocean
 * and inland water over them, then roads, pavement markings, buildings, trees, and overlay labels.
 */
export const BaseLayers: LayerSpecification[] = rawBaseLayers.map(assignStreetsSource)
