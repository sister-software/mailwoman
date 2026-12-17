// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Backcountry hiking trails, ski pistes, and alpine aerialways drawn from the `roads` layer.
 */

import type { ExpressionSpecification, LineLayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { MailwomanBaseTileSetID } from "#base/theme"

/**
 * Matches unpaved or alpine paths and hiking routes styled with dashed warm-earth strokes.
 */
export const isBackcountryTrail: ExpressionSpecification = [
	"all",
	["==", ["get", "kind"], "path"],
	[
		"!",
		[
			"in",
			["coalesce", ["get", "kind_detail"], ""],
			["literal", ["sidewalk", "crossing", "corridor", "pier", "cycleway"]],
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

const TRAIL_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	12,
	1.1,
	14,
	1.7,
	16,
	2.3,
	18,
	3,
]

const TRAIL_HALO_WIDTH_CURVE: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	12,
	2.4,
	14,
	3.3,
	16,
	4.2,
	18,
	5.2,
]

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
 * Backcountry trail halo and dashed center strokes drawn above terrain and beneath road fills.
 */
export const BackcountryTrailLayers: LineLayerSpecification[] = [
	{
		id: "roads_trails_casing",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		minzoom: 12,
		filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isBackcountryTrail],
		layout: { "line-join": "round", "line-cap": "round" },
		paint: {
			"line-color": "rgba(255, 252, 245, 0.85)",
			"line-width": TRAIL_HALO_WIDTH_CURVE,
			"line-opacity": [
				"interpolate",
				["linear"],
				["zoom"],
				12,
				["case", isRestrictedTrack, 0.25, 0.7],
				13,
				["case", isRestrictedTrack, 0.35, 0.92],
			],
		},
	},
	{
		id: "roads_trails",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		minzoom: 12,
		maxzoom: 20,
		filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isBackcountryTrail],
		layout: { "line-join": "round", "line-cap": "round" },
		paint: {
			"line-color": ["case", isRestrictedTrack, "#9c9184", "#7c5e42"],
			"line-width": TRAIL_WIDTH_CURVE,
			"line-opacity": [
				"interpolate",
				["linear"],
				["zoom"],
				12,
				["case", isRestrictedTrack, 0.32, 0.82],
				13,
				["case", isRestrictedTrack, 0.45, 0.96],
			],
		},
	},
	{
		id: "roads_trails_dashed",
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		minzoom: 20,
		filter: ["all", ["!", ["has", "is_tunnel"]], ["!", ["has", "is_bridge"]], isBackcountryTrail],
		layout: { "line-join": "round", "line-cap": "butt" },
		paint: {
			"line-color": ["case", isRestrictedTrack, "#9c9184", "#7c5e42"],
			"line-width": TRAIL_WIDTH_CURVE,
			"line-dasharray": [3.5, 2.5],
			"line-opacity": ["case", isRestrictedTrack, 0.45, 0.96],
		},
	},
]

/**
 * Alpine ski runs and cable-car or chairlift lines drawn above surface roads and railways.
 */
export const AlpineTransitLayers: LineLayerSpecification[] = [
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
			"line-opacity": 0.72,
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
			"line-opacity": 0.88,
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
			"line-opacity": 0.78,
		},
	},
]
