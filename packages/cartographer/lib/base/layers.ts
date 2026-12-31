// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { NationalBoundaryLayer, SubNationalBoundaryLayers } from "#base/boundaries"
import { BuildingFootprintLayer, BuildingLayers, createBuildingLayers } from "#base/buildings"
import { DistrictBoundaryLayer, DistrictLabelLayer } from "#base/districts"
import { createRoadMarkingLayers, NonRoadInfrastructureLayers, RoadMarkingLayers } from "#base/infrastructure"
import {
	createOneWayArrowLayer,
	createOverlayLabelLayers,
	createPavementLabelLayers,
	OneWayArrowLayer,
} from "#base/labels"
import {
	AboveOceanLanduseLayers,
	AirportLanduseLayer,
	BackgroundLayer,
	BelowOceanLanduseLayers,
	EarthCliffLayer,
	EarthFillLayer,
	LandcoverOverviewLayer,
} from "#base/landuse"
import {
	createOceanLayers,
	LandUnderlayLayers,
	OceanCoastLayers,
	OceanIsobathLabelLayers,
	OceanLayers,
} from "#base/ocean"
import {
	AirportRunwayLayers,
	BridgeRoadLayers,
	createRoadLayerSets,
	SurfaceRoadLayers,
	TunnelRoadLayers,
} from "#base/roads"
import { HillshadeTileSetID } from "#base/terrain"
import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "#base/theme"
import { TreeLayers, TreePointsAnchorLayer } from "#base/trees"
import {
	FerryDashesLayer,
	FerryLayer,
	InlandWaterCoarseFillLayer,
	InlandWaterFillLayer,
	InlandWaterGlobeFillLayer,
	WaterCoarseOutlineLayer,
	WaterGlobeOutlineLayer,
	WaterLineLayers,
	WaterOutlineLayer,
} from "#base/water"
import type { LookConfig } from "#look/types"
import { LayerID } from "#styles/layers"

/**
 * Layer id for the primary multidirectional hillshade raster drawn beneath the ocean fill.
 */
export const HillsLayerID = LayerID(HillshadeTileSetID, "hills")

/**
 * Layer id for the secondary slope-weighted relief raster drawn directly above {@link HillsLayerID}.
 */
export const HillsSlopeLayerID = LayerID(HillshadeTileSetID, "hills-slope")

/**
 * Swiss-style multidirectional terrain hillshade drawn over land fills and beneath the ocean fill.
 *
 * Every illumination source sits at `altitude = 30°` (`sin(30°) = 0.5`) so flat plains receive
 * zero washout while mountain slopes receive warm NW sunlit highlights and cool alpine-slate shadows.
 *
 * This layer draws before the opaque ocean fill so ocean slopes stay hidden.
 */
const HillsLayer: LayerSpecification = {
	id: HillsLayerID,
	type: "hillshade",
	source: HillshadeTileSetID,
	minzoom: 3,
	maxzoom: 16.5,
	paint: {
		"hillshade-method": "multidirectional",
		"hillshade-illumination-anchor": "map",
		"hillshade-illumination-direction": [315, 270, 20],
		"hillshade-illumination-altitude": [30, 30, 30],
		"hillshade-highlight-color": [
			"rgba(255, 252, 238, 0.62)",
			"rgba(252, 248, 236, 0.45)",
			"rgba(244, 248, 252, 0.35)",
		],
		"hillshade-shadow-color": ["rgba(48, 68, 86, 0.46)", "rgba(62, 78, 92, 0.34)", "rgba(72, 86, 98, 0.28)"],
		"hillshade-exaggeration": [
			"interpolate",
			["linear"],
			["zoom"],
			3,
			0.3,
			6,
			0.52,
			9,
			0.58,
			12.5,
			0.48,
			14.5,
			0.28,
			16,
			0,
		],
	},
}

/**
 * Slope-weighted secondary relief pass using MapLibre's `combined` shader.
 *
 * `combined` scales shading by `atan(length(deriv))` so flat plains stay untouched.
 * Steep craters, cirques, and canyons gain crisp isotropic definition.
 */
const HillsSlopeLayer: LayerSpecification = {
	id: HillsSlopeLayerID,
	type: "hillshade",
	source: HillshadeTileSetID,
	minzoom: 6,
	maxzoom: 16,
	paint: {
		"hillshade-method": "combined",
		"hillshade-illumination-anchor": "map",
		"hillshade-illumination-direction": 315,
		"hillshade-illumination-altitude": 35,
		"hillshade-highlight-color": "rgba(255, 252, 242, 0.26)",
		"hillshade-shadow-color": "rgba(52, 68, 84, 0.28)",
		"hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 6, 0.18, 10, 0.26, 13, 0.3, 15, 0.14, 16, 0],
	},
}

function withBridgePartition(layer: LayerSpecification, isBridge: boolean): LayerSpecification {
	if (!("filter" in layer)) return layer

	const bridgeClause: ExpressionSpecification = isBridge ? ["has", "is_bridge"] : ["!", ["has", "is_bridge"]]
	const existing = layer.filter ? [layer.filter as ExpressionSpecification] : []

	return {
		...layer,
		id: isBridge ? `${layer.id}--bridge` : layer.id,
		filter: ["all", ...existing, bridgeClause] as ExpressionSpecification,
	}
}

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

