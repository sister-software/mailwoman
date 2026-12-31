// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Parameterized road paint, casing, sidewalk, and rail zoom-expression builders
 * shared by `packages/cartographer/lib/base/roads.ts`.
 */

import type { ExpressionSpecification } from "@maplibre/maplibre-gl-style-spec"

import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM, metersToPixelsCurve, SIDEWALK_APRON_METERS } from "#base/road-width"
import { GuideMapPalette } from "#base/theme"
import type { LookConfig } from "#look/types"

const DEFAULT_RAIL_START_ZOOM = 12
const DEFAULT_RAIL_END_ZOOM = 12.8

const isPrefecturalRoad: ExpressionSpecification = [
	"any",
	["==", ["get", "kind_detail"], "secondary"],
	// Unnumbered tertiary roads are municipal and draw as white streets.
	["all", ["==", ["get", "kind_detail"], "tertiary"], ["has", "ref"]],
]

const isUrbanRailDetail: ExpressionSpecification = [
	"in",
	["coalesce", ["get", "kind_detail"], ""],
	["literal", ["subway", "light_rail", "tram", "monorail", "narrow_gauge", "funicular"]],
]

/**
 * Resolved scalar colors, zoom stops, and width scales used to build road style layers.
 */
export interface ResolvedRoadLook {
	readonly asphaltStart: number
	readonly asphaltEnd: number
	readonly railStart: number
	readonly railEnd: number
	readonly expresswayGuide: string
	readonly expresswayAsphalt: string
	readonly nationalGuide: string
	readonly nationalAsphalt: string
	readonly prefecturalGuide: string
	readonly prefecturalAsphalt: string
	readonly localGuide: string
	readonly localAsphalt: string
	readonly serviceGuide: string
	readonly serviceAsphalt: string
	readonly sidewalkApron: string
	readonly roadEdge: string
	readonly widthScale: { readonly overviewScale: number; readonly streetScale: number } | undefined
	readonly casingOpacityScale: number
}

/**
 * Resolves road color pairs, asphalt crossfade stops, rail fade stops, and width multipliers
 * from an optional `LookConfig`, falling back to `GuideMapPalette` defaults.
 */
export function resolveRoadLook(look?: LookConfig): ResolvedRoadLook {
	const crossfade = look?.transitions?.zoom?.roadAsphaltCrossfade
	const railFade = look?.transitions?.zoom?.railFadeIn
	const r = look?.roads
	const asphaltStart = crossfade ? crossfade[0] : ASPHALT_START_ZOOM
	const asphaltEnd = crossfade ? Math.max(asphaltStart + 0.05, crossfade[1]) : ASPHALT_END_ZOOM
	const railStart = railFade ? railFade[0] : DEFAULT_RAIL_START_ZOOM
	const railEnd = railFade ? Math.max(railStart + 0.1, railFade[1]) : DEFAULT_RAIL_END_ZOOM
	const overviewScale = r?.overviewWidthScale ?? 1
	const streetScale = r?.streetWidthScale ?? 1

	return {
		asphaltStart,
		asphaltEnd,
		railStart,
		railEnd,
		expresswayGuide: r?.expressway?.guide ?? GuideMapPalette.expressway,
		expresswayAsphalt: r?.expressway?.asphalt ?? GuideMapPalette.asphaltMajor,
		nationalGuide: r?.national?.guide ?? GuideMapPalette.nationalRoad,
		nationalAsphalt: r?.national?.asphalt ?? GuideMapPalette.asphaltMajor,
		prefecturalGuide: r?.prefectural?.guide ?? GuideMapPalette.prefecturalRoad,
		prefecturalAsphalt: r?.prefectural?.asphalt ?? GuideMapPalette.asphaltMajor,
		localGuide: r?.local?.guide ?? GuideMapPalette.road,
		localAsphalt: r?.local?.asphalt ?? GuideMapPalette.asphaltMinor,
		serviceGuide: r?.service?.guide ?? GuideMapPalette.road,
		serviceAsphalt: r?.service?.asphalt ?? GuideMapPalette.asphaltService,
		sidewalkApron: r?.sidewalkApron ?? GuideMapPalette.asphaltSidewalk,
		roadEdge: r?.roadEdge ?? GuideMapPalette.roadEdge,
		widthScale: overviewScale === 1 && streetScale === 1 ? undefined : { overviewScale, streetScale },
		casingOpacityScale: r?.casingOpacityScale ?? 1,
	}
}

