// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { NationalBoundaryLayer, SubNationalBoundaryLayers } from "#base/boundaries"
import { BuildingFootprintLayer, BuildingLayers, createBuildingLayers } from "#base/buildings"
import { DistrictBoundaryLayer, DistrictLabelLayer } from "#base/districts"
import { createRoadMarkingLayers, NonRoadInfrastructureLayers, RoadMarkingLayers } from "#base/infrastructure"
import {
	createOneWayArrowLayer,
	createOverlayLabelBands,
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
import { AirportRunwayLayers, createRoadLayerSets } from "#base/roads"
import { ReliefLayers } from "#base/terrain"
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

/**
 * Ordered Z-order bands of Mailwoman's native Earth style.
 */
export const EARTH_SLOTS = [
	"canvas",
	"landcover",
	"relief",
	"sub-boundaries",
	"ocean",
	"inland-water",
	"over-water-landuse",
	"tunnels",
	"surface-roads",
	"national-borders",
	"surface-markings",
	"footprints",
	"bridges",
	"water-outlines",
	"non-road-infrastructure",
	"bridge-markings",
	"structures-3d",
	"undersea-labels",
	"point-labels",
	"overlays",
] as const

/**
 * One canonical Z-order slot name from {@linkcode EARTH_SLOTS}.
 */
export type EarthSlot = (typeof EARTH_SLOTS)[number]

/**
 * Mapbox Standard compatibility slot aliases mapped onto {@linkcode EARTH_SLOTS}.
 */
export const STANDARD_SLOT_ALIASES = {
	bottom: "tunnels",
	middle: "structures-3d",
	top: "overlays",
} as const satisfies Record<string, EarthSlot>

/**
 * Mapbox Standard slot alias (`"bottom" | "middle" | "top"`).
 */
export type StandardSlotAlias = keyof typeof STANDARD_SLOT_ALIASES

/**
 * Any canonical {@linkcode EarthSlot} or Mapbox Standard {@linkcode StandardSlotAlias}.
 */
export type EarthSlotKey = EarthSlot | StandardSlotAlias

/**
 * Metadata key stamped on every composed Earth layer recording its {@linkcode EarthSlot}.
 */
export const EARTH_SLOT_METADATA_KEY = "mailwoman:slot"

/**
 * Resolves a canonical {@linkcode EarthSlot} or Mapbox Standard alias to its {@linkcode EarthSlot}.
 */
export function resolveEarthSlot(slot: EarthSlotKey): EarthSlot {
	return slot in STANDARD_SLOT_ALIASES ? STANDARD_SLOT_ALIASES[slot as StandardSlotAlias] : (slot as EarthSlot)
}

/**
 * Returns a copy of `layer` with `metadata["mailwoman:slot"]` stamped to `slot`.
 */
export function stampSlotMetadata<T extends LayerSpecification>(layer: T, slot: EarthSlot): T {
	const existing =
		layer.metadata && typeof layer.metadata === "object" && !Array.isArray(layer.metadata)
			? (layer.metadata as Record<string, unknown>)
			: {}

	return {
		...layer,
		metadata: {
			...existing,
			[EARTH_SLOT_METADATA_KEY]: slot,
		},
	}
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
 * Builds the base map layers partitioned by {@linkcode EARTH_SLOTS} with every layer
 * stamped with `metadata["mailwoman:slot"]` and assigned to its canonical split source.
 */
export function createBaseLayerBands(language = "en", look?: LookConfig): Record<EarthSlot, LayerSpecification[]> {
	const hasLookOverrides = Boolean(look?.roads || look?.transitions)
	const pavementLabels = createPavementLabelLayers(language, hasLookOverrides ? look : undefined)
	const overlayBands = createOverlayLabelBands(language, DistrictLabelLayer)
	const markingLayers = hasLookOverrides ? createRoadMarkingLayers(look) : RoadMarkingLayers
	const oneWayLayer = hasLookOverrides ? createOneWayArrowLayer(look) : OneWayArrowLayer
	const oceanLayers = hasLookOverrides ? createOceanLayers(look) : OceanLayers
	const buildingLayers = hasLookOverrides ? createBuildingLayers(look) : BuildingLayers

	const surfaceMarkings = markingLayers.map((layer) => withBridgePartition(layer, false))
	const surfaceBikeGreenways = surfaceMarkings.filter((layer) => layer.id.endsWith("bike-greenways"))
	const surfacePavementMarkings = surfaceMarkings.filter((layer) => !layer.id.endsWith("bike-greenways"))

	const roadSets = createRoadLayerSets(hasLookOverrides ? look : undefined, {
		surfaceGreenways: surfaceBikeGreenways,
	})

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

	const rawBands: Record<EarthSlot, LayerSpecification[]> = {
		canvas: [BackgroundLayer, ...LandUnderlayLayers, EarthFillLayer],
		landcover: [LandcoverOverviewLayer, ...BelowOceanLanduseLayers, ...AirportRunwayLayers, AirportLanduseLayer],
		relief: [...ReliefLayers, EarthCliffLayer],
		"sub-boundaries": [DistrictBoundaryLayer, ...SubNationalBoundaryLayers],
		ocean: [...oceanLayers, ...OceanCoastLayers],
		"inland-water": [
			InlandWaterGlobeFillLayer,
			InlandWaterCoarseFillLayer,
			InlandWaterFillLayer,
			FerryLayer,
			...WaterLineLayers,
		],
		"over-water-landuse": [...AboveOceanLanduseLayers],
		tunnels: [...roadSets.tunnel],
		"surface-roads": [...roadSets.surface],
		"national-borders": [NationalBoundaryLayer],
		"surface-markings": [...surfaceRoadPavementLayers],
		footprints: [BuildingFootprintLayer],
		bridges: [...roadSets.bridge],
		"water-outlines": [WaterGlobeOutlineLayer, WaterCoarseOutlineLayer, WaterOutlineLayer],
		"non-road-infrastructure": [...NonRoadInfrastructureLayers],
		"bridge-markings": [...bridgeRoadPavementLayers],
		"structures-3d": [...buildingLayers, TreePointsAnchorLayer, ...TreeLayers],
		"undersea-labels": [FerryDashesLayer, ...OceanIsobathLabelLayers, ...overlayBands.preOcean],
		"point-labels": [...overlayBands.pointLabels],
		overlays: [],
	}

	const stamped = {} as Record<EarthSlot, LayerSpecification[]>

	for (const slot of EARTH_SLOTS) {
		stamped[slot] = rawBands[slot].map((layer) => stampSlotMetadata(assignStreetsSource(layer), slot))
	}

	return stamped
}

/**
 * Builds the base map layers for Mailwoman's native guide-map style with localized labels
 * and optional `LookConfig` road and zoom-transition overrides.
 */
export function createBaseLayers(language = "en", look?: LookConfig): LayerSpecification[] {
	const bands = createBaseLayerBands(language, look)

	return EARTH_SLOTS.flatMap((slot) => bands[slot])
}

/**
 * Base map layers for Mailwoman's native guide-map style.
 *
 * Street-network layers target `MailwomanStreetsTileSetID` by default.
 * Single-archive styles remap them back to `MailwomanBaseTileSetID`.
 */
export const BaseLayers: LayerSpecification[] = createBaseLayers("en")
