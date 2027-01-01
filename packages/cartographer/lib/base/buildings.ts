// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	ExpressionSpecification,
	FillExtrusionLayerSpecification,
	LayerSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { GuideMapPalette, MailwomanBuildingsTileSetID } from "#base/theme"
import { withLayerToggle } from "#layer-toggles"
import type { LookConfig } from "#look/types"
import type { HighKeyToneOptions } from "#styles/color"
import { LayerID } from "#styles/layers"

const BuildingLayerID = LayerID.bind(null, "buildings")

/**
 * Zoom where buildings start rising.
 */
const POP_START = 11
/**
 * Zoom where they reach full height.
 */
const POP_END = 12

/**
 * Building opacity by zoom, starting at the first zoom where the tiles show buildings.
 *
 * Blocks stay translucent while they're small, so streets read through them, and reach full
 * opacity by z14.5 so street-level towers never show ghosted lines behind their walls.
 */
const buildingOpacity: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 11, 0, 11.5, 0.65, 14.5, 1]

/**
 * The height in meters given to a building or part whose tags state no height.
 */
const UNKNOWN_BUILDING_HEIGHT = 10

/**
 * Roof edge and footprint outline (縁取り).
 */
const BUILDING_EDGE = GuideMapPalette.buildingEdge

/**
 * A feature's top in meters.
 *
 * A part with a `min_height` and no height rises the default height above its base.
 */
const buildingHeight = (offset = 0): ExpressionSpecification => [
	"+",
	["coalesce", ["get", "height"], ["+", ["coalesce", ["get", "min_height"], 0], UNKNOWN_BUILDING_HEIGHT]],
	offset,
]

/**
 * Wrap a target-height expression in the zoom-driven pop interpolation.
 */
const popHeight = (
	target: ExpressionSpecification,
	popStart = POP_START,
	popEnd = POP_END
): ExpressionSpecification => [
	"interpolate",
	["linear"],
	["zoom"],
	popStart,
	0,
	Math.max(popStart + 0.05, popEnd),
	target,
]

/**
 * How far a tagged facade or roof color moves the building color from the base tint, from 0 to 1.
 *
 * An OSM color can be a saturated name such as `red`.
 * At full strength it would read as signage on the pale map.
 */
const TAGGED_COLOR_WEIGHT = 0.5

/**
 * A tagged `#rrggbb` color mixed toward the base building color in Lab space.
 */
const taggedColor = (key: "facade_color" | "roof_color"): ExpressionSpecification => [
	"interpolate-lab",
	["linear"],
	TAGGED_COLOR_WEIGHT,
	0,
	GuideMapPalette.building,
	1,
	["to-color", ["get", key]],
]

/**
 * The tint for a building's `district` index, or the base building color when the tile has no index.
 *
 * The tuple type requires at least one branch, so index 0's branch is written out
 * and the rest are spread after it.
 */
function districtTint(): ExpressionSpecification {
	const [first, ...rest] = GuideMapPalette.buildingDistricts
	const branches = rest.flatMap((tint, index) => [index + 1, tint])

	return [
		"match",
		["to-number", ["coalesce", ["get", "district"], -1]],
		0,
		first,
		...branches,
		GuideMapPalette.building,
	]
}

/**
 * The warm fill for a building's `commercial_tint` index (0 to 5), or its district tint when absent.
 */
function commercialTint(): ExpressionSpecification {
	const [first, ...rest] = GuideMapPalette.buildingCommercial
	const branches = rest.flatMap((tint, index) => [index + 1, tint])

	return ["match", ["to-number", ["coalesce", ["get", "commercial_tint"], -1]], 0, first, ...branches, districtTint()]
}

/**
 * A building's extrusion color.
 *
 * The tagged facade color comes first, then the roof color.
 * Buildings inside a clustered commercial area take their graph-colored warm commercial tint.
 *
 * All others take their district tint or fall back to the base building color.
 */
export const buildingColor: ExpressionSpecification = [
	"case",
	["has", "facade_color"],
	taggedColor("facade_color"),
	["has", "roof_color"],
	taggedColor("roof_color"),
	["has", "commercial_tint"],
	commercialTint(),
	districtTint(),
]

/**
 * The feature-state key a viewer sets on a footprint that a finer 3D model draws in its place.
 *
 * A footprint with this state set extrudes to zero height and drops its outline.
 */
export const BUILDING_MODELED_STATE = "modeled"

const isModeled: ExpressionSpecification = ["boolean", ["feature-state", BUILDING_MODELED_STATE], false]

/**
 * Filter excluding underground structures and heightless subterranean train-station concourses
 * so multi-block transit mezzanines do not paint across city streets above ground.
 */
export const NON_UNDERGROUND_BUILDING_FILTER: ExpressionSpecification = [
	"all",
	["!=", ["get", "is_underground"], true],
	["!", ["all", ["==", ["get", "class"], "train_station"], ["!", ["has", "height"]]]],
]

/**
 * Builds building extrusion and outline layers parameterized by optional `LookConfig` zoom transitions.
 */