/**
 * Builds the MapLibre paint expressions for all road classes, casings, paths,
 * and rail layers from a resolved {@link ResolvedRoadLook}.
 */
export function buildRoadExpressions(look: ResolvedRoadLook) {
	const majorClassGuideColor: ExpressionSpecification = [
		"case",
		["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]],
		look.nationalGuide,
		isPrefecturalRoad,
		look.prefecturalGuide,
		look.localGuide,
	]

	const majorClassAsphaltColor: ExpressionSpecification | string =
		look.nationalAsphalt === look.prefecturalAsphalt
			? look.nationalAsphalt
			: [
					"case",
					["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]],
					look.nationalAsphalt,
					look.prefecturalAsphalt,
				]

	const majorRoadColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		majorClassGuideColor,
		look.asphaltEnd,
		majorClassAsphaltColor,
	]

	const highwayRoadColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		look.expresswayGuide,
		look.asphaltEnd,
		look.expresswayAsphalt,
	]

	const minorRoadColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		look.localGuide,
		look.asphaltEnd,
		look.localAsphalt,
	]

	const serviceRoadColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		look.serviceGuide,
		look.asphaltEnd,
		look.serviceAsphalt,
	]

	const majorMinorGuideColor: ExpressionSpecification = [
		"case",
		["==", ["get", "kind"], "major_road"],
		majorClassGuideColor,
		look.localGuide,
	]

	const majorMinorRoadColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		majorMinorGuideColor,
		look.asphaltEnd,
		[
			"case",
			["==", ["get", "kind"], "major_road"],
			majorClassAsphaltColor,
			["==", ["get", "kind_detail"], "service"],
			look.serviceAsphalt,
			look.localAsphalt,
		],
	]

	const highwayLinkGuideColor: ExpressionSpecification = [
		"case",
		["has", "is_link"],
		majorClassGuideColor,
		look.expresswayGuide,
	]

	const highwayLinkRoadColor: ExpressionSpecification = [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		highwayLinkGuideColor,
		look.asphaltEnd,
		look.expresswayAsphalt,
	]

	const majorRoadEdge = (edge: string): ExpressionSpecification => [
		"interpolate-lab",
		["linear"],
		["zoom"],
		look.asphaltStart,
		[
			"case",
			["any", ["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]], isPrefecturalRoad],
			edge,
			"rgba(0, 0, 0, 0)",
		],
		look.asphaltEnd,
		look.sidewalkApron,
	]

	const sidewalkApronWidth: ExpressionSpecification = metersToPixelsCurve(SIDEWALK_APRON_METERS, {
		rampFromZoom: look.asphaltStart,
		rampFromPixels: 1,
	})

	const railSpan = Math.max(0.2, look.railEnd - look.railStart)
	const railMainEnd = look.railStart + railSpan * 0.45

	const railOpacity: ExpressionSpecification =
		look.railStart === DEFAULT_RAIL_START_ZOOM && look.railEnd === DEFAULT_RAIL_END_ZOOM
			? ["interpolate", ["linear"], ["zoom"], 12, 0, 12.35, ["case", isUrbanRailDetail, 0, 1], 12.8, 1]
			: [
					"interpolate",
					["linear"],
					["zoom"],
					look.railStart,
					0,
					railMainEnd,
					["case", isUrbanRailDetail, 0, 1],
					look.railEnd,
					1,
				]

	const pathColor: ExpressionSpecification = [
		"case",
		["in", ["get", "kind_detail"], ["literal", ["sidewalk", "cycleway"]]],
		look.sidewalkApron,
		"#d5d8ce",
	]

	const pathOpacity: ExpressionSpecification = [
		"interpolate",
		["linear"],
		["zoom"],
		13,
		0,
		15,
		1,
		Math.min(15.5, look.asphaltStart - 0.05),
		1,
		look.asphaltStart,
		["case", ["==", ["get", "kind_detail"], "crossing"], 0, 1],
	]

	return {
		majorRoadColor,
		highwayRoadColor,
		minorRoadColor,
		serviceRoadColor,
		majorMinorGuideColor,
		majorMinorRoadColor,
		highwayLinkGuideColor,
		highwayLinkRoadColor,
		majorRoadEdge,
		sidewalkApronWidth,
		railOpacity,
		pathColor,
		pathOpacity,
	}
}
