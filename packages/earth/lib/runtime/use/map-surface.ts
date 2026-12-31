// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Map style and deferred overlay hooks shared by Earth's local and hosted geocoder runtimes.
 *
 *   Kept outside the headless local geocoder core so an offline fallback mount never
 *   re-fetches `planet.v4.json` or duplicates overlay state.
 */

import {
	MailwomanBaseCoarseTileSetID,
	MailwomanBaseGlobeTileSetID,
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanCommercialTileSetID,
	MailwomanDistrictsTileSetID,
	MailwomanLandTextureTileSetID,
	MailwomanNatureTileSetID,
	MailwomanNatureZ11TileSetID,
	MailwomanNatureZ12TileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
	StyleSpecificationComposer,
} from "@mailwoman/cartographer/base"
import { LAND_TEXTURE_LAYER_ID } from "@mailwoman/cartographer/base/landuse"
import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { GuideMapLight, GuideMapSky } from "@mailwoman/cartographer/base/theme"
import {
	createUnderseaLabelSource,
	UnderseaLabelLayers,
	UnderseaTileSetID,
} from "@mailwoman/cartographer/base/undersea"
import {
	CoverageCeilingLayers,
	CoverageCeilingTileSetID,
	CoverageFineLayers,
	CoverageFineTileSetID,
	createCoverageSource,
} from "@mailwoman/cartographer/coverage"
import {
	gazetteerOverlayLayers,
	gazetteerPostcodeLayers,
	hideReplacedLayers,
} from "@mailwoman/cartographer/gazetteer-overlay"
import {
	createJurisdictionSource,
	JurisdictionLayers,
	JurisdictionTileSetID,
} from "@mailwoman/cartographer/jurisdictions"
import type { MapCanvasStyle, OverlaySpec } from "@mailwoman/react/map"
import { useCallback, useEffect, useMemo, useState } from "react"

import type { EarthConfig } from "#config"
import { pageSearchParam } from "#routes"
import {
	activeBuildings3dTileset,
	type BasemapSources,
	BUILD_ONLY_SOURCE_LAYERS,
	readBasemapSources,
} from "#runtime/basemap/sources"
import { EMPTY_UNDERSEA_ASSET } from "#runtime/undersea"

import { applyAsphaltModeToLayers } from "../../scene/look/asphalt-mode.ts"
import { FLAT_POWER_LINES_LAYER_ID, FLAT_POWER_TOWERS_LAYER_ID } from "../../scene/power-lines.ts"

/**
 * The style source of a requested tile set that draws as an overlay.
 */
const PAGE_OVERLAY_SOURCE_ID = "page-overlay"

/**
 * The style source of the postcode tile set published beside a requested overlay.
 */
const PAGE_POSTCODES_SOURCE_ID = "page-overlay-postcodes"

/**
 * The Protomaps label layer the undersea labels draw beneath: the ocean and sea names.
 */
const UNDERSEA_LABELS_BEFORE = "water_label_ocean"

/**
 * Whether a basemap style layer reads a source layer the basemap holds.
 *
 * MapLibre logs an error for every style layer that reads a missing source layer,
 * such as `address_label` over a basemap built without `buildings`.
 * With an unreadable TileJSON (an empty `vectorLayers`), only the build-only layers are dropped.
 */
function sourceHasVectorLayer(
	layer: ReturnType<StyleSpecificationComposer["toJSON"]>["layers"][number],
	baseLayers: ReadonlySet<string>,
	optionalSourceLayers: ReadonlyMap<string, ReadonlySet<string>>
): boolean {
	if (!("source-layer" in layer)) return true

	const sourceLayer = String(layer["source-layer"])

	if (
		layer.source === MailwomanBaseTileSetID ||
		layer.source === MailwomanBaseCoarseTileSetID ||
		layer.source === MailwomanBaseGlobeTileSetID
	) {
		return baseLayers.size ? baseLayers.has(sourceLayer) : !BUILD_ONLY_SOURCE_LAYERS.has(sourceLayer)
	}

	const layers = optionalSourceLayers.get(layer.source)

	if (layers != null) {
		return layers.has(sourceLayer)
	}

	return true
}

