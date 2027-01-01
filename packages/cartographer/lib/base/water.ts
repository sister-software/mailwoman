// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import {
	GuideMapPalette,
	MailwomanBaseCoarseTileSetID,
	MailwomanBaseGlobeTileSetID,
	MailwomanBaseTileSetID,
} from "#base/theme"
import { withLayersToggle, withLayerToggle } from "#layer-toggles"
import { MAP_FONT_MEDIUM } from "#styles/fonts"
import { LayerID } from "#styles/layers"
import type { TileSetSourceID } from "#styles/sources"

/**
 * Zoom where z1 Natural Earth super-lakes enter the geography tiles.
 */
export const INLAND_WATER_GLOBE_MIN_ZOOM = 1

/**
 * Zoom where z1 Natural Earth super-lakes reach full opacity.
 */
export const INLAND_WATER_GLOBE_FULL_ZOOM = 1.6

/**
 * Zoom where regional Natural Earth lakes replace z1 super-lakes in geography tiles.
 */
export const INLAND_WATER_REGIONAL_MIN_ZOOM = 2

/**
 * Zoom where z2–z5 regional Natural Earth lakes reach full opacity.
 */
export const INLAND_WATER_REGIONAL_FULL_ZOOM = 2.6

/**
 * Zoom where the z1 Natural Earth lake underlay finishes fading out beneath regional lakes.
 */
export const INLAND_WATER_GLOBE_MAX_ZOOM = 2.75

/**
 * Zoom where OSM inland water polygons replace Natural Earth coarse lakes in geography tiles.
 */
export const INLAND_WATER_DETAIL_MIN_ZOOM = 6

/**
 * Zoom where detailed OSM inland water polygons and shorelines reach full opacity.
 */
export const INLAND_WATER_DETAIL_FULL_ZOOM = 6.6

/**
 * Zoom where the z5 Natural Earth lake underlay finishes fading out beneath full-opacity OSM water.
 */
export const INLAND_WATER_COARSE_MAX_ZOOM = 6.75

const INLAND_WATER_FILL_FILTER: ExpressionSpecification = [
	"all",
	["==", ["geometry-type"], "Polygon"],
	["!=", ["get", "kind"], "ocean"],
]

const INLAND_WATER_OUTLINE_FILTER: ExpressionSpecification = [
	"all",
	["==", ["geometry-type"], "Polygon"],
	["in", ["get", "kind"], ["literal", ["water", "river", "lake", "other"]]],
]

const INTERMITTENT_WATER_OPACITY: ExpressionSpecification = ["case", ["==", ["get", "intermittent"], true], 0.48, 1]

interface InlandWaterCrossfadeSpec {
	readonly id: string
	readonly source: TileSetSourceID
	readonly minzoom: number
	readonly fullZoom: number
	readonly fadeOutStart?: number
	readonly fadeOutEnd?: number
	readonly maxzoom?: number
}

function createInlandWaterFillLayer(spec: InlandWaterCrossfadeSpec): LayerSpecification {
	const opacityStops: unknown[] = [spec.minzoom, 0, spec.fullZoom, INTERMITTENT_WATER_OPACITY]

	if (spec.fadeOutStart != null && spec.fadeOutEnd != null) {
		opacityStops.push(spec.fadeOutStart, INTERMITTENT_WATER_OPACITY, spec.fadeOutEnd, 0)
	}

	return withLayerToggle(
		{
			id: spec.id,
			type: "fill",
			source: spec.source,
			"source-layer": "water",
			minzoom: spec.minzoom,
			...(spec.maxzoom != null ? { maxzoom: spec.maxzoom } : {}),
			filter: INLAND_WATER_FILL_FILTER,
			paint: {
				"fill-color": GuideMapPalette.water,
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], ...opacityStops] as ExpressionSpecification,
			},
		},
		"inland-water"
	)
}

