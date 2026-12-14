// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The tile sets Earth's map style draws: the basemap, an overlay the page asks for,
 * and that overlay's postcodes.
 *
 * Each is decided from the source layers its TileJSON lists, read once before the style is composed.
 */

import type { EarthConfig } from "#config"
import { pageSearchParam, pageTilesetParam } from "#routes"

/**
 * The status a tile worker answers for a tile set it doesn't serve.
 */
const HTTP_NOT_FOUND = 404

/**
 * The source layer every protomaps basemap holds: land.
 *
 * A requested tile set whose TileJSON lists other layers and not this one is an overlay,
 * such as a gazetteer overlay, and draws over the configured basemap.
 */
const BASEMAP_SOURCE_LAYER = "earth"

/**
 * Source layers only a `mailwoman/basemaps` build holds.
 *
 * When the basemap's TileJSON is unreadable, the style keeps the other basemap layers and drops these.
 */
export const BUILD_ONLY_SOURCE_LAYERS = new Set(["trees", "infrastructure", "districts"])

/**
 * A tile set drawn over the basemap, with the source layers its TileJSON lists.
 */
export interface OverlaySource {
	url: string
	layers: ReadonlySet<string>
}

/**
 * The basemap the style draws and the overlays drawn over it, each with the
 * source layers its TileJSON lists.
 */
export interface BasemapSources {
	baseURL: string
	baseLayers: ReadonlySet<string>
	overlay: OverlaySource | null
	/**
	 * The overlay's postcode tile set, `wof-postcodes.v2` beside `wof.v2`, when the tile worker serves one.
	 */
	postcodes: OverlaySource | null
	/**
	 * The separate streets tile set (`roads`, `transit`, `places`, `pois`, `landuse`, `infrastructure`,
	 * addresses) that `?streets=` or `config.splitTilesets.streetsTileJSONURL` asks for.
	 */
	streets: OverlaySource | null
	/**
	 * The separate buildings tile set that `?buildings=` or `config.splitTilesets.buildingsTileJSONURL`
	 * asks for, with its TileJSON layers.
	 *
	 * When it also ships a `landuse` layer (for `commercial_area` ground tint), Earth wires both.
	 */
	buildings: OverlaySource | null
	/**
	 * The separate districts tile set that `?districts=` or `config.splitTilesets.districtsTileJSONURL`
	 * asks for, when the tile worker serves its TileJSON.
	 */
	districts: OverlaySource | null
	/**
	 * The separate nature tile set that `?nature=` or `config.splitTilesets.natureTileJSONURL`
	 * asks for, when the tile worker serves its TileJSON.
	 */
	nature: OverlaySource | null
	/**
	 * The separate z15 trees tile set that `?trees=` or `config.splitTilesets.treesTileJSONURL`
	 * asks for, when the tile worker serves its TileJSON.
	 */
	trees: OverlaySource | null
	/**
	 * The unified z0–z11 WebP biome raster TileJSON URL requested by `?land-texture=`
	 * or `config.splitTilesets.landTextureTileJSONURL`, when the tile worker serves it.
	 */
	landTexture: string | null
}

/**
 * The compact `MWB2` 3D buildings tileset name for the current page, or `null`
 * when vector-tile extrusion handles 3D buildings.
 *
 * `?no-3d` disables 3D buildings, `?buildings3d=<name>` selects an explicit archive,
 * and otherwise `config.splitTilesets?.buildings3dTileset` decides.
 */
export function activeBuildings3dTileset(config: EarthConfig): string | null {
	if (pageSearchParam("no-3d") !== null) return null

	return pageTilesetParam("buildings3d") ?? config.splitTilesets?.buildings3dTileset ?? null
}

/**
 * Whether photographic PLATEAU 3D Tiles city models are enabled for the current page.
 *
 * Photographic PLATEAU meshes stay off by default so Japanese cities use styled buildings.
 * Pass `?plateau` to opt in while compact `buildings3d` tiles and `?no-3d` are inactive.
 */
export function isPlateauImageryEnabled(config: EarthConfig): boolean {
	if (pageSearchParam("no-3d") !== null) return false

	if (activeBuildings3dTileset(config) !== null) return false

	return pageSearchParam("plateau") !== null
}

function basemapTileJSONURL(config: EarthConfig): URL {
	const name = pageTilesetParam("basemap")

	return name ? new URL(`${name}.json`, config.tileWorkerURL) : config.basemapTileJSONURL
}

type SplitLayerParam = "streets" | "buildings" | "districts" | "nature" | "trees" | "land-texture"

function configuredSplitURL(config: EarthConfig, parameter: SplitLayerParam): string | null {
	const split = config.splitTilesets

	if (!split) return null

	switch (parameter) {
		case "streets":
			return split.streetsTileJSONURL?.href ?? null
		case "buildings":
			return split.buildingsTileJSONURL?.href ?? null
		case "districts":
			return split.districtsTileJSONURL?.href ?? null
		case "nature":
			return split.natureTileJSONURL?.href ?? null
		case "trees":
			return split.treesTileJSONURL?.href ?? null
		case "land-texture":
			return split.landTextureTileJSONURL?.href ?? null
	}
}

function optionalTilesetURL(
	config: EarthConfig,
	parameter: SplitLayerParam,
	useConfiguredDefaults: boolean
): string | null {
	const name = pageTilesetParam(parameter)

	if (name) return new URL(`${name}.json`, config.tileWorkerURL).href

	return useConfiguredDefaults ? configuredSplitURL(config, parameter) : null
}

