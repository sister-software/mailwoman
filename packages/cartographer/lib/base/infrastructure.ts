// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import {
	ASPHALT_END_ZOOM,
	ASPHALT_START_ZOOM,
	carriagewayMetersExpression,
	metersToPixelsCurve,
} from "#base/road-width"
import { GuideMapPalette, MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "#base/theme"
import type { LookConfig } from "#look/types"
import { LayerID } from "#styles/layers"

/**
 * Colors of utility networks, barriers and street furniture.
 *
 * Japanese street maps draw these in low contrast: thin gray lines for power
 * and walls, and small colored marks for hydrants (消火栓) and fire cisterns (防火水槽),
 * which fire and utility maps show in red and blue.
 */
export const InfrastructurePalette = {
	power: "#8c8c8c",
	telecom: "#7a86a8",
	waterNetwork: "#7fa3d6",
	wall: "#a39b90",
	fence: "#bdb6aa",
	hedge: "#8fbf6f",
	treeRow: "#7fb05e",
	embankment: "#c2b8a3",
	hydrant: "#e0473b",
	cistern: "#3d7fd6",
	defibrillator: "#2f9e5b",
	structure: "#e6e2d8",
	signal: "#e3a019",
	streetLamp: "#c9b458",
	kerb: "#b4afa5",
	crosswalk: "#ffffff",
	bikeLane: "#3a8fd6",
} as const

const InfrastructureLayerID = LayerID.bind(null, MailwomanBaseTileSetID)

const kindIs = (kind: string): ExpressionSpecification => ["==", ["get", "kind"], kind]
const detailIn = (...details: string[]): ExpressionSpecification => ["in", ["get", "kind_detail"], ["literal", details]]
const isLine: ExpressionSpecification = ["==", ["geometry-type"], "LineString"]
const isPoint: ExpressionSpecification = ["==", ["geometry-type"], "Point"]
const isArea: ExpressionSpecification = ["==", ["geometry-type"], "Polygon"]

const base = {
	source: MailwomanStreetsTileSetID,
	"source-layer": "infrastructure",
} as const

const CARRIAGEWAY_METERS = carriagewayMetersExpression()

interface BikeCarriagewayBucket {
	readonly suffix: string
	readonly halfWidthMeters: number
	readonly minMeters?: number
	readonly maxMeters?: number
}

/**
 * Carriageway width buckets matching the street-zoom road body buckets in `roads.ts`.
 *
 * Filter-level width buckets keep every bike-lane `line-offset` a pure camera-zoom expression
 * so lanes stay flush against the asphalt curb across pitched tiles without per-tile zoom clamping.
 */
const BIKE_CARRIAGEWAY_BUCKETS: readonly BikeCarriagewayBucket[] = [
	{ suffix: "--narrow", halfWidthMeters: 3, maxMeters: 7.5 },
	{ suffix: "", halfWidthMeters: 4.75, minMeters: 7.5, maxMeters: 11.5 },
	{ suffix: "--wide", halfWidthMeters: 6.5, minMeters: 11.5, maxMeters: 15.5 },
	{ suffix: "--boulevard", halfWidthMeters: 9, minMeters: 15.5 },
]

const DEDICATED_BIKE_VALUES = ["track", "lane", "opposite_track", "opposite_lane"] as const
const FORWARD_BIKE_VALUES = ["track", "lane"] as const
const CONTRAFLOW_BIKE_VALUES = ["opposite_track", "opposite_lane"] as const

function bikeSideClause(side: "left" | "right"): ExpressionSpecification {
	const sideProp = side === "left" ? "cycleway_left" : "cycleway_right"
	const hasExplicitSide: ExpressionSpecification = ["any", ["has", "cycleway_left"], ["has", "cycleway_right"]]
	const forwardOnewayMatch = side === "right" ? "yes" : "-1"
	const contraflowOnewayMatch = side === "left" ? "yes" : "-1"

	const fallbackBothOrOneSide: ExpressionSpecification = [
		"any",
		[
			"all",
			["in", ["get", "cycleway"], ["literal", FORWARD_BIKE_VALUES]],
			[
				"any",
				["==", ["get", "oneway"], forwardOnewayMatch],
				["!", ["in", ["get", "oneway"], ["literal", ["yes", "-1"]]]],
			],
		],
		[
			"all",
			["in", ["get", "cycleway"], ["literal", CONTRAFLOW_BIKE_VALUES]],
			[
				"any",
				["==", ["get", "oneway"], contraflowOnewayMatch],
				["!", ["in", ["get", "oneway"], ["literal", ["yes", "-1"]]]],
			],
		],
	]

	return ["case", hasExplicitSide, ["in", ["get", sideProp], ["literal", DEDICATED_BIKE_VALUES]], fallbackBothOrOneSide]
}

function bikeBucketFilter(side: "left" | "right", bucket: BikeCarriagewayBucket): ExpressionSpecification {
	const clauses: ExpressionSpecification[] = [
		["!=", ["get", "kind"], "path"],
		bikeSideClause(side),
		["!", ["has", "is_tunnel"]],
	]

	if (bucket.minMeters != null) {
		clauses.push([">=", CARRIAGEWAY_METERS, bucket.minMeters])
	}

	if (bucket.maxMeters != null) {
		clauses.push(["<", CARRIAGEWAY_METERS, bucket.maxMeters])
	}

	return ["all", ...clauses] as ExpressionSpecification
}

const BIKE_LANE_WIDTH_METERS = 1.35

/**
 * Builds road-surface marking layers (bike lanes, buffers, lane dividers, crosswalks)
 * parameterized by optional `LookConfig` asphalt transition stops and colors.
 */
export function createRoadMarkingLayers(look?: LookConfig): LayerSpecification[] {
	const crossfade = look?.transitions?.zoom?.roadAsphaltCrossfade
	const asphaltStart = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
	const asphaltEnd = crossfade ? Math.max(asphaltStart + 0.05, crossfade[1]) : ASPHALT_END_ZOOM
	const bikeAsphaltColor = look?.roads?.bikeLane ?? GuideMapPalette.asphaltBikeLane
	const laneMarkingColor = look?.roads?.laneMarking ?? GuideMapPalette.asphaltLaneMarking

	const bikeTrackColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		asphaltStart,
		InfrastructurePalette.bikeLane,
		asphaltEnd,
		bikeAsphaltColor,
	]

	const bikeLaneOpacity: ExpressionSpecification = [
		"interpolate",
		["linear"],
		["zoom"],
		asphaltStart,
		["case", ["in", ["get", "cycleway"], ["literal", ["track", "opposite_track"]]], 0.95, 0.72],
		asphaltEnd,
		["case", ["in", ["get", "cycleway"], ["literal", ["track", "opposite_track"]]], 0.95, 0.86],
	]

	const bikeLaneLayers: LayerSpecification[] = BIKE_CARRIAGEWAY_BUCKETS.flatMap((bucket) => {
		const laneWidthM = Math.min(BIKE_LANE_WIDTH_METERS, bucket.halfWidthMeters * 0.42)
		const offsetM = Math.max(0, bucket.halfWidthMeters - laneWidthM * 0.5)

		return (["right", "left"] as const).map((side) => {
			const sign = side === "right" ? 1 : -1
			const sideSuffix = side === "left" ? "-left" : ""

			return {
				source: MailwomanStreetsTileSetID,
				"source-layer": "roads",
				id: InfrastructureLayerID(`bike-lanes${sideSuffix}${bucket.suffix}`),
				type: "line" as const,
				minzoom: 15,
				filter: bikeBucketFilter(side, bucket),
				layout: { "line-cap": "butt" as const, "line-join": "round" as const },
				paint: {
					"line-color": bikeTrackColor,
					"line-opacity": bikeLaneOpacity,
					"line-width": metersToPixelsCurve(laneWidthM, { rampFromZoom: 15, rampFromPixels: 0.9 }),
					"line-offset": metersToPixelsCurve(sign * offsetM, {
						rampFromZoom: 15,
						rampFromPixels: sign * 1.4,
					}),
				},
			}
		})
	})

	const bikeTrackBufferLayers: LayerSpecification[] = BIKE_CARRIAGEWAY_BUCKETS.flatMap((bucket) => {
		const laneWidthM = Math.min(BIKE_LANE_WIDTH_METERS, bucket.halfWidthMeters * 0.42)
		const innerEdgeM = Math.max(0, bucket.halfWidthMeters - laneWidthM)

		return (["right", "left"] as const).map((side) => {
			const sign = side === "right" ? 1 : -1
			const sideSuffix = side === "left" ? "-left" : ""

			return {
				source: MailwomanStreetsTileSetID,
				"source-layer": "roads",
				id: InfrastructureLayerID(`bike-lanes-buffer${sideSuffix}${bucket.suffix}`),
				type: "line" as const,
				minzoom: asphaltStart,
				filter: bikeBucketFilter(side, bucket),
				layout: { "line-cap": "butt" as const, "line-join": "round" as const },
				paint: {
					"line-color": GuideMapPalette.asphaltBikeLaneEdge,
					"line-width": metersToPixelsCurve(0.15, { floorPixels: 0.8 }),
					"line-offset": metersToPixelsCurve(sign * innerEdgeM),
					"line-opacity": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0, asphaltEnd, 0.92],
				},
			}
		})
	})

	return [
		{
			// Dedicated separated greenways and cycleway paths (e.g. Hudson River Greenway), centered on their own geometry.
			source: MailwomanStreetsTileSetID,
			"source-layer": "roads",
			id: InfrastructureLayerID("bike-greenways"),
			type: "line",
			minzoom: 14,
			filter: [
				"all",
				["==", ["get", "kind"], "path"],
				["==", ["get", "kind_detail"], "cycleway"],
				["!=", ["coalesce", ["get", "cycleway"], ""], "crossing"],
				["!", ["has", "is_tunnel"]],
			],
			layout: { "line-cap": "round", "line-join": "round" },
			paint: {
				"line-color": [
					"interpolate-lab",
					["linear"],
					["zoom"],
					asphaltStart,
					InfrastructurePalette.bikeLane,
					asphaltEnd,
					bikeAsphaltColor,
				],
				"line-width": metersToPixelsCurve(2.4, { rampFromZoom: 14, rampFromPixels: 1.2 }),
			},
		},
		// Separated bike tracks (`cycleway == "track"`) and painted lanes (`"lane"`), drawn beneath crosswalks.
		// Shared sharrow lanes (`shared_lane`) and crossings are omitted so asphalt stays unmarked.
		...bikeLaneLayers,
		// Crisp white painted lane border separating curb-side green bike tracks from motor traffic.
		...bikeTrackBufferLayers,
		{
			// Dashed white centerline for multi-lane paved streets as roads shift to asphalt.
			source: MailwomanStreetsTileSetID,
			"source-layer": "roads",
			id: InfrastructureLayerID("lane-dividers-center"),
			type: "line",
			minzoom: asphaltStart,
			filter: [
				"all",
				["in", ["get", "kind"], ["literal", ["major_road", "minor_road", "highway"]]],
				[">=", ["to-number", ["coalesce", ["get", "lanes"], 0]], 2],
				["!", ["has", "is_tunnel"]],
			],
			paint: {
				"line-color": laneMarkingColor,
				"line-width": metersToPixelsCurve(0.15, { floorPixels: 0.8 }),
				"line-dasharray": [4, 4],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0, asphaltEnd, 1],
			},
		},
		{
			// Outer dashed white lane divider (+1 lane offset, 3.25 m) on roads with 3 or more lanes.
			source: MailwomanStreetsTileSetID,
			"source-layer": "roads",
			id: InfrastructureLayerID("lane-dividers-right"),
			type: "line",
			minzoom: asphaltStart,
			filter: [
				"all",
				["in", ["get", "kind"], ["literal", ["major_road", "minor_road", "highway"]]],
				[">=", ["to-number", ["coalesce", ["get", "lanes"], 0]], 3],
				["!", ["has", "is_tunnel"]],
			],
			paint: {
				"line-color": laneMarkingColor,
				"line-width": metersToPixelsCurve(0.14, { floorPixels: 0.75 }),
				"line-offset": metersToPixelsCurve(3.25),
				"line-dasharray": [4, 4],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0, asphaltEnd, 0.9],
			},
		},
		{
			// Outer dashed white lane divider (-1 lane offset, -3.25 m) on roads with 3 or more lanes.
			source: MailwomanStreetsTileSetID,
			"source-layer": "roads",
			id: InfrastructureLayerID("lane-dividers-left"),
			type: "line",
			minzoom: asphaltStart,
			filter: [
				"all",
				["in", ["get", "kind"], ["literal", ["major_road", "minor_road", "highway"]]],
				[">=", ["to-number", ["coalesce", ["get", "lanes"], 0]], 3],
				["!", ["has", "is_tunnel"]],
			],
			paint: {
				"line-color": laneMarkingColor,
				"line-width": metersToPixelsCurve(0.14, { floorPixels: 0.75 }),
				"line-offset": metersToPixelsCurve(-3.25),
				"line-dasharray": [4, 4],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0, asphaltEnd, 0.9],
			},
		},
		{
			// Zebra crossings: marked crossing ways of the road network, striped across their direction above bike lanes.
			source: MailwomanStreetsTileSetID,
			"source-layer": "roads",
			id: InfrastructureLayerID("crosswalks"),
			type: "line",
			minzoom: asphaltStart,
			filter: [
				"all",
				["==", ["get", "kind_detail"], "crossing"],
				["!=", ["get", "crossing"], "unmarked"],
				["!=", ["get", "crossing_markings"], "no"],
			],
			layout: { "line-cap": "butt" },
			paint: {
				"line-color": InfrastructurePalette.crosswalk,
				"line-width": metersToPixelsCurve(2.6, { rampFromZoom: asphaltStart, rampFromPixels: 3.2 }),
				"line-dasharray": [0.3, 0.25],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], asphaltStart, 0, asphaltEnd, 0.96],
			},
		},
	]
}

