// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	createNativeBasemapStyle,
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanDistrictsTileSetID,
	MailwomanLandTextureTileSetID,
	MailwomanNatureTileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
	normalizeBasemapLanguage,
	StyleSpecificationComposer,
} from "@mailwoman/cartographer/base"
import { OceanPalette } from "@mailwoman/cartographer/base/ocean"
import { HillshadeTileSetID } from "@mailwoman/cartographer/base/terrain"
import { GuideMapLight, GuideMapPalette, GuideMapSky } from "@mailwoman/cartographer/base/theme"
import type { LayerSpecification, StyleSpecification } from "maplibre-gl"

/**
 * Vector source ID for the hosted Protomaps planet basemap used by documentation maps.
 */
export const BASEMAP_SOURCE_ID = "protomaps"

/**
 * Direct vector tile template for the hosted Protomaps planet tileset.
 */
export const PLANET_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"

/**
 * Maximum native zoom level published in `planet.v4` and Earth's split vector tilesets.
 */
export const PLANET_MAX_ZOOM = 15

/**
 * Direct vector tile template for Earth's geography split tileset.
 */
export const HERO_GEOGRAPHY_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet-2026-12-16-geography/{z}/{x}/{y}.mvt"

/**
 * Direct vector tile template for Earth's streets split tileset (`roads`, `places`, `pois`, `landuse`).
 */
export const HERO_STREETS_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet-2026-12-16-streets/{z}/{x}/{y}.mvt"

/**
 * Direct vector tile template for Earth's 2D building footprints split tileset.
 */
export const HERO_BUILDINGS_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet-2026-12-buildings/{z}/{x}/{y}.mvt"

const HERO_DISTRICTS_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet-2026-12-districts/{z}/{x}/{y}.mvt"
const HERO_NATURE_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet-2026-12-16-nature/{z}/{x}/{y}.mvt"

/**
 * Direct WebP raster tile template for Earth's z0–z11 biome land-texture layer.
 */
export const HERO_LAND_TEXTURE_TILE_TEMPLATE = "https://tiles.mailwoman.post/land-texture.v1/{z}/{x}/{y}.webp"

/**
 * Deepest native zoom level published in `land-texture.v1`.
 */
export const HERO_LAND_TEXTURE_MAX_ZOOM = 11

const HERO_NATURE_MAX_ZOOM = 13

const HERO_VECTOR_SOURCE_LAYERS: ReadonlyMap<string, ReadonlySet<string>> = new Map<string, ReadonlySet<string>>([
	[MailwomanBaseTileSetID, new Set(["boundaries", "earth", "landcover", "water"])],
	[
		MailwomanStreetsTileSetID,
		new Set(["buildings", "facilities", "infrastructure", "landuse", "places", "pois", "roads"]),
	],
	[MailwomanBuildingsTileSetID, new Set(["buildings"])],
	[MailwomanDistrictsTileSetID, new Set(["districts"])],
	[MailwomanNatureTileSetID, new Set(["landcover"])],
])

export interface DocsBasemapOptions {
	lang?: string
	colorMode: "light" | "dark"
	variant?: "choropleth" | "guide" | "street" | "grayscale" | "hero"
}

/**
 * Builds a Cartographer-native basemap style for documentation maps in light or dark mode.
 */
export function createDocsBasemapStyle({
	lang = "en",
	colorMode,
	variant = "choropleth",
}: DocsBasemapOptions): StyleSpecification {
	return createNativeBasemapStyle({
		sourceID: BASEMAP_SOURCE_ID,
		...(variant === "hero"
			? { tiles: [PLANET_TILE_TEMPLATE], minzoom: 0, maxzoom: PLANET_MAX_ZOOM }
			: { tileJSONURL: "https://tiles.mailwoman.post/planet.v4.json" }),
		attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
		lang,
		colorMode,
		variant,
	})
}

const HERO_EXCLUDED_SOURCE_LAYERS = new Set(["pois", "facilities"])

/**
 * Replaces a zoom-driven `interpolate` text-size expression with its middle stop's value
 * so labels stay at a steady size during animated dives instead of expanding and contracting.
 */
function stabilizeZoomExpression(value: unknown): unknown {
	if (!Array.isArray(value) || value[0] !== "interpolate") return value

	const input = value[2]

	if (!Array.isArray(input) || input[0] !== "zoom") return value

	const stopCount = Math.floor((value.length - 3) / 2)

	if (stopCount <= 0) return value

	const midStop = Math.floor(stopCount / 2)

	return value[3 + midStop * 2 + 1]
}

