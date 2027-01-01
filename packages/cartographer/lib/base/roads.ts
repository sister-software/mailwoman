// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	ExpressionSpecification,
	LayerSpecification,
	LineLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import {
	buildFixedGroundWidthLayer,
	expandGroundWidthLayers,
	type GroundWidthExpansionOptions,
	metersToPixelsCurve,
	SURFACE_CARRIAGEWAY_BUCKETS,
	type SurfaceCarriagewayBucket,
} from "#base/road-width"
import { buildRoadExpressions, resolveRoadLook } from "#base/roads/expressions"
import { GuideMapPalette, MailwomanBaseTileSetID } from "#base/theme"
import {
	AlpineTransitLayers,
	BackcountryTrailCasingLayer,
	BackcountryTrailLayers,
	isBackcountryTrail,
	TRAIL_OUTLINE_COLOR,
} from "#base/trails"
import { type BuiltinLayerToggleKey, withLayerToggle } from "#layer-toggles"
import type { LookConfig } from "#look/types"

const majorMinorSortKey: ExpressionSpecification = [
	"case",
	["==", ["get", "kind"], "major_road"],
	2,
	["==", ["get", "kind_detail"], "service"],
	0,
	1,
]

const highwayLinkSortKey: ExpressionSpecification = ["case", ["has", "is_link"], 0, 1]

const railWidth: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 11, 2, 14, 2.8, 18, 3.2]
const railHatchWidth: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 11, 1.1, 14, 1.6, 18, 1.9]
const BRIDGE_PARAPET_COLOR = "#d4d0c7"
const BRIDGE_PEDESTRIAN_DECK_COLOR = "#f2efe8"

const expCurve = (...stops: number[]): ExpressionSpecification =>
	["interpolate", ["exponential", 1.6], ["zoom"], ...stops] as ExpressionSpecification

const HIGHWAY_WIDTH_CURVE = expCurve(3, 0, 6, 1.1, 12, 1.6, 15, 5, 18, 15)
const HIGHWAY_CASING_GAP_CURVE = expCurve(3, 0, 3.5, 0.5, 18, 15)
const MAJOR_WIDTH_CURVE = expCurve(6, 0, 12, 1.6, 15, 3, 18, 13)
const MAJOR_EARLY_CASING_GAP_CURVE = expCurve(7, 0, 7.5, 0.5, 18, 13)
const BRIDGE_MAJOR_CASING_GAP_CURVE = expCurve(7, 0, 7.5, 0.5, 18, 10)
const LINK_WIDTH_CURVE = expCurve(13, 0, 13.5, 1, 18, 11)
const MINOR_WIDTH_CURVE = expCurve(11, 0, 12.5, 0.5, 15, 2, 18, 11)
const SERVICE_WIDTH_CURVE = expCurve(13, 0, 18, 8)
const PATH_SURFACE_WIDTH_CURVE = expCurve(14, 0.5, 20, 12)
const PATH_TUNNEL_BRIDGE_WIDTH_CURVE = expCurve(14, 0, 20, 7)

function roadLine(
	id: string,
	filter: ExpressionSpecification,
	paint: NonNullable<LineLayerSpecification["paint"]>,
	options: {
		readonly toggle: BuiltinLayerToggleKey
		readonly minzoom?: number
		readonly maxzoom?: number
		readonly cap?: "butt" | "round" | "square"
		readonly sortKey?: ExpressionSpecification
		readonly visibility?: "visible" | "none"
	}
): LineLayerSpecification {
	return withLayerToggle(
		{
			id,
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			...(options.minzoom != null ? { minzoom: options.minzoom } : {}),
			...(options.maxzoom != null ? { maxzoom: options.maxzoom } : {}),
			filter,
			layout: {
				"line-join": "round",
				"line-cap": options.cap ?? "round",
				...(options.sortKey ? { "line-sort-key": options.sortKey } : {}),
				...(options.visibility ? { visibility: options.visibility } : {}),
			},
			paint,
		},
		options.toggle
	)
}