/**
 * The composed basemap style both geocoder runtimes render, or `null` until the basemap's TileJSON is read.
 *
 * The style waits for the TileJSON so that it never changes after the map loads it.
 * A changed style makes MapLibre rebuild the style from scratch and request every loaded tile again.
 */
export function useEarthMapStyle(config: EarthConfig): MapCanvasStyle | null {
	const [sources, setSources] = useState<BasemapSources | null>(null)

	useEffect(() => {
		let current = true

		void readBasemapSources(config).then((read) => {
			if (current) {
				setSources(read)
			}
		})

		return () => {
			current = false
		}
	}, [config])

	return useMemo<MapCanvasStyle | null>(() => {
		if (sources === null) return null

		const { baseURL, baseLayers, overlay, postcodes, streets, buildings, districts, nature, trees, landTexture } =
			sources

		const commercialURL = buildings?.layers.has("landuse") ? buildings.url : null

		const optionalSourceLayers = new Map<string, ReadonlySet<string>>()

		if (streets) {
			optionalSourceLayers.set(MailwomanStreetsTileSetID, streets.layers)
		}

		if (buildings) {
			optionalSourceLayers.set(MailwomanBuildingsTileSetID, buildings.layers)
		}

		if (commercialURL && buildings) {
			optionalSourceLayers.set(MailwomanCommercialTileSetID, buildings.layers)
		}

		if (districts) {
			optionalSourceLayers.set(MailwomanDistrictsTileSetID, districts.layers)
		}

		if (nature) {
			optionalSourceLayers.set(MailwomanNatureTileSetID, nature.layers)
			optionalSourceLayers.set(MailwomanNatureZ11TileSetID, nature.layers)
			optionalSourceLayers.set(MailwomanNatureZ12TileSetID, nature.layers)
		}

		if (trees) {
			optionalSourceLayers.set(MailwomanTreesTileSetID, trees.layers)
		}

		const style = new StyleSpecificationComposer({
			sources: {
				[MailwomanBaseTileSetID]: { type: "vector", url: baseURL },
				...(overlay ? { [PAGE_OVERLAY_SOURCE_ID]: { type: "vector", url: overlay.url } as const } : {}),
				...(postcodes ? { [PAGE_POSTCODES_SOURCE_ID]: { type: "vector", url: postcodes.url } as const } : {}),
				...(streets ? { [MailwomanStreetsTileSetID]: { type: "vector", url: streets.url } as const } : {}),
				...(buildings ? { [MailwomanBuildingsTileSetID]: { type: "vector", url: buildings.url } as const } : {}),
				...(commercialURL ? { [MailwomanCommercialTileSetID]: { type: "vector", url: commercialURL } as const } : {}),
				...(districts ? { [MailwomanDistrictsTileSetID]: { type: "vector", url: districts.url } as const } : {}),
				...(nature ? { [MailwomanNatureTileSetID]: { type: "vector", url: nature.url } as const } : {}),
				...(trees ? { [MailwomanTreesTileSetID]: { type: "vector", url: trees.url } as const } : {}),
				...(landTexture
					? { [MailwomanLandTextureTileSetID]: { type: "raster", url: landTexture, tileSize: 256 } as const }
					: {}),
				[UnderseaTileSetID]: createUnderseaLabelSource(EMPTY_UNDERSEA_ASSET),
			},
			// Undersea names draw under the ocean and island labels, so a sea's name wins a collision with a seamount's.
			layers: UnderseaLabelLayers.map((layer) => ({ ...layer, beforeID: UNDERSEA_LABELS_BEFORE })),
			light: GuideMapLight,
			// Mute MapLibre's stock `atmosphere-blend` because `<GlobeAtmosphere>` renders the orbital limb glow.
			sky: { ...GuideMapSky, "atmosphere-blend": 0 },
		}).toJSON()

		const useVectorBuildings = pageSearchParam("no-3d") === null && activeBuildings3dTileset(config) === null

		// Mute MapLibre's un-collapsed fill-extrusion layer from frame 0 when WebGL2 vector buildings
		// handle 3D extrusion, preventing full-height buildings from flashing on initial flat load.
		// Start `land_texture` at zero opacity so its opaque coastal dilation never bleeds through
		// transparent continental shelves in `ocean-depth` before `ocean-fill` vector tiles load.
		const basemap = applyAsphaltModeToLayers(
			style.layers
				.filter((layer) => sourceHasVectorLayer(layer, baseLayers, optionalSourceLayers))
				.map((layer) => {
					if (
						useVectorBuildings &&
						layer.type === "fill-extrusion" &&
						"source-layer" in layer &&
						layer["source-layer"] === "buildings"
					) {
						return { ...layer, paint: { ...layer.paint, "fill-extrusion-opacity": 0 } }
					}

					if (layer.id === LAND_TEXTURE_LAYER_ID && layer.type === "raster") {
						return { ...layer, paint: { ...layer.paint, "raster-opacity": 0 } }
					}

					// Hide flat 2D power lines and pole circles so utility poles and 3D catenary wires appear only at z >= 18.
					if (layer.id === FLAT_POWER_LINES_LAYER_ID && layer.type === "line") {
						return { ...layer, paint: { ...layer.paint, "line-opacity": 0 } }
					}

					if (layer.id === FLAT_POWER_TOWERS_LAYER_ID && layer.type === "circle") {
						return { ...layer, paint: { ...layer.paint, "circle-opacity": 0, "circle-stroke-opacity": 0 } }
					}

					return layer
				}),
			{
				asphaltStart: ASPHALT_START_ZOOM,
				asphaltEnd: ASPHALT_END_ZOOM,
				asphaltActive: false,
			}
		)

		return {
			...style,
			// The overlay draws above every basemap layer, labels included, and hides the basemap place names it redraws.
			layers: hideReplacedLayers([
				...basemap,
				...(overlay ? gazetteerOverlayLayers(PAGE_OVERLAY_SOURCE_ID, overlay.layers, basemap) : []),
				...(postcodes ? gazetteerPostcodeLayers(PAGE_POSTCODES_SOURCE_ID, postcodes.layers) : []),
			]),
		}
	}, [config, sources])
}