function adaptHeroLayer(layer: LayerSpecification): LayerSpecification {
	if (layer.type === "background") {
		return {
			...layer,
			paint: {
				...layer.paint,
				"background-color": ["interpolate", ["linear"], ["zoom"], 6.5, OceanPalette.abyss, 7.5, GuideMapPalette.ground],
			},
		}
	}

	if (layer.type === "symbol") {
		const layout = layer.layout ? { ...layer.layout } : undefined

		if (layout && "text-size" in layout) {
			layout["text-size"] = stabilizeZoomExpression(layout["text-size"]) as (typeof layout)["text-size"]
		}

		if (layout && "text-letter-spacing" in layout) {
			layout["text-letter-spacing"] = stabilizeZoomExpression(
				layout["text-letter-spacing"]
			) as (typeof layout)["text-letter-spacing"]
		}

		return {
			...layer,
			...(layout ? { layout } : {}),
		}
	}

	return layer
}

/**
 * Builds Earth's default split-tileset Mercator style for the homepage hero map.
 *
 * Omits DEM terrain hillshade, 3D extrusions, and non-target POI/venue labels.
 * Transitions the unloaded-tile background to warm ground above z7 and freezes symbol
 * text sizes so labels fade in without growing or contracting during dives.
 */
export function createHeroBasemapStyle(lang = "en"): StyleSpecification {
	const style = new StyleSpecificationComposer({
		language: normalizeBasemapLanguage(lang),
		hillshadeSource: null,
		light: GuideMapLight,
		sky: GuideMapSky,
		sources: {
			[MailwomanBaseTileSetID]: {
				type: "vector",
				tiles: [HERO_GEOGRAPHY_TILE_TEMPLATE],
				minzoom: 0,
				maxzoom: PLANET_MAX_ZOOM,
				attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
			},
			[MailwomanStreetsTileSetID]: {
				type: "vector",
				tiles: [HERO_STREETS_TILE_TEMPLATE],
				minzoom: 0,
				maxzoom: PLANET_MAX_ZOOM,
			},
			[MailwomanBuildingsTileSetID]: {
				type: "vector",
				tiles: [HERO_BUILDINGS_TILE_TEMPLATE],
				minzoom: 0,
				maxzoom: PLANET_MAX_ZOOM,
			},
			[MailwomanDistrictsTileSetID]: {
				type: "vector",
				tiles: [HERO_DISTRICTS_TILE_TEMPLATE],
				minzoom: 0,
				maxzoom: PLANET_MAX_ZOOM,
			},
			[MailwomanNatureTileSetID]: {
				type: "vector",
				tiles: [HERO_NATURE_TILE_TEMPLATE],
				minzoom: 0,
				maxzoom: HERO_NATURE_MAX_ZOOM,
			},
			[MailwomanLandTextureTileSetID]: {
				type: "raster",
				tiles: [HERO_LAND_TEXTURE_TILE_TEMPLATE],
				tileSize: 256,
				minzoom: 0,
				maxzoom: HERO_LAND_TEXTURE_MAX_ZOOM,
			},
		},
	}).toJSON()

	const layers = style.layers
		.filter((layer) => {
			if (layer.type === "fill-extrusion") return false

			if (layer.id.startsWith("pois") || layer.id === "address_label") return false

			if ("source" in layer) {
				if (layer.source === HillshadeTileSetID || layer.source === MailwomanTreesTileSetID) return false

				if ("source-layer" in layer) {
					const sourceLayer = String(layer["source-layer"])

					if (HERO_EXCLUDED_SOURCE_LAYERS.has(sourceLayer)) return false

					const available = HERO_VECTOR_SOURCE_LAYERS.get(layer.source)

					if (available && !available.has(sourceLayer)) return false
				}
			}

			return true
		})
		.map(adaptHeroLayer)

	return {
		...style,
		layers,
	}
}

/**
 * Returns the first boundary layer ID so choropleth fills draw beneath map borders.
 */
export function firstBoundaryLayerID(style: StyleSpecification): string | undefined {
	return style.layers.find((layer) => layer.type === "line" && layer.id.startsWith("boundaries_"))?.id
}

/**
 * Returns the first symbol layer ID in a style so choropleth fills can insert beneath map labels.
 */
export function firstSymbolLayerID(style: StyleSpecification): string | undefined {
	return style.layers.find((layer) => layer.type === "symbol")?.id
}
