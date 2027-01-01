// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Backcountry hiking trails, ski pistes, and alpine aerialways drawn from the `roads` layer.
 */

import type { ExpressionSpecification, LineLayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { pixelsPerMeter } from "#base/road-width"
import { MailwomanBaseTileSetID } from "#base/theme"
import { withLayersToggle, withLayerToggle } from "#layer-toggles"

/**
 * Matches unpaved or alpine paths and hiking routes styled as opaque neutral ground paths.
 */
export const isBackcountryTrail: ExpressionSpecification = [
	"all",
	["==", ["get", "kind"], "path"],
	[
		"!",
		[
			"in",
			["coalesce", ["get", "kind_detail"], ""],
			["literal", ["sidewalk", "crossing", "corridor", "pier", "cycleway", "steps"]],
		],
	],
	[
		"any",
		["in", ["get", "kind_detail"], ["literal", ["path", "track", "bridleway"]]],
		["has", "sac_scale"],
		["has", "route_network"],
		[
			"in",
			["coalesce", ["get", "surface"], ""],
			["literal", ["unpaved", "ground", "dirt", "gravel", "sand", "rock", "grass", "earth", "mud", "woodchips"]],
		],
	],
]

const isStairway: ExpressionSpecification = [
	"all",
	["==", ["get", "kind"], "path"],
	["==", ["get", "kind_detail"], "steps"],
]

/**
 * Ground width in meters of trails and pedestrian stairways.
 */
export const TRAIL_WIDTH_METERS = 2.2
const TRAIL_GROUND_BASE_ZOOM = 17
const TRAIL_MAX_ZOOM = 24
/**
 * Subtle darker neutral stroke framing opaque park trails and footpaths.
 */
export const TRAIL_OUTLINE_COLOR = "#c8ccc1"

function trailWidthCurve(
	meters: number,
	overviewStops: readonly [number, number, number, number, number, number]
): ExpressionSpecification {
	const w17 = Number((meters * pixelsPerMeter(TRAIL_GROUND_BASE_ZOOM)).toFixed(3))
	const w24 = Number((meters * pixelsPerMeter(TRAIL_MAX_ZOOM)).toFixed(3))

	return [
		"interpolate",
		["exponential", 2],
		["zoom"],
		...overviewStops,
		TRAIL_GROUND_BASE_ZOOM,
		w17,
		TRAIL_MAX_ZOOM,
		w24,
	]
}

function trailCasingWidthCurve(meters: number): ExpressionSpecification {
	const stops: number[] = [12, 2.3, 14, 2.9, 16, 3.6]

	for (const [zoom, borderPx] of [
		[17, 1.8],
		[18, 2],
		[19, 2.2],
		[20, 2.4],
		[24, 2.6],
	] as const) {
		stops.push(zoom, Number((meters * pixelsPerMeter(zoom) + borderPx).toFixed(3)))
	}

	return ["interpolate", ["exponential", 2], ["zoom"], ...stops]
}

const TRAIL_WIDTH_CURVE = trailWidthCurve(TRAIL_WIDTH_METERS, [12, 1.1, 14, 1.5, 16, 2])
const TRAIL_CASING_WIDTH_CURVE = trailCasingWidthCurve(TRAIL_WIDTH_METERS)
const STEP_WIDTH_CURVE = trailWidthCurve(TRAIL_WIDTH_METERS, [14, 1.4, 15, 1.7, 16, 2])

const pisteColor: ExpressionSpecification = [
	"match",
	["coalesce", ["get", "piste_difficulty"], ""],
	"novice",
	"#4ca662",
	"easy",
	"#3d87c9",
	"intermediate",
	"#c95247",
	["advanced", "expert", "freeride"],
	"#3e454d",
	"#5c8fb8",
]

const isRestrictedTrack: ExpressionSpecification = [
	"in",
	["coalesce", ["get", "access"], ""],
	["literal", ["private", "no"]],
]

/**
 * Darker grey casing drawn beneath trails and park footpaths so junctions merge
 * into one continuous outlined ribbon.
 */
export const BackcountryTrailCasingLayer: LineLayerSpecification = withLayerToggle(
	{
		id: "roads_trails_casing",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		minzoom: 12,
		filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isBackcountryTrail],
		layout: { "line-join": "round", "line-cap": "round" },
		paint: {
			"line-color": TRAIL_OUTLINE_COLOR,
			"line-width": TRAIL_CASING_WIDTH_CURVE,
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 13, 1],
		},
	},
	"paths-trails"
)

/**
 * Opaque neutral park trails and hatched pedestrian stairways drawn above terrain and beneath road fills.
 */
export const BackcountryTrailLayers: LineLayerSpecification[] = withLayersToggle(
	[
		{
			id: "roads_trails",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 12,
			filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isBackcountryTrail],
			layout: { "line-join": "round", "line-cap": "round" },
			paint: {
				"line-color": ["case", isRestrictedTrack, "#dce0d7", "#d5d8ce"],
				"line-width": TRAIL_WIDTH_CURVE,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 13, 1],
			},
		},
		{
			id: "roads_steps",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 14,
			filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isStairway],
			layout: { "line-join": "round", "line-cap": "butt" },
			paint: {
				"line-color": "#d6dce6",
				"line-width": STEP_WIDTH_CURVE,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 14.8, 1],
			},
		},
		{
			id: "roads_steps_treads",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 15,
			filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isStairway],
			layout: { "line-join": "round", "line-cap": "butt" },
			paint: {
				"line-color": "#8d96a6",
				"line-width": STEP_WIDTH_CURVE,
				"line-dasharray": [0.22, 0.28],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 15.8, 1],
			},
		},
	],
	"paths-trails"
)

/**
 * Alpine ski runs and cable-car or chairlift lines drawn above surface roads and railways.
 */
export const AlpineTransitLayers: LineLayerSpecification[] = withLayersToggle(
	[
		{
			id: "roads_piste",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 12,
			filter: ["==", ["get", "kind"], "piste"],
			layout: { "line-join": "round", "line-cap": "butt" },
			paint: {
				"line-color": pisteColor,
				"line-width": ["interpolate", ["linear"], ["zoom"], 12, 1, 15, 2.2],
				"line-dasharray": [4, 2],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 0.72],
			},
		},
		{
			id: "roads_aerialway",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 11,
			filter: ["==", ["get", "kind"], "aerialway"],
			layout: { "line-join": "round", "line-cap": "round" },
			paint: {
				"line-color": "#5a636c",
				"line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.85, 15, 1.5],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 11.6, 0.88],
			},
		},
		{
			id: "roads_aerialway_ticks",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "roads",
			minzoom: 12,
			filter: ["==", ["get", "kind"], "aerialway"],
			layout: { "line-join": "round", "line-cap": "butt" },
			paint: {
				"line-color": "#5a636c",
				"line-width": ["interpolate", ["linear"], ["zoom"], 12, 4.5, 15, 6.5],
				"line-dasharray": [0.4, 5.5],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 0.78],
			},
		},
	],
	"paths-trails"
)