function bridgeShadowLayers(casing: LineLayerSpecification, shadowMeters?: number): LayerSpecification[] {
	const gapWidth = casing.paint?.["line-gap-width"]

	if (gapWidth == null) return []

	const shadowBase: LineLayerSpecification = {
		...casing,
		id: `${casing.id}--shadow`,
		minzoom: Math.max(casing.minzoom ?? 0, 14),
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

	// Blurred bridge drop shadows need one unsplit pass per bridge class rather than per-width splits.
	return expandGroundWidthLayers(shadowBase, { splitBuckets: false, fixedMeters: shadowMeters })
}

function withBridgeShadow(
	casing: LineLayerSpecification,
	options?: GroundWidthExpansionOptions & { readonly shadowMeters?: number }
): LayerSpecification[] {
	return [...bridgeShadowLayers(casing, options?.shadowMeters), ...expandGroundWidthLayers(casing, options)]
}

/**
 * Airport runway and taxiway linear strokes drawn beneath airport runway polygons and water.
 */
export const AirportRunwayLayers: LayerSpecification[] = [
	...expandGroundWidthLayers(
		roadLine(
			"roads_runway",
			["==", ["get", "kind_detail"], "runway"],
			{
				"line-color": GuideMapPalette.railwayLand,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 10, 0, 12, 4, 18, 30],
			},
			{ toggle: "airports" }
		)
	),
	...expandGroundWidthLayers(
		roadLine(
			"roads_taxiway",
			["==", ["get", "kind_detail"], "taxiway"],
			{
				"line-color": GuideMapPalette.railwayLand,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 13, 0, 13.5, 1, 15, 6],
			},
			{ toggle: "airports", minzoom: 13 }
		)
	),
]

const tunnelHighwayLinkFilter: ExpressionSpecification = [
	"all",
	["has", "is_tunnel"],
	["!", ["has", "is_bridge"]],
	["any", ["==", ["get", "kind"], "highway"], ["has", "is_link"]],
]

const tunnelMajorMinorFilter: ExpressionSpecification = [
	"all",
	["has", "is_tunnel"],
	["!", ["has", "is_bridge"]],
	["!", ["has", "is_link"]],
	["in", ["get", "kind"], ["literal", ["major_road", "minor_road"]]],
]

const surfaceFilter = (...clauses: ExpressionSpecification[]): ExpressionSpecification =>
	["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], ...clauses] as ExpressionSpecification

const surfaceMajorFilter = surfaceFilter(["!", ["has", "is_link"]], ["==", ["get", "kind"], "major_road"])
const surfaceHighwayFilter = surfaceFilter(["==", ["get", "kind"], "highway"], ["!", ["has", "is_link"]])

const surfaceMajorMinorFilter = surfaceFilter(
	["!", ["has", "is_link"]],
	["in", ["get", "kind"], ["literal", ["major_road", "minor_road"]]]
)

const surfaceMajorMinorCasingFilter = surfaceFilter(
	["!", ["has", "is_link"]],
	["in", ["get", "kind"], ["literal", ["major_road", "minor_road"]]],
	["!=", ["get", "kind_detail"], "service"]
)

const bridgeMajorMinorFilter: ExpressionSpecification = [
	"all",
	["has", "is_bridge"],
	["!", ["has", "is_link"]],
	["in", ["get", "kind"], ["literal", ["major_road", "minor_road"]]],
]

const bridgeHighwayLinkFilter: ExpressionSpecification = [
	"all",
	["has", "is_bridge"],
	["any", ["==", ["get", "kind"], "highway"], ["has", "is_link"]],
]

const ACTIVE_RAIL_TRACK_DETAILS = [
	"rail",
	"light_rail",
	"subway",
	"tram",
	"narrow_gauge",
	"monorail",
	"funicular",
	"miniature",
	"preserved",
] as const

const activeRailTrackFilter: ExpressionSpecification = [
	"all",
	["==", ["get", "kind"], "rail"],
	["in", ["get", "kind_detail"], ["literal", [...ACTIVE_RAIL_TRACK_DETAILS]]],
]

const surfaceRailFilter: ExpressionSpecification = [
	"all",
	activeRailTrackFilter,
	["!", ["has", "is_tunnel"]],
	["!", ["has", "is_bridge"]],
]

const bridgeRailFilter: ExpressionSpecification = ["all", activeRailTrackFilter, ["has", "is_bridge"]]
const tunnelRailFilter: ExpressionSpecification = ["all", activeRailTrackFilter, ["has", "is_tunnel"]]

const TUNNEL_HANDOFF_END_ZOOM = 12.6

const TUNNEL_HANDOFF_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	12,
	1,
	TUNNEL_HANDOFF_END_ZOOM,
	0,
]

