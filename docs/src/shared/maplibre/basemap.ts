// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createNativeBasemapStyle } from "@mailwoman/cartographer/base"
import type { StyleSpecification } from "maplibre-gl"

/**
 * Vector source ID for the hosted Protomaps planet basemap.
 */
export const BASEMAP_SOURCE_ID = "protomaps"

export interface DocsBasemapOptions {
	lang: string
	colorMode: "light" | "dark"
	variant?: "choropleth" | "guide" | "street"
}

/**
 * Builds a Cartographer-native basemap style for documentation maps in light or dark mode.
 */
export function createDocsBasemapStyle({
	lang,
	colorMode,
	variant = "choropleth",
}: DocsBasemapOptions): StyleSpecification {
	return createNativeBasemapStyle({
		sourceID: BASEMAP_SOURCE_ID,
		tileJSONURL: "https://tiles.mailwoman.post/planet.v4.json",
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
