// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { PROTOMAPS_GLYPHS_URL, protomapsSpriteURL } from "@mailwoman/cartographer/styles/assets"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "@mailwoman/cartographer/styles/fonts"
import { layers, namedFlavor } from "@protomaps/basemaps"
import type { StyleSpecification } from "maplibre-gl"

/**
 * Vector source ID for the hosted Protomaps planet basemap.
 */
export const BASEMAP_SOURCE_ID = "protomaps"

export interface DocsBasemapOptions {
	lang: string
	colorMode: "light" | "dark"
}

/**
 * Builds a Protomaps basemap style for documentation maps in light or dark mode.
 */
export function createDocsBasemapStyle({ lang, colorMode }: DocsBasemapOptions): StyleSpecification {
	const flavor = {
		...namedFlavor(colorMode === "dark" ? "dark" : "grayscale"),
		regular: MAP_FONT_REGULAR,
		bold: MAP_FONT_MEDIUM,
		italic: MAP_FONT_ITALIC,
	}

	return {
		version: 8,
		glyphs: PROTOMAPS_GLYPHS_URL,
		sprite: protomapsSpriteURL(colorMode === "dark" ? "dark" : "light"),
		sources: {
			[BASEMAP_SOURCE_ID]: {
				type: "vector",
				url: "https://tiles.mailwoman.post/planet.v4.json",
				attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
			},
		},
		layers: layers(BASEMAP_SOURCE_ID, flavor, { lang }),
	}
}

/**
 * Returns the first symbol layer ID in a style so choropleth fills can insert beneath map labels.
 */
export function firstSymbolLayerID(style: StyleSpecification): string | undefined {
	return style.layers.find((layer) => layer.type === "symbol")?.id
}
