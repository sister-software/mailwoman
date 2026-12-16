// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	ExpressionSpecification,
	LayerSpecification,
	LineLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM, expandGroundWidthLayers, metersToPixelsCurve } from "#base/road-width"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import { AlpineTransitLayers, BackcountryTrailLayers, isBackcountryTrail } from "#base/trails"

const isPrefecturalRoad: ExpressionSpecification = [
	"any",
	["==", ["get", "kind_detail"], "secondary"],
	// Unnumbered tertiary roads are municipal and draw as white streets.
	["all", ["==", ["get", "kind_detail"], "tertiary"], ["has", "ref"]],
]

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

const majorRoadEdge = (edge: string): ExpressionSpecification => [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	[
		"case",
		["any", ["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]], isPrefecturalRoad],
		edge,
		"rgba(0, 0, 0, 0)",
	],
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltSidewalk,
]

const sidewalkApronWidth: ExpressionSpecification = metersToPixelsCurve(2.2, {
	rampFromZoom: ASPHALT_START_ZOOM,
	rampFromPixels: 1,
})

const isUrbanRailDetail: ExpressionSpecification = [
	"in",
	["coalesce", ["get", "kind_detail"], ""],
	["literal", ["subway", "light_rail", "tram", "monorail", "narrow_gauge", "funicular"]],
]

const railWidth: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 11, 2, 14, 2.8, 18, 3.2]

const railOpacity: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	11,
	0,
	11.6,
	["case", isUrbanRailDetail, 0, 1],
	12,
	["case", isUrbanRailDetail, 0, 1],
	12.6,
	1,
]

const railHatchWidth: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 11, 1.1, 14, 1.6, 18, 1.9]
const BRIDGE_PARAPET_COLOR = "#d4d0c7"
const BRIDGE_PEDESTRIAN_DECK_COLOR = "#f2efe8"

const pathColor: ExpressionSpecification = [
	"case",
	["==", ["get", "kind_detail"], "sidewalk"],
	GuideMapPalette.asphaltSidewalk,
	GuideMapPalette.path,
]

const pathOpacity: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	13,
	0,
	15,
	1,
	15.5,
	1,
	ASPHALT_START_ZOOM,
	["case", ["==", ["get", "kind_detail"], "crossing"], 0, 1],
]

const HIGHWAY_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	3,
	0,
	6,
	1.1,
	12,
	1.6,
	15,
	5,
	18,
	15,
]

const HIGHWAY_CASING_GAP_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	3,
	0,
	3.5,
	0.5,
	18,
	15,
]

const MAJOR_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	6,
	0,
	12,
	1.6,
	15,
	3,
	18,
	13,
]

const MAJOR_EARLY_CASING_GAP_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	7,
	0,
	7.5,
	0.5,
	18,
	13,
]

const BRIDGE_MAJOR_CASING_GAP_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	7,
	0,
	7.5,
	0.5,
	18,
	10,
]

const LINK_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	13,
	0,
	13.5,
	1,
	18,
	11,
]

const MINOR_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	11,
	0,
	12.5,
	0.5,
	15,
	2,
	18,
	11,
]

const SERVICE_WIDTH_CURVE: ExpressionSpecification = ["interpolate", ["exponential", 1.6], ["zoom"], 13, 0, 18, 8]

const PATH_SURFACE_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	14,
	0.5,
	20,
	12,
]

const PATH_TUNNEL_BRIDGE_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["exponential", 1.6],
	["zoom"],
	14,
	0,
	20,
	7,
]

function roadLine(
	id: string,
	filter: ExpressionSpecification,
	paint: NonNullable<LineLayerSpecification["paint"]>,
	options?: {
		readonly minzoom?: number
		readonly maxzoom?: number
		readonly cap?: "butt" | "round" | "square"
	}
): LineLayerSpecification {
	return {
		id,
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		...(options?.minzoom != null ? { minzoom: options.minzoom } : {}),
		...(options?.maxzoom != null ? { maxzoom: options.maxzoom } : {}),
		filter,
		layout: {
			"line-join": "round",
			"line-cap": options?.cap ?? "round",
		},
		paint,
	}
}

function bridgeShadowLayers(casing: LineLayerSpecification): LayerSpecification[] {
	const gapWidth = casing.paint?.["line-gap-width"]

	if (gapWidth == null) return []

	const shadowBase: LineLayerSpecification = {
		...casing,
		id: `${casing.id}--shadow`,
		minzoom: Math.max(casing.minzoom ?? 0, 15),
		layout: { ...casing.layout, "line-cap": "butt", "line-join": "round" },
		paint: {
			"line-color": "rgba(28, 36, 46, 0.44)",
			"line-width": gapWidth,
			"line-blur": ["interpolate", ["linear"], ["zoom"], 15, 2.5, 16, 4.5, 19, 8.5],
			"line-translate": [4, 5],
			"line-translate-anchor": "map",
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 15.75, 0.82, 17, 0.9],
		},
	}

	return expandGroundWidthLayers(shadowBase)
}

