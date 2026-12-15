// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createNativeBasemapStyle } from "@mailwoman/cartographer/base"
import type { StyleSpecification } from "maplibre-gl"

/**
 * Vector source ID for the hosted Protomaps planet basemap.
 */
export const BASEMAP_SOURCE_ID = "protomaps"

/**
 * Direct vector tile template for the hosted Protomaps planet tileset.
 */
export const PLANET_TILE_TEMPLATE = "https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"

/**
 * Maximum native zoom level published in `planet.v4`.
 */
export const PLANET_MAX_ZOOM = 15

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

/**
 * Returns the first symbol layer ID in a style so choropleth fills can insert beneath map labels.
 */
export function firstSymbolLayerID(style: StyleSpecification): string | undefined {
	return style.layers.find((layer) => layer.type === "symbol")?.id
}