const MAJOR_TERTIARY_FADE_OPACITY: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	11,
	["case", ["==", ["get", "kind_detail"], "tertiary"], 0, 1],
	11.6,
	1,
]

const MINOR_FADE_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 12, 0, 12.8, 1]
const SERVICE_FADE_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 13, 0, 13.8, 1]

const SURFACE_BUCKET_CURVES: Record<
	SurfaceCarriagewayBucket["key"],
	{ readonly widthCurve: ExpressionSpecification; readonly fillOpacity: ExpressionSpecification }
> = {
	service: { widthCurve: SERVICE_WIDTH_CURVE, fillOpacity: SERVICE_FADE_OPACITY },
	minor: { widthCurve: MINOR_WIDTH_CURVE, fillOpacity: MINOR_FADE_OPACITY },
	major: { widthCurve: MAJOR_WIDTH_CURVE, fillOpacity: MAJOR_TERTIARY_FADE_OPACITY },
	wide: { widthCurve: MAJOR_WIDTH_CURVE, fillOpacity: MAJOR_TERTIARY_FADE_OPACITY },
	boulevard: { widthCurve: MAJOR_WIDTH_CURVE, fillOpacity: MAJOR_TERTIARY_FADE_OPACITY },
}

const SURFACE_MAJOR_MINOR_BUCKETS = SURFACE_CARRIAGEWAY_BUCKETS.map((bucket) => ({
	...bucket,
	...SURFACE_BUCKET_CURVES[bucket.key],
}))

/**
 * Builds tunnel, surface, and bridge road layer sets parameterized by an optional `LookConfig`.
 */