/**
 * Road-surface markings split into surface and bridge passes so overpasses hide lower lines.
 */
export const RoadMarkingLayers: LayerSpecification[] = createRoadMarkingLayers()

/**
 * Non-road infrastructure layers (structures, walls, hedges, utilities, emergency marks).
 */
export const NonRoadInfrastructureLayers: LayerSpecification[] = [
	{
		...base,
		id: InfrastructureLayerID("infrastructure-areas"),
		type: "fill",
		minzoom: 13,
		filter: ["all", isArea, ["in", ["get", "kind"], ["literal", ["power", "water", "telecom", "man_made"]]]],
		paint: {
			"fill-color": InfrastructurePalette.structure,
			"fill-outline-color": GuideMapPalette.buildingEdge,
			"fill-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 1],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-embankments"),
		type: "line",
		minzoom: 15,
		filter: ["all", isLine, kindIs("man_made"), ["!", detailIn("pipeline")]],
		paint: {
			"line-color": InfrastructurePalette.embankment,
			"line-width": ["interpolate", ["linear"], ["zoom"], 15, 1, 18, 3],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-hedges"),
		type: "line",
		minzoom: 16,
		filter: ["any", ["all", isLine, kindIs("barrier"), detailIn("hedge")], ["all", isLine, kindIs("natural")]],
		layout: { "line-cap": "round", "line-join": "round" },
		paint: {
			"line-color": ["match", ["get", "kind"], "natural", InfrastructurePalette.treeRow, InfrastructurePalette.hedge],
			"line-width": ["interpolate", ["linear"], ["zoom"], 16, 1.5, 19, 4],
			// A tree row reads as a chain of crowns.
			"line-dasharray": [0.5, 1.5],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-walls"),
		type: "line",
		minzoom: 16,
		filter: ["all", isLine, kindIs("barrier"), detailIn("fence", "wall", "retaining_wall")],
		paint: {
			"line-color": ["match", ["get", "kind_detail"], "fence", InfrastructurePalette.fence, InfrastructurePalette.wall],
			"line-width": ["interpolate", ["linear"], ["zoom"], 16, 0.5, 19, 1.5],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-kerbs"),
		type: "line",
		minzoom: 18,
		filter: ["all", isLine, kindIs("barrier"), detailIn("kerb")],
		paint: {
			"line-color": InfrastructurePalette.kerb,
			"line-opacity": 0.35,
			"line-width": ["interpolate", ["linear"], ["zoom"], 18, 0.5, 20, 1],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-pipelines"),
		type: "line",
		minzoom: 14,
		filter: [
			"all",
			isLine,
			["in", ["get", "kind"], ["literal", ["water", "man_made", "telecom"]]],
			["any", ["!=", ["get", "kind"], "man_made"], detailIn("pipeline")],
		],
		paint: {
			"line-color": [
				"match",
				["get", "kind"],
				"water",
				InfrastructurePalette.waterNetwork,
				"telecom",
				InfrastructurePalette.telecom,
				InfrastructurePalette.power,
			],
			"line-width": 1,
			"line-dasharray": [4, 2],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-power-lines"),
		type: "line",
		minzoom: 12,
		filter: ["all", isLine, kindIs("power")],
		paint: {
			"line-color": InfrastructurePalette.power,
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0, 12.6, 0.4, 15, 0.8],
			"line-width": ["match", ["get", "kind_detail"], "line", 1, 0.6],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-towers"),
		type: "circle",
		minzoom: 15,
		filter: ["all", isPoint, ["in", ["get", "kind"], ["literal", ["power", "telecom"]]]],
		paint: {
			"circle-color": "#ffffff",
			"circle-stroke-color": [
				"match",
				["get", "kind"],
				"telecom",
				InfrastructurePalette.telecom,
				InfrastructurePalette.power,
			],
			"circle-stroke-width": 1,
			"circle-radius": [
				"interpolate",
				["linear"],
				["zoom"],
				15,
				["match", ["get", "kind_detail"], ["tower", "mast"], 1.5, 0.75],
				18,
				["match", ["get", "kind_detail"], ["tower", "mast"], 3.5, 2],
			],
		},
	},
	{
		...base,
		id: InfrastructureLayerID("infrastructure-street-marks"),
		type: "circle",
		minzoom: 18,
		// Restrict 2D point marks to emergency utilities so kerbs, crossing nodes, bollards,
		// barriers, and 3D-modeled lamps and signals never clutter streets with unclassified dots.
		filter: [
			"all",
			isPoint,
			["in", ["get", "kind_detail"], ["literal", ["fire_hydrant", "defibrillator", "water_tank", "suction_point"]]],
		],
		paint: {
			"circle-color": [
				"match",
				["get", "kind_detail"],
				"fire_hydrant",
				InfrastructurePalette.hydrant,
				["water_tank", "suction_point"],
				InfrastructurePalette.cistern,
				InfrastructurePalette.defibrillator,
			],
			"circle-radius": ["interpolate", ["linear"], ["zoom"], 18, 2, 20, 3.5],
			"circle-stroke-color": "#ffffff",
			"circle-stroke-width": 1,
		},
	},
]