function createInlandWaterOutlineLayer(spec: InlandWaterCrossfadeSpec): LayerSpecification {
	const opacityStops: unknown[] = [spec.minzoom, 0, spec.fullZoom, 1]

	if (spec.fadeOutStart != null && spec.fadeOutEnd != null) {
		opacityStops.push(spec.fadeOutStart, 1, spec.fadeOutEnd, 0)
	}

	return withLayerToggle(
		{
			id: spec.id,
			type: "line",
			source: spec.source,
			"source-layer": "water",
			minzoom: spec.minzoom,
			...(spec.maxzoom != null ? { maxzoom: spec.maxzoom } : {}),
			filter: INLAND_WATER_OUTLINE_FILTER,
			paint: {
				"line-color": GuideMapPalette.waterEdge,
				"line-width": 1,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], ...opacityStops] as ExpressionSpecification,
			},
		},
		"inland-water"
	)
}

/**
 * z1 Natural Earth super-lake underlay overzoomed across the z2 tile switch.
 */
export const InlandWaterGlobeFillLayer: LayerSpecification = createInlandWaterFillLayer({
	id: "water_globe",
	source: MailwomanBaseGlobeTileSetID,
	minzoom: INLAND_WATER_GLOBE_MIN_ZOOM,
	fullZoom: INLAND_WATER_GLOBE_FULL_ZOOM,
	fadeOutStart: 2.55,
	fadeOutEnd: INLAND_WATER_GLOBE_MAX_ZOOM,
	maxzoom: INLAND_WATER_GLOBE_MAX_ZOOM,
})

/**
 * z2–z5 Natural Earth lake underlay holding coarse lakes opaque across the z6 tile switch.
 */
export const InlandWaterCoarseFillLayer: LayerSpecification = createInlandWaterFillLayer({
	id: "water_coarse",
	source: MailwomanBaseCoarseTileSetID,
	minzoom: INLAND_WATER_REGIONAL_MIN_ZOOM,
	fullZoom: INLAND_WATER_REGIONAL_FULL_ZOOM,
	fadeOutStart: 6.55,
	fadeOutEnd: INLAND_WATER_COARSE_MAX_ZOOM,
	maxzoom: INLAND_WATER_COARSE_MAX_ZOOM,
})

/**
 * Inland lake, river, and canal polygons drawn above the ocean fill and coast glow.
 */
export const InlandWaterFillLayer: LayerSpecification = createInlandWaterFillLayer({
	id: "water",
	source: MailwomanBaseTileSetID,
	minzoom: INLAND_WATER_DETAIL_MIN_ZOOM,
	fullZoom: INLAND_WATER_DETAIL_FULL_ZOOM,
})

/**
 * Linear streams, rivers, canals, weirs, and rapids, with intermittent channels drawn dashed.
 */
export const WaterLineLayers: LayerSpecification[] = withLayersToggle(
	[
		{
			id: "water_stream",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			minzoom: 13,
			filter: ["all", ["==", ["get", "kind"], "stream"], ["!=", ["get", "intermittent"], true]],
			paint: {
				"line-color": GuideMapPalette.water,
				"line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.55, 16, 1.1],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 1],
			},
		},
		{
			id: "water_stream_intermittent",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			minzoom: 13,
			filter: ["all", ["==", ["get", "kind"], "stream"], ["==", ["get", "intermittent"], true]],
			paint: {
				"line-color": GuideMapPalette.water,
				"line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.55, 16, 1],
				"line-dasharray": [4, 3],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 0.65],
			},
		},
		{
			id: "water_canal",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			minzoom: 9,
			filter: ["==", ["get", "kind"], "canal"],
			paint: {
				"line-color": GuideMapPalette.water,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0.6, 12, 1.4, 18, 9],
				"line-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					9,
					0,
					9.6,
					["case", ["==", ["get", "intermittent"], true], 0.55, 1],
				],
			},
		},
		{
			id: "water_river",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			minzoom: 9,
			filter: ["all", ["==", ["get", "kind"], "river"], ["!=", ["get", "intermittent"], true]],
			paint: {
				"line-color": GuideMapPalette.water,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 1, 18, 12],
			},
		},
		{
			id: "water_river_intermittent",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			minzoom: 9,
			filter: ["all", ["==", ["get", "kind"], "river"], ["==", ["get", "intermittent"], true]],
			paint: {
				"line-color": GuideMapPalette.water,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0, 9.5, 0.9, 18, 9],
				"line-dasharray": [5, 3],
				"line-opacity": 0.62,
			},
		},
		{
			id: "water_weir_rapids",
			type: "line",
			source: MailwomanBaseTileSetID,
			"source-layer": "water",
			minzoom: 13,
			filter: ["in", ["get", "kind"], ["literal", ["weir", "rapids"]]],
			paint: {
				"line-color": ["match", ["get", "kind"], "weir", "#6f8699", "#e6f5fc"],
				"line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.1, 16, 2],
				"line-dasharray": [2, 2],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, 1],
			},
		},
	],
	"inland-water"
)