function withBridgeShadow(casing: LineLayerSpecification): LayerSpecification[] {
	return [...bridgeShadowLayers(casing), ...expandGroundWidthLayers(casing)]
}

/**
 * Airport runway and taxiway linear strokes drawn beneath airport runway polygons and water.
 */
export const AirportRunwayLayers: LayerSpecification[] = [
	...expandGroundWidthLayers(
		roadLine("roads_runway", ["==", ["get", "kind_detail"], "runway"], {
			"line-color": GuideMapPalette.railwayLand,
			"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 10, 0, 12, 4, 18, 30],
		})
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_taxiway",
			["==", ["get", "kind_detail"], "taxiway"],
			{
				"line-color": GuideMapPalette.railwayLand,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 13, 0, 13.5, 1, 15, 6],
			},
			{ minzoom: 13 }
		)
	),
]

/**
 * Underground road tunnels drawn above water and beneath building footprints.
 */
export const TunnelRoadLayers: LayerSpecification[] = [
	...expandGroundWidthLayers(
		roadLine("roads_tunnels_link_casing", ["all", ["has", "is_tunnel"], ["has", "is_link"]], {
			"line-color": GuideMapPalette.roadEdge,
			"line-dasharray": [3, 2],
			"line-gap-width": LINK_WIDTH_CURVE,
			"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0, 12.5, 1],
		})
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_tunnels_highway_casing",
			[
				"all",
				["has", "is_tunnel"],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "highway"],
				["!", ["has", "is_link"]],
			],
			{
				"line-color": GuideMapPalette.roadEdge,
				"line-dasharray": [6, 0.5],
				"line-gap-width": HIGHWAY_CASING_GAP_CURVE,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 7, 0, 7.5, 1, 20, 15],
			}
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_tunnels_other",
			["all", ["has", "is_tunnel"], ["in", ["get", "kind"], ["literal", ["other", "path"]]]],
			{
				"line-color": pathColor,
				"line-dasharray": [4.5, 0.5],
				"line-width": PATH_TUNNEL_BRIDGE_WIDTH_CURVE,
				"line-opacity": pathOpacity,
			}
		)
	),
	...expandGroundWidthLayers(
		roadLine("roads_tunnels_minor", ["all", ["has", "is_tunnel"], ["==", ["get", "kind"], "minor_road"]], {
			"line-color": minorRoadColor,
			"line-width": MINOR_WIDTH_CURVE,
		})
	),
	...expandGroundWidthLayers(
		roadLine("roads_tunnels_link", ["all", ["has", "is_tunnel"], ["has", "is_link"]], {
			"line-color": majorRoadColor,
			"line-width": LINK_WIDTH_CURVE,
		})
	),
	...expandGroundWidthLayers(
		roadLine("roads_tunnels_major", ["all", ["has", "is_tunnel"], ["==", ["get", "kind"], "major_road"]], {
			"line-color": majorRoadColor,
			"line-width": MAJOR_WIDTH_CURVE,
		})
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_tunnels_highway",
			["all", ["has", "is_tunnel"], ["==", ["get", "kind"], "highway"], ["!", ["has", "is_link"]]],
			{
				"line-color": highwayRoadColor,
				"line-width": HIGHWAY_WIDTH_CURVE,
			}
		)
	),
]

const surfaceRailFilter: ExpressionSpecification = [
	"all",
	["==", ["get", "kind"], "rail"],
	["!", ["has", "is_tunnel"]],
	["!", ["has", "is_bridge"]],
]

const bridgeRailFilter: ExpressionSpecification = ["all", ["==", ["get", "kind"], "rail"], ["has", "is_bridge"]]
const tunnelRailFilter: ExpressionSpecification = ["all", ["==", ["get", "kind"], "rail"], ["has", "is_tunnel"]]

/**
 * Surface roads, casings, paths, piers, and railways drawn above building footprints.
 */