/**
 * The TileJSON of the postcode tile set published beside an overlay.
 *
 * `-postcodes` goes before the first dot of the overlay's name.
 */
function postcodeTileJSONURL(overlayURL: string): string {
	const url = new URL(overlayURL)
	const file = url.pathname.slice(url.pathname.lastIndexOf("/") + 1)
	const dot = file.indexOf(".")

	return new URL(`${file.slice(0, dot)}-postcodes${file.slice(dot)}`, url).href
}

/**
 * The source layers a TileJSON lists in `vector_layers`.
 *
 * An unreadable TileJSON answers an empty set and logs the failure.
 * With `absentIsExpected`, a 404 answers the empty set without the log, because the tile set is optional.
 */
async function readVectorLayers(
	tileJSONURL: string,
	options: { absentIsExpected?: boolean } = {}
): Promise<ReadonlySet<string>> {
	try {
		const response = await fetch(tileJSONURL)

		if (response.status === HTTP_NOT_FOUND && options.absentIsExpected) return new Set()

		if (!response.ok) throw new Error(`${tileJSONURL} answered ${response.status}`)

		const tileJSON = (await response.json()) as { vector_layers?: Array<{ id: string }> }

		return new Set((tileJSON.vector_layers ?? []).map((layer) => layer.id))
	} catch (error) {
		console.warn("[mailwoman earth] basemap TileJSON unreadable; drawing without the build-only layers", error)

		return new Set()
	}
}

/**
 * Probes an optional raster TileJSON carrying `tiles` instead of `vector_layers`.
 */
async function probeRasterTileJSON(tileJSONURL: string | null): Promise<string | null> {
	if (!tileJSONURL) return null

	try {
		const response = await fetch(tileJSONURL)

		if (response.status === HTTP_NOT_FOUND || !response.ok) return null

		const tileJSON = (await response.json()) as { tiles?: unknown; tilejson?: unknown }

		return Array.isArray(tileJSON.tiles) || typeof tileJSON.tilejson === "string" ? tileJSONURL : null
	} catch {
		return null
	}
}

/**
 * Reads the requested tile set's TileJSON and decides whether it is the basemap or an overlay.
 *
 * An unreadable TileJSON keeps the requested tile set as the basemap.
 * An overlay without a postcode tile set beside it, such as `wof.v1`, draws without postcodes.
 */
export async function readBasemapSources(config: EarthConfig): Promise<BasemapSources> {
	const customBasemapRequested = pageTilesetParam("basemap") !== null
	const requested = basemapTileJSONURL(config).href

	const probeOptional = (url: string | null): Promise<ReadonlySet<string>> =>
		url ? readVectorLayers(url, { absentIsExpected: true }) : Promise.resolve(new Set<string>())

	const probeSplit = async (useConfiguredDefaults: boolean) => {
		const streetsURL = optionalTilesetURL(config, "streets", useConfiguredDefaults)
		const buildingsURL = optionalTilesetURL(config, "buildings", useConfiguredDefaults)
		const districtsURL = optionalTilesetURL(config, "districts", useConfiguredDefaults)
		const natureURL = optionalTilesetURL(config, "nature", useConfiguredDefaults)
		const treesURL = optionalTilesetURL(config, "trees", useConfiguredDefaults)
		const landTextureURL = optionalTilesetURL(config, "land-texture", useConfiguredDefaults)

		const [streetsLayers, buildingsLayers, districtsLayers, natureLayers, treesLayers, landTexture] = await Promise.all(
			[
				probeOptional(streetsURL),
				probeOptional(buildingsURL),
				probeOptional(districtsURL),
				probeOptional(natureURL),
				probeOptional(treesURL),
				probeRasterTileJSON(landTextureURL),
			]
		)

		return {
			streets: streetsURL && streetsLayers.size ? { url: streetsURL, layers: streetsLayers } : null,
			buildings: buildingsURL && buildingsLayers.size ? { url: buildingsURL, layers: buildingsLayers } : null,
			districts: districtsURL && districtsLayers.size ? { url: districtsURL, layers: districtsLayers } : null,
			nature: natureURL && natureLayers.size ? { url: natureURL, layers: natureLayers } : null,
			trees: treesURL && treesLayers.size ? { url: treesURL, layers: treesLayers } : null,
			landTexture,
		}
	}

	const [requestedLayers, initialSplit] = await Promise.all([
		readVectorLayers(requested),
		probeSplit(!customBasemapRequested),
	])

	if (!requestedLayers.size || requestedLayers.has(BASEMAP_SOURCE_LAYER)) {
		return {
			baseURL: requested,
			baseLayers: requestedLayers,
			overlay: null,
			postcodes: null,
			...initialSplit,
		}
	}

	const baseURL = config.basemapTileJSONURL.href
	const postcodesURL = postcodeTileJSONURL(requested)

	// When `?basemap=` selects a non-basemap overlay (such as `wof.v2`), Earth falls back to
	// `config.basemapTileJSONURL` underneath it and honors configured split defaults too.
	const [baseLayers, postcodeLayers, overlaySplit] = await Promise.all([
		readVectorLayers(baseURL),
		readVectorLayers(postcodesURL, { absentIsExpected: true }),
		customBasemapRequested && config.splitTilesets ? probeSplit(true) : Promise.resolve(initialSplit),
	])

	return {
		baseURL,
		baseLayers,
		overlay: { url: requested, layers: requestedLayers },
		postcodes: postcodeLayers.size ? { url: postcodesURL, layers: postcodeLayers } : null,
		...overlaySplit,
	}
}