/**
 * Builds the base map layers for Mailwoman's native guide-map style with localized labels
 * and optional `LookConfig` road and zoom-transition overrides.
 */
export function createBaseLayers(language = "en", look?: LookConfig): LayerSpecification[] {
	const hasLookOverrides = Boolean(look?.roads || look?.transitions)
	const pavementLabels = createPavementLabelLayers(language, hasLookOverrides ? look : undefined)
	const overlayLabels = createOverlayLabelLayers(language)
	const markingLayers = hasLookOverrides ? createRoadMarkingLayers(look) : RoadMarkingLayers
	const oneWayLayer = hasLookOverrides ? createOneWayArrowLayer(look) : OneWayArrowLayer
	const oceanLayers = hasLookOverrides ? createOceanLayers(look) : OceanLayers
	const buildingLayers = hasLookOverrides ? createBuildingLayers(look) : BuildingLayers

	const roadSets = hasLookOverrides
		? createRoadLayerSets(look)
		: { tunnel: TunnelRoadLayers, surface: SurfaceRoadLayers, bridge: BridgeRoadLayers }

	const surfaceMarkings = markingLayers.map((layer) => withBridgePartition(layer, false))
	const surfaceBikeGreenways = surfaceMarkings.filter((layer) => layer.id.endsWith("bike-greenways"))
	const surfacePavementMarkings = surfaceMarkings.filter((layer) => !layer.id.endsWith("bike-greenways"))

	// Draw surface cycleways above path backings and below road fills so asphalt covers connector stubs.
	const surfaceOtherIndex = roadSets.surface.findIndex((layer) => layer.id === "roads_other")

	const surfaceRoadsWithGreenways: LayerSpecification[] =
		surfaceOtherIndex !== -1 && surfaceBikeGreenways.length
			? [
					...roadSets.surface.slice(0, surfaceOtherIndex + 1),
					...surfaceBikeGreenways,
					...roadSets.surface.slice(surfaceOtherIndex + 1),
				]
			: [...roadSets.surface, ...surfaceBikeGreenways]

	const surfaceRoadPavementLayers: LayerSpecification[] = [
		...surfacePavementMarkings,
		withBridgePartition(oneWayLayer, false),
		...pavementLabels.map((layer) => withBridgePartition(layer, false)),
	]

	const bridgeRoadPavementLayers: LayerSpecification[] = [
		// Omit 0.16 m curb-side bike buffer stripes on bridges to save three per-tile line passes.
		...markingLayers
			.filter((layer) => !layer.id.includes("bike-lanes-buffer"))
			.map((layer) => withBridgePartition(layer, true)),
		withBridgePartition(oneWayLayer, true),
		...pavementLabels.map((layer) => withBridgePartition(layer, true)),
	]

	const subplaceIndex = overlayLabels.findIndex((layer) => layer.id === "places_subplace")

	const overlayLabelsWithDistricts: LayerSpecification[] =
		subplaceIndex !== -1
			? [...overlayLabels.slice(0, subplaceIndex), DistrictLabelLayer, ...overlayLabels.slice(subplaceIndex)]
			: [...overlayLabels, DistrictLabelLayer]

	const rawBaseLayers: LayerSpecification[] = [
		BackgroundLayer,
		...LandUnderlayLayers,
		EarthFillLayer,
		LandcoverOverviewLayer,
		...BelowOceanLanduseLayers,
		...AirportRunwayLayers,
		AirportLanduseLayer,
		HillsLayer,
		HillsSlopeLayer,
		EarthCliffLayer,
		DistrictBoundaryLayer,
		...SubNationalBoundaryLayers,
		...oceanLayers,
		...OceanCoastLayers,
		InlandWaterGlobeFillLayer,
		InlandWaterCoarseFillLayer,
		InlandWaterFillLayer,
		FerryLayer,
		...WaterLineLayers,
		...AboveOceanLanduseLayers,
		...roadSets.tunnel,
		...surfaceRoadsWithGreenways,
		NationalBoundaryLayer,
		...surfaceRoadPavementLayers,
		BuildingFootprintLayer,
		...roadSets.bridge,
		WaterGlobeOutlineLayer,
		WaterCoarseOutlineLayer,
		WaterOutlineLayer,
		...NonRoadInfrastructureLayers,
		...bridgeRoadPavementLayers,
		...buildingLayers,
		TreePointsAnchorLayer,
		...TreeLayers,
		FerryDashesLayer,
		...OceanIsobathLabelLayers,
		...overlayLabelsWithDistricts,
	]

	return rawBaseLayers.map(assignStreetsSource)
}

/**
 * Base map layers for Mailwoman's native guide-map style.
 *
 * Street-network layers target `MailwomanStreetsTileSetID` by default.
 * Single-archive styles remap them back to `MailwomanBaseTileSetID`.
 */
export const BaseLayers: LayerSpecification[] = createBaseLayers("en")