export const SurfaceRoadLayers: LayerSpecification[] = [
	roadLine("roads_pier", ["==", ["get", "kind_detail"], "pier"], {
		"line-color": GuideMapPalette.railwayLand,
		"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0, 12.5, 0.5, 20, 16],
	}),
	...expandGroundWidthLayers(
		roadLine(
			"roads_minor_service_casing",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "minor_road"],
				["==", ["get", "kind_detail"], "service"],
			],
			{
				"line-color": GuideMapPalette.asphaltSidewalk,
				"line-gap-width": SERVICE_WIDTH_CURVE,
				"line-width": sidewalkApronWidth,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0, ASPHALT_END_ZOOM, 1],
			},
			{ minzoom: 13, cap: "butt" }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_minor_casing",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "minor_road"],
				["!=", ["get", "kind_detail"], "service"],
			],
			{
				"line-color": GuideMapPalette.asphaltSidewalk,
				"line-gap-width": MINOR_WIDTH_CURVE,
				"line-width": sidewalkApronWidth,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0, ASPHALT_END_ZOOM, 1],
			},
			{ cap: "butt" }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_major_casing_late",
			["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], ["==", ["get", "kind"], "major_road"]],
			{
				"line-color": majorRoadEdge(GuideMapPalette.classedRoadEdge),
				"line-gap-width": MAJOR_WIDTH_CURVE,
				"line-width": sidewalkApronWidth,
			},
			{ minzoom: 12, cap: "butt" }
		)
	),
	...BackcountryTrailLayers,
	...expandGroundWidthLayers(
		roadLine(
			"roads_other",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["in", ["get", "kind"], ["literal", ["other", "path"]]],
				["!=", ["get", "kind_detail"], "pier"],
				["!", isBackcountryTrail],
			],
			{
				"line-color": pathColor,
				"line-width": PATH_SURFACE_WIDTH_CURVE,
				"line-opacity": pathOpacity,
			}
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_link",
			["has", "is_link"],
			{
				"line-color": majorRoadColor,
				"line-width": LINK_WIDTH_CURVE,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 13.5, 1],
			},
			{ minzoom: 12.5 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_minor_service",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "minor_road"],
				["==", ["get", "kind_detail"], "service"],
			],
			{
				"line-color": serviceRoadColor,
				"line-width": SERVICE_WIDTH_CURVE,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.8, 1],
			},
			{ minzoom: 13 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_minor",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "minor_road"],
				["!=", ["get", "kind_detail"], "service"],
			],
			{
				"line-color": minorRoadColor,
				"line-width": MINOR_WIDTH_CURVE,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.8, 1],
			},
			{ minzoom: 12 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_major_casing_early",
			["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], ["==", ["get", "kind"], "major_road"]],
			{
				"line-color": "#d9c983",
				"line-gap-width": MAJOR_EARLY_CASING_GAP_CURVE,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 1],
			},
			{ maxzoom: 12 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_major",
			["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], ["==", ["get", "kind"], "major_road"]],
			{
				"line-color": majorRoadColor,
				"line-width": MAJOR_WIDTH_CURVE,
			}
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_highway_casing_early",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "highway"],
				["!", ["has", "is_link"]],
			],
			{
				"line-color": "#bf6c4e",
				"line-gap-width": HIGHWAY_CASING_GAP_CURVE,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 7, 0, 7.5, 1],
			},
			{ maxzoom: 12 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_highway",
			[
				"all",
				["!", ["has", "is_tunnel"]],
				["!", ["has", "is_bridge"]],
				["==", ["get", "kind"], "highway"],
				["!", ["has", "is_link"]],
			],
			{
				"line-color": highwayRoadColor,
				"line-width": HIGHWAY_WIDTH_CURVE,
			}
		)
	),
	roadLine(
		"roads_rail",
		surfaceRailFilter,
		{
			"line-color": GuideMapPalette.railway,
			"line-width": railWidth,
			"line-opacity": railOpacity,
		},
		{ minzoom: 11, cap: "butt" }
	),
	roadLine(
		"roads_rail_hatch",
		surfaceRailFilter,
		{
			"line-color": "#ffffff",
			"line-width": railHatchWidth,
			"line-dasharray": [3.5, 3.5],
			"line-opacity": railOpacity,
		},
		{ minzoom: 11, cap: "butt" }
	),
	roadLine(
		"roads_rail_tunnel",
		tunnelRailFilter,
		{
			"line-color": GuideMapPalette.subway,
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 0.6],
			"line-width": ["interpolate", ["linear"], ["zoom"], 12, 1, 18, 2],
			"line-dasharray": [4, 3],
		},
		{ minzoom: 12, cap: "butt" }
	),
	...AlpineTransitLayers,
]

/**
 * Elevated bridge decks, parapet casings, and drop shadows drawn above surface road markings.
 */