export function createBuildingLayers(look?: LookConfig): LayerSpecification[] {
	const popRange = look?.transitions?.zoom?.buildingPop
	const opacityRange = look?.transitions?.zoom?.buildingOpacity
	const popStart = popRange ? popRange[0] : POP_START
	const popEnd = popRange ? Math.max(popStart + 0.05, popRange[1]) : POP_END

	const opacityExpr: ExpressionSpecification = opacityRange
		? [
				"interpolate",
				["linear"],
				["zoom"],
				opacityRange[0],
				0,
				opacityRange[0] + Math.max(0.05, (opacityRange[1] - opacityRange[0]) * 0.143),
				0.65,
				Math.max(opacityRange[0] + 0.1, opacityRange[1]),
				1,
			]
		: buildingOpacity

	return [
		withLayerToggle(
			createBuildingFillStyleLayer(
				{
					id: BuildingLayerID("buildings-extruded"),
					filter: NON_UNDERGROUND_BUILDING_FILTER,

					// Extruded fallback buildings reach full opacity at street zoom with subtle ground-to-roof shading.
					paint: {
						"fill-extrusion-color": buildingColor,
						"fill-extrusion-vertical-gradient": true,
						"fill-extrusion-opacity": opacityExpr,
					},
				},
				popStart,
				popEnd
			),
			"buildings-3d"
		),

		withLayerToggle(
			{
				id: "basemap-buildings-outline",
				type: "line",
				source: MailwomanBuildingsTileSetID,
				"source-layer": "buildings",
				minzoom: 13,
				filter: NON_UNDERGROUND_BUILDING_FILTER,
				paint: {
					"line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.4, 15, 0.65, 18, 1],
					"line-color": BUILDING_EDGE,
					"line-opacity": [
						"interpolate",
						["linear"],
						["zoom"],
						13,
						0,
						14,
						["case", isModeled, 0, 0.65],
						15,
						["case", isModeled, 0, 0.8],
					],
				},
			},
			"building-footprints"
		),
	]
}

/**
 * Layer definitions for building data.
 */
export const BuildingLayers: LayerSpecification[] = createBuildingLayers()

type BuildingFillStyleSpec = Pick<FillExtrusionLayerSpecification, "id"> &
	Partial<FillExtrusionLayerSpecification> & {
		heightOffset?: number
	}

function createBuildingFillStyleLayer(
	fillStyleSpec: BuildingFillStyleSpec,
	popStart = POP_START,
	popEnd = POP_END
): LayerSpecification {
	const baseStyle: LayerSpecification = {
		...fillStyleSpec,
		type: "fill-extrusion",
		source: MailwomanBuildingsTileSetID,
		"source-layer": "buildings",
		minzoom: popStart,
		paint: {
			"fill-extrusion-vertical-gradient": true,
			"fill-extrusion-height": popHeight(
				["case", isModeled, 0, buildingHeight(fillStyleSpec.heightOffset)],
				popStart,
				popEnd
			),
			// A building part, such as an upper section of a tower, starts at its `min_height`.
			"fill-extrusion-base": popHeight(
				["case", isModeled, 0, ["coalesce", ["get", "min_height"], 0]],
				popStart,
				popEnd
			),
			"fill-extrusion-translate-anchor": "map",
			"fill-extrusion-opacity": 0.95,
			...fillStyleSpec.paint,
		},
	}

	return baseStyle
}

/**
 * Per-surface OKLab high-key tonal envelopes keeping procedural buildings above the label
 * lightness band (`L < 0.55`) and harmonized with the pastel guide-map ground (`#efede7`).
 */
export const BUILDING_MATERIAL_TONES = {
	wall: {
		minL: 0.6,
		maxL: 0.92,
		chromaScale: 1.32,
		maxChroma: 0.135,
		gamma: 1.02,
		warmNeutralShift: 0.022,
	},
	roof: {
		minL: 0.52,
		maxL: 0.85,
		chromaScale: 1.35,
		maxChroma: 0.135,
		gamma: 0.96,
		coolNeutralShift: 0.145,
	},
	glass: {
		minL: 0.44,
		maxL: 0.72,
		chromaScale: 1.25,
		maxChroma: 0.115,
		gamma: 0.92,
		coolNeutralShift: 0.105,
	},
	trim: {
		minL: 0.78,
		maxL: 0.94,
		chromaScale: 0.75,
		maxChroma: 0.065,
		gamma: 0.95,
		warmNeutralShift: 0.015,
	},
} as const satisfies Record<"wall" | "roof" | "glass" | "trim", HighKeyToneOptions>

/**
 * Ground-level 2D building footprint fill drawn above surface roads and endcaps and beneath bridges.
 *
 * Elevated skybridges (`min_height > 0`) are excluded so streets remain visible beneath them.
 */
export const BuildingFootprintLayer: LayerSpecification = withLayerToggle(
	{
		id: "buildings",
		type: "fill",
		source: MailwomanBuildingsTileSetID,
		"source-layer": "buildings",
		minzoom: 13,
		filter: [
			"all",
			["in", ["get", "kind"], ["literal", ["building", "building_part"]]],
			NON_UNDERGROUND_BUILDING_FILTER,
			["==", ["coalesce", ["get", "min_height"], 0], 0],
		],
		paint: {
			"fill-color": buildingColor,
			// Urban building footprints enter the vector tiles at z13, so fade them in quickly across z13..13.5.
			"fill-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.5, 0.92],
		},
	},
	"building-footprints"
)