/**
 * The coverage and jurisdiction overlays both geocoder runtimes offer, kept unmounted until toggled.
 */
export function useEarthOverlays(config: EarthConfig): {
	overlays: OverlaySpec[]
	activateOverlay: (overlayID: string, visibleLayerIDs: readonly string[]) => void
} {
	const [mountedOverlays, setMountedOverlays] = useState<ReadonlyMap<string, ReadonlySet<string>>>(() => new Map())

	const activateOverlay = useCallback((overlayID: string, visibleLayerIDs: readonly string[]) => {
		setMountedOverlays((prev) =>
			prev.has(overlayID) ? prev : new Map([...prev, [overlayID, new Set(visibleLayerIDs)]])
		)
	}, [])

	const overlays = useMemo<OverlaySpec[]>(() => {
		const specs: Array<{ id: string; source: OverlaySpec["source"]; layers: OverlaySpec["layers"]; label: string }> = [
			{
				id: CoverageCeilingTileSetID,
				source: createCoverageSource(new URL(`${CoverageCeilingTileSetID}.json`, config.tileWorkerURL).href),
				layers: CoverageCeilingLayers,
				label: "Coverage ceiling",
			},
			{
				id: CoverageFineTileSetID,
				source: createCoverageSource(new URL(`${CoverageFineTileSetID}.json`, config.tileWorkerURL).href),
				layers: CoverageFineLayers,
				label: "Coverage fine",
			},
			{
				id: JurisdictionTileSetID,
				source: createJurisdictionSource(new URL(`${JurisdictionTileSetID}.json`, config.tileWorkerURL).href),
				layers: JurisdictionLayers,
				label: "Jurisdictions",
			},
		]

		return specs.map((spec) => {
			const visibleLayerIDs = mountedOverlays.get(spec.id)

			if (!visibleLayerIDs) {
				return { ...spec, visible: false }
			}

			return {
				...spec,
				visible: true,
				layers: spec.layers.map((layer) => ({
					...layer,
					layout: {
						...layer.layout,
						visibility: visibleLayerIDs.has(layer.id) ? ("visible" as const) : ("none" as const),
					},
				})),
			}
		})
	}, [config.tileWorkerURL, mountedOverlays])

	return { overlays, activateOverlay }
}