export const BridgeRoadLayers: LayerSpecification[] = [
	...withBridgeShadow(
		roadLine(
			"roads_bridges_other_casing",
			["all", ["has", "is_bridge"], ["in", ["get", "kind"], ["literal", ["other", "path"]]]],
			{
				"line-color": BRIDGE_PARAPET_COLOR,
				"line-gap-width": PATH_TUNNEL_BRIDGE_WIDTH_CURVE,
				"line-width": metersToPixelsCurve(0.7, { rampFromZoom: 14, rampFromPixels: 1.1 }),
				"line-opacity": pathOpacity,
			},
			{ minzoom: 12, cap: "square" }
		)
	),
	...withBridgeShadow(
		roadLine(
			"roads_bridges_link_casing",
			["all", ["has", "is_bridge"], ["has", "is_link"]],
			{
				"line-color": BRIDGE_PARAPET_COLOR,
				"line-gap-width": LINK_WIDTH_CURVE,
				"line-width": metersToPixelsCurve(0.85, { rampFromZoom: 13, rampFromPixels: 1.1 }),
			},
			{ minzoom: 12, cap: "square" }
		)
	),
	...withBridgeShadow(
		roadLine(
			"roads_bridges_minor_casing",
			["all", ["has", "is_bridge"], ["==", ["get", "kind"], "minor_road"]],
			{
				"line-color": GuideMapPalette.asphaltSidewalk,
				"line-gap-width": MINOR_WIDTH_CURVE,
				"line-width": sidewalkApronWidth,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0, ASPHALT_END_ZOOM, 1],
			},
			{ minzoom: 12, cap: "square" }
		)
	),
	...withBridgeShadow(
		roadLine(
			"roads_bridges_major_casing",
			["all", ["has", "is_bridge"], ["==", ["get", "kind"], "major_road"]],
			{
				"line-color": majorRoadEdge(GuideMapPalette.roadEdge),
				"line-gap-width": BRIDGE_MAJOR_CASING_GAP_CURVE,
				"line-width": sidewalkApronWidth,
			},
			{ minzoom: 12, cap: "square" }
		)
	),
	roadLine(
		"roads_bridges_other",
		["all", ["has", "is_bridge"], ["in", ["get", "kind"], ["literal", ["other", "path"]]]],
		{
			"line-color": BRIDGE_PEDESTRIAN_DECK_COLOR,
			"line-width": metersToPixelsCurve(4.5, { rampFromZoom: 14, rampFromPixels: 2.2 }),
			"line-opacity": pathOpacity,
		},
		{ minzoom: 12, cap: "butt" }
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_bridges_minor",
			["all", ["has", "is_bridge"], ["==", ["get", "kind"], "minor_road"]],
			{
				"line-color": minorRoadColor,
				"line-width": MINOR_WIDTH_CURVE,
			},
			{ minzoom: 12 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_bridges_link",
			["all", ["has", "is_bridge"], ["has", "is_link"]],
			{
				"line-color": majorRoadColor,
				"line-width": LINK_WIDTH_CURVE,
			},
			{ minzoom: 12 }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_bridges_major",
			["all", ["has", "is_bridge"], ["==", ["get", "kind"], "major_road"]],
			{
				"line-color": majorRoadColor,
				"line-width": MAJOR_WIDTH_CURVE,
			},
			{ minzoom: 12 }
		)
	),
	...withBridgeShadow(
		roadLine(
			"roads_bridges_highway_casing",
			["all", ["has", "is_bridge"], ["==", ["get", "kind"], "highway"], ["!", ["has", "is_link"]]],
			{
				"line-color": BRIDGE_PARAPET_COLOR,
				"line-gap-width": HIGHWAY_CASING_GAP_CURVE,
				"line-width": metersToPixelsCurve(0.85, { rampFromZoom: 13, rampFromPixels: 1.1 }),
			},
			{ minzoom: 12, cap: "square" }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_bridges_highway",
			["all", ["has", "is_bridge"], ["==", ["get", "kind"], "highway"], ["!", ["has", "is_link"]]],
			{
				"line-color": highwayRoadColor,
				"line-width": HIGHWAY_WIDTH_CURVE,
			}
		)
	),
	roadLine(
		"roads_bridges_rail",
		bridgeRailFilter,
		{
			"line-color": GuideMapPalette.railway,
			"line-width": railWidth,
			"line-opacity": railOpacity,
		},
		{ minzoom: 11, cap: "butt" }
	),
	roadLine(
		"roads_bridges_rail_hatch",
		bridgeRailFilter,
		{
			"line-color": "#ffffff",
			"line-width": railHatchWidth,
			"line-dasharray": [3.5, 3.5],
			"line-opacity": railOpacity,
		},
		{ minzoom: 11, cap: "butt" }
	),
]