export function createRoadLayerSets(
	lookConfig?: LookConfig,
	options?: { surfaceGreenways?: readonly LayerSpecification[] }
): {
	readonly tunnel: LayerSpecification[]
	readonly surface: LayerSpecification[]
	readonly bridge: LayerSpecification[]
} {
	const look = resolveRoadLook(lookConfig)
	const expr = buildRoadExpressions(look)
	const expandOpts = look.widthScale ? { widthScale: look.widthScale } : {}
	const casingOpacity = look.casingOpacityScale

	const tunnel: LayerSpecification[] = [
		...expandGroundWidthLayers(
			roadLine(
				"roads_tunnels_highway_casing",
				tunnelHighwayLinkFilter,
				{
					"line-color": look.roadEdge,
					"line-dasharray": [6, 0.5],
					"line-gap-width": HIGHWAY_CASING_GAP_CURVE,
					"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 7, 0, 7.5, 1, 20, 15],
					"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, TUNNEL_HANDOFF_END_ZOOM, casingOpacity],
				},
				{ toggle: "highways", minzoom: 12 }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_tunnels_other",
				["all", ["has", "is_tunnel"], ["in", ["get", "kind"], ["literal", ["other", "path"]]]],
				{
					"line-color": expr.pathColor,
					"line-dasharray": [4.5, 0.5],
					"line-width": PATH_TUNNEL_BRIDGE_WIDTH_CURVE,
					"line-opacity": expr.pathOpacity,
				},
				{ toggle: "paths-trails", minzoom: 13 }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_tunnels_major",
				tunnelMajorMinorFilter,
				{
					"line-color": expr.majorMinorRoadColor,
					"line-width": MAJOR_WIDTH_CURVE,
					"line-opacity": 0.38,
				},
				{ toggle: "roads", minzoom: 11, sortKey: majorMinorSortKey }
			),
			{ splitBuckets: false, fixedMeters: 8, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_tunnels_highway",
				tunnelHighwayLinkFilter,
				{
					"line-color": expr.highwayLinkRoadColor,
					"line-width": HIGHWAY_WIDTH_CURVE,
					"line-opacity": 0.38,
				},
				{ toggle: "highways", minzoom: 10, sortKey: highwayLinkSortKey }
			),
			{ splitBuckets: false, ...expandOpts }
		),
	]

	const surfaceUnifiedCasings: LayerSpecification[] = SURFACE_MAJOR_MINOR_BUCKETS.map((bucket) =>
		buildFixedGroundWidthLayer(
			roadLine(
				bucket.casingID,
				surfaceMajorMinorCasingFilter,
				{
					"line-color": expr.majorRoadEdge(GuideMapPalette.classedRoadEdge),
					"line-gap-width": bucket.widthCurve,
					"line-width": expr.sidewalkApronWidth,
					...(casingOpacity !== 1 ? { "line-opacity": casingOpacity } : {}),
				},
				{ toggle: "roads", minzoom: bucket.casingMinzoom, cap: "butt" }
			),
			bucket.roadClass,
			bucket.meters,
			{
				minMeters: bucket.minMeters,
				maxMeters: bucket.maxMeters,
				overviewMeters: bucket.overviewMeters,
				...expandOpts,
			}
		)
	)

	const surfaceUnifiedFills: LayerSpecification[] = SURFACE_MAJOR_MINOR_BUCKETS.map((bucket) =>
		buildFixedGroundWidthLayer(
			roadLine(
				bucket.fillID,
				surfaceMajorMinorFilter,
				{
					"line-color": expr.majorMinorRoadColor,
					"line-width": bucket.widthCurve,
					"line-opacity": bucket.fillOpacity,
				},
				// Butt caps prevent wider terminating streets from bulging round caps past narrower through-streets.
				{
					toggle: "roads",
					...(bucket.fillMinzoom != null ? { minzoom: bucket.fillMinzoom } : {}),
					sortKey: majorMinorSortKey,
					cap: "butt",
				}
			),
			bucket.roadClass,
			bucket.meters,
			{
				minMeters: bucket.minMeters,
				maxMeters: bucket.maxMeters,
				overviewMeters: bucket.overviewMeters,
				...expandOpts,
			}
		)
	)

	const surface: LayerSpecification[] = [
		roadLine(
			"roads_pier",
			["==", ["get", "kind_detail"], "pier"],
			{
				"line-color": GuideMapPalette.railwayLand,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0, 12.5, 0.5, 20, 16],
			},
			{ toggle: "land-use", minzoom: 12 }
		),
		...surfaceUnifiedCasings,
		BackcountryTrailCasingLayer,
		...expandGroundWidthLayers(
			roadLine(
				"roads_other_casing",
				surfaceFilter(
					["in", ["get", "kind"], ["literal", ["other", "path"]]],
					["!=", ["get", "kind_detail"], "pier"],
					["!=", ["get", "kind_detail"], "sidewalk"],
					["!=", ["get", "kind_detail"], "cycleway"],
					["!=", ["get", "kind_detail"], "steps"],
					["!", isBackcountryTrail]
				),
				{
					"line-color": TRAIL_OUTLINE_COLOR,
					"line-gap-width": PATH_SURFACE_WIDTH_CURVE,
					"line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.7, 16, 0.9, 19, 1.1, 22, 1.3],
					"line-opacity": expr.pathOpacity,
				},
				{ toggle: "paths-trails", minzoom: 13 }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		...BackcountryTrailLayers,
		...expandGroundWidthLayers(
			roadLine(
				"roads_other_sidewalk",
				surfaceFilter(
					["in", ["get", "kind"], ["literal", ["other", "path"]]],
					["==", ["get", "kind_detail"], "sidewalk"]
				),
				{
					"line-color": look.sidewalkApron,
					"line-width": PATH_SURFACE_WIDTH_CURVE,
					"line-opacity": expr.pathOpacity,
				},
				{ toggle: "paths-trails", minzoom: 14, cap: "butt" }
			),
			{ splitBuckets: false, fixedMeters: 2.2, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_other",
				surfaceFilter(
					["in", ["get", "kind"], ["literal", ["other", "path"]]],
					["!=", ["get", "kind_detail"], "pier"],
					["!=", ["get", "kind_detail"], "sidewalk"],
					["!=", ["get", "kind_detail"], "steps"],
					["!", isBackcountryTrail]
				),
				{
					"line-color": expr.pathColor,
					"line-width": PATH_SURFACE_WIDTH_CURVE,
					"line-opacity": expr.pathOpacity,
				},
				{ toggle: "paths-trails", minzoom: 13 }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		...(options?.surfaceGreenways ?? []),
		...expandGroundWidthLayers(
			roadLine(
				"roads_link",
				surfaceFilter(["has", "is_link"]),
				{
					"line-color": expr.majorRoadColor,
					"line-width": LINK_WIDTH_CURVE,
					"line-opacity": ["interpolate", ["linear"], ["zoom"], 12.5, 0, 13.5, 1],
				},
				{ toggle: "highways", minzoom: 12.5 }
			),
			expandOpts
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_major_casing_early",
				surfaceMajorFilter,
				{
					"line-color": expr.majorRoadEdge("#d9c983"),
					"line-gap-width": MAJOR_EARLY_CASING_GAP_CURVE,
					"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 1],
					// Match roads_major's z11..11.6 tertiary fade so casings never draw without a fill.
					"line-opacity": [
						"interpolate",
						["linear"],
						["zoom"],
						11,
						["case", ["==", ["get", "kind_detail"], "tertiary"], 0, casingOpacity],
						11.6,
						casingOpacity,
					],
				},
				{ toggle: "roads", maxzoom: 12 }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		...surfaceUnifiedFills,
		// Streets tiles start emitting `is_tunnel` at z12.
		// Fade tunnel segments from over to under surface streets across z12.0–12.6.
		...expandGroundWidthLayers(
			roadLine(
				"roads_tunnels_major_handoff",
				tunnelMajorMinorFilter,
				{
					"line-color": expr.majorMinorGuideColor,
					"line-width": MAJOR_WIDTH_CURVE,
					"line-opacity": TUNNEL_HANDOFF_OPACITY,
				},
				{ toggle: "roads", minzoom: 12, maxzoom: TUNNEL_HANDOFF_END_ZOOM, sortKey: majorMinorSortKey }
			),
			{ splitBuckets: false, fixedMeters: 8, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_highway_casing_early",
				surfaceHighwayFilter,
				{
					"line-color": "#bf6c4e",
					"line-gap-width": HIGHWAY_CASING_GAP_CURVE,
					"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 7, 0, 7.5, 1],
					...(casingOpacity !== 1 ? { "line-opacity": casingOpacity } : {}),
				},
				{ toggle: "highways", maxzoom: 12 }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_highway",
				surfaceHighwayFilter,
				{
					"line-color": expr.highwayRoadColor,
					"line-width": HIGHWAY_WIDTH_CURVE,
				},
				{ toggle: "highways" }
			),
			expandOpts
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_tunnels_highway_handoff",
				tunnelHighwayLinkFilter,
				{
					"line-color": expr.highwayLinkGuideColor,
					"line-width": HIGHWAY_WIDTH_CURVE,
					"line-opacity": TUNNEL_HANDOFF_OPACITY,
				},
				{ toggle: "highways", minzoom: 12, maxzoom: TUNNEL_HANDOFF_END_ZOOM, sortKey: highwayLinkSortKey }
			),
			{ splitBuckets: false, ...expandOpts }
		),
		roadLine(
			"roads_rail",
			surfaceRailFilter,
			{
				"line-color": GuideMapPalette.railway,
				"line-width": railWidth,
				"line-opacity": expr.railOpacity,
			},
			{ toggle: "railways", minzoom: look.railStart, cap: "butt" }
		),
		roadLine(
			"roads_rail_hatch",
			surfaceRailFilter,
			{
				"line-color": "#ffffff",
				"line-width": railHatchWidth,
				"line-dasharray": [3.5, 3.5],
				"line-opacity": expr.railOpacity,
			},
			{ toggle: "railways", minzoom: look.railStart, cap: "butt" }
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
			{ toggle: "underground-rail", minzoom: 12, cap: "butt", visibility: "none" }
		),
		...AlpineTransitLayers,
	]

	const bridge: LayerSpecification[] = [
		...withBridgeShadow(
			roadLine(
				"roads_bridges_other_casing",
				["all", ["has", "is_bridge"], ["in", ["get", "kind"], ["literal", ["other", "path"]]]],
				{
					"line-color": BRIDGE_PARAPET_COLOR,
					"line-gap-width": PATH_TUNNEL_BRIDGE_WIDTH_CURVE,
					"line-width": metersToPixelsCurve(0.7, { rampFromZoom: 14, rampFromPixels: 1.1 }),
					"line-opacity": expr.pathOpacity,
				},
				{ toggle: "paths-trails", minzoom: 13, cap: "square" }
			),
			{ splitBuckets: false, fixedMeters: 4.5, shadowMeters: 4.5, ...expandOpts }
		),
		...withBridgeShadow(
			roadLine(
				"roads_bridges_major_casing",
				bridgeMajorMinorFilter,
				{
					"line-color": expr.majorRoadEdge(look.roadEdge),
					"line-gap-width": BRIDGE_MAJOR_CASING_GAP_CURVE,
					"line-width": expr.sidewalkApronWidth,
					...(casingOpacity !== 1 ? { "line-opacity": casingOpacity } : {}),
				},
				{ toggle: "roads", minzoom: 12, cap: "square" }
			),
			{ bridgeGroup: "major-minor", shadowMeters: 10, ...expandOpts }
		),
		roadLine(
			"roads_bridges_other",
			["all", ["has", "is_bridge"], ["in", ["get", "kind"], ["literal", ["other", "path"]]]],
			{
				"line-color": BRIDGE_PEDESTRIAN_DECK_COLOR,
				"line-width": metersToPixelsCurve(4.5, { rampFromZoom: 14, rampFromPixels: 2.2 }),
				"line-opacity": expr.pathOpacity,
			},
			{ toggle: "paths-trails", minzoom: 13, cap: "butt" }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_bridges_major",
				bridgeMajorMinorFilter,
				{
					"line-color": expr.majorMinorRoadColor,
					"line-width": MAJOR_WIDTH_CURVE,
				},
				{ toggle: "roads", minzoom: 12, sortKey: majorMinorSortKey }
			),
			{ bridgeGroup: "major-minor", ...expandOpts }
		),
		...withBridgeShadow(
			roadLine(
				"roads_bridges_highway_casing",
				bridgeHighwayLinkFilter,
				{
					"line-color": BRIDGE_PARAPET_COLOR,
					"line-gap-width": HIGHWAY_CASING_GAP_CURVE,
					"line-width": metersToPixelsCurve(0.85, { rampFromZoom: 13, rampFromPixels: 1.1 }),
					...(casingOpacity !== 1 ? { "line-opacity": casingOpacity } : {}),
				},
				{ toggle: "highways", minzoom: 12, cap: "square" }
			),
			{ bridgeGroup: "highway-link", shadowMeters: 11, ...expandOpts }
		),
		...expandGroundWidthLayers(
			roadLine(
				"roads_bridges_highway",
				bridgeHighwayLinkFilter,
				{
					"line-color": expr.highwayLinkRoadColor,
					"line-width": HIGHWAY_WIDTH_CURVE,
				},
				{ toggle: "highways", minzoom: 11, sortKey: highwayLinkSortKey }
			),
			{ bridgeGroup: "highway-link", ...expandOpts }
		),
		roadLine(
			"roads_bridges_rail",
			bridgeRailFilter,
			{
				"line-color": GuideMapPalette.railway,
				"line-width": railWidth,
				"line-opacity": expr.railOpacity,
			},
			{ toggle: "railways", minzoom: look.railStart, cap: "butt" }
		),
		roadLine(
			"roads_bridges_rail_hatch",
			bridgeRailFilter,
			{
				"line-color": "#ffffff",
				"line-width": railHatchWidth,
				"line-dasharray": [3.5, 3.5],
				"line-opacity": expr.railOpacity,
			},
			{ toggle: "railways", minzoom: look.railStart, cap: "butt" }
		),
	]

	return { tunnel, surface, bridge }
}

const DEFAULT_ROAD_LAYER_SETS = createRoadLayerSets()

/**
 * Underground road tunnels drawn above water and beneath building footprints.
 *
 * Each tunnel class renders in one unsplit ground-width layer to avoid redundant sub-surface passes.
 */
export const TunnelRoadLayers: LayerSpecification[] = DEFAULT_ROAD_LAYER_SETS.tunnel

/**
 * Surface roads, casings, paths, piers, and railways drawn beneath ground-level building footprints.
 *
 * At street zooms (`z >= 15`), major, minor, and service surface roads share five camera-only
 * ground-width buckets ordered by `line-sort-key` and styled with data-driven color expressions.
 */
export const SurfaceRoadLayers: LayerSpecification[] = DEFAULT_ROAD_LAYER_SETS.surface

/**
 * Elevated bridge decks, parapet casings, and drop shadows drawn above surface road markings.
 */
export const BridgeRoadLayers: LayerSpecification[] = DEFAULT_ROAD_LAYER_SETS.bridge