/**
 * Crisp edge stroke around z1 Natural Earth super-lakes.
 */
export const WaterGlobeOutlineLayer: LayerSpecification = createInlandWaterOutlineLayer({
	id: LayerID(MailwomanBaseTileSetID, "water-outline-globe"),
	source: MailwomanBaseGlobeTileSetID,
	minzoom: INLAND_WATER_GLOBE_MIN_ZOOM,
	fullZoom: INLAND_WATER_GLOBE_FULL_ZOOM,
	fadeOutStart: 2.2,
	fadeOutEnd: INLAND_WATER_REGIONAL_FULL_ZOOM,
	maxzoom: INLAND_WATER_GLOBE_MAX_ZOOM,
})

/**
 * Crisp edge stroke around z2–z5 Natural Earth lakes.
 */
export const WaterCoarseOutlineLayer: LayerSpecification = createInlandWaterOutlineLayer({
	id: LayerID(MailwomanBaseTileSetID, "water-outline-coarse"),
	source: MailwomanBaseCoarseTileSetID,
	minzoom: INLAND_WATER_REGIONAL_MIN_ZOOM,
	fullZoom: INLAND_WATER_REGIONAL_FULL_ZOOM,
	fadeOutStart: 6.2,
	fadeOutEnd: INLAND_WATER_DETAIL_FULL_ZOOM,
	maxzoom: INLAND_WATER_COARSE_MAX_ZOOM,
})

/**
 * Crisp edge stroke around inland water polygons, matching {@link InlandWaterFillLayer}'s z6 fade-in.
 */
export const WaterOutlineLayer: LayerSpecification = createInlandWaterOutlineLayer({
	id: LayerID(MailwomanBaseTileSetID, "water-outline"),
	source: MailwomanBaseTileSetID,
	minzoom: INLAND_WATER_DETAIL_MIN_ZOOM,
	fullZoom: INLAND_WATER_DETAIL_FULL_ZOOM,
})

/**
 * Ferry routes drawn as a subtle solid guide line over water.
 */
export const FerryLayer: LayerSpecification = withLayerToggle(
	{
		id: LayerID(MailwomanBaseTileSetID, "ferry"),
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		minzoom: 8,
		filter: ["==", ["get", "kind"], "ferry"],
		paint: {
			"line-color": GuideMapPalette.ferry,
			"line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.85, 11, 1, 16, 1.75],
			"line-opacity": 0.28,
		},
	},
	"ferries"
)

/**
 * Evenly spaced line-placed ferry dashes drawn above water without zoom-crossfaded flicker.
 */
export const FerryDashesLayer: LayerSpecification = withLayerToggle(
	{
		id: LayerID(MailwomanBaseTileSetID, "ferry-dashes"),
		type: "symbol",
		source: MailwomanBaseTileSetID,
		"source-layer": "roads",
		minzoom: 8,
		filter: ["==", ["get", "kind"], "ferry"],
		layout: {
			"symbol-placement": "line",
			"symbol-spacing": 18,
			"text-field": "—",
			"text-font": [MAP_FONT_MEDIUM],
			"text-size": ["interpolate", ["linear"], ["zoom"], 8, 7, 11, 8, 16, 11],
			"text-keep-upright": false,
			"text-rotation-alignment": "map",
			"text-allow-overlap": true,
			"text-ignore-placement": true,
		},
		paint: {
			"text-color": GuideMapPalette.ferry,
			"text-opacity": 0.82,
		},
	},
	"ferries"
)
