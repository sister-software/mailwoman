// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A self-contained basemap style over the Protomaps planet tileset: one vector source
 *   and the `@protomaps/basemaps` layers, with no terrain, bathymetry or buildings tileset.
 *
 *   `StyleSpecificationComposer` builds Earth's style.
 *   That style adds raster DEM sources, a GeoJSON land underlay, sky and light.
 *
 *   A client that renders only vector tiles, such as QGIS, or a page that wants
 *   a plain basemap, reads this style instead.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "@maplibre/maplibre-gl-style-spec"
import { type Flavor, get_country_name, get_multiline_name, layers, namedFlavor } from "@protomaps/basemaps"

import { MailwomanBaseFlavor, MailwomanBaseTileSetID, MailwomanDarkFlavor } from "#base/theme"
import { PROTOMAPS_GLYPHS_URL, protomapsSpriteURL, type ProtomapsSpriteName } from "#styles/assets"
import { MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"
import type { TileJSON } from "#tiles/schema"

/**
 * The basemap styles a caller selects by name: the Protomaps stock flavors and the two Mailwoman themes.
 */
export const BASEMAP_STYLE_NAMES = [
	"light",
	"dark",
	"white",
	"grayscale",
	"black",
	"mailwoman",
	"mailwoman-dark",
] as const

export type BasemapStyleName = (typeof BASEMAP_STYLE_NAMES)[number]

export function isBasemapStyleName(value: string): value is BasemapStyleName {
	return (BASEMAP_STYLE_NAMES as readonly string[]).includes(value)
}

/**
 * The flavor and sprite sheet of each style in {@linkcode BASEMAP_STYLE_NAMES}.
 *
 * A Mailwoman theme reads the sprite of the stock flavor it starts from.
 */
const BASEMAP_STYLES: Record<BasemapStyleName, { flavor: () => Flavor; sprite: ProtomapsSpriteName }> = {
	light: { flavor: () => namedFlavor("light"), sprite: "light" },
	dark: { flavor: () => namedFlavor("dark"), sprite: "dark" },
	white: { flavor: () => namedFlavor("white"), sprite: "white" },
	grayscale: { flavor: () => namedFlavor("grayscale"), sprite: "grayscale" },
	black: { flavor: () => namedFlavor("black"), sprite: "black" },
	mailwoman: { flavor: () => MailwomanBaseFlavor, sprite: "light" },
	"mailwoman-dark": { flavor: () => MailwomanDarkFlavor, sprite: "dark" },
}

/**
 * A label language: a lowercase ISO 639 code, optionally followed by subtags,
 * such as `en`, `ja` or `zh-Hans`.
 */
const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

export function isBasemapLanguage(value: string): boolean {
	return LANGUAGE_TAG.test(value)
}

export interface BasemapStyleOptions {
	/**
	 * The planet tileset's TileJSON.
	 *
	 * Its tile URLs, zoom range, bounds and attribution go into the style's source,
	 * so the style loads without a second request for the TileJSON.
	 */
	tileJSON: Pick<TileJSON, "tiles" | "minzoom" | "maxzoom" | "bounds" | "attribution">
	style?: BasemapStyleName
	/**
	 * The label language.
	 *
	 * @defaultValue `"en"`
	 */
	lang?: string
}

/**
 * A MapLibre style for the Protomaps planet tileset in one of {@linkcode BASEMAP_STYLE_NAMES}.
 *
 * @throws on a language tag outside {@linkcode isBasemapLanguage}.
 */
export function createBasemapStyle(options: BasemapStyleOptions): StyleSpecification {
	const name = options.style ?? "light"
	const lang = options.lang ?? "en"

	if (!isBasemapLanguage(lang)) throw new Error(`createBasemapStyle: invalid language tag ${stringifyJSON(lang)}`)

	const { flavor, sprite } = BASEMAP_STYLES[name]
	const { tiles, minzoom, maxzoom, bounds, attribution } = options.tileJSON

	return {
		version: 8,
		name: `Mailwoman ${name}`,
		glyphs: PROTOMAPS_GLYPHS_URL,
		sprite: protomapsSpriteURL(sprite),
		sources: {
			[MailwomanBaseTileSetID]: {
				type: "vector",
				tiles,
				minzoom,
				maxzoom,
				bounds,
				...(attribution ? { attribution } : {}),
			},
		},
		layers: layers(MailwomanBaseTileSetID, flavor(), { lang }),
	}
}

export interface NativeBasemapOptions {
	/**
	 * Vector source ID for `planet.v4.json`.
	 */
	sourceID?: string
	/**
	 * Hosted TileJSON URL for the Protomaps planet vector tiles.
	 */
	tileJSONURL: string
	/**
	 * Attribution HTML shown in MapLibre's attribution control.
	 */
	attribution?: string
	/**
	 * Label language tag (`"en"`, `"ja"`, etc.).
	 */
	lang?: string
	/**
	 * Light or dark appearance.
	 */
	colorMode: "light" | "dark"
	/**
	 * Map styling variant: `"choropleth"`, `"guide"`, or `"street"`.
	 */
	variant?: "choropleth" | "guide" | "street"
}

const NATIVE_PALETTES = {
	light: {
		background: "#dde7f0",
		earth: "#f3f4f7",
		water: "#d8e5f1",
		landcover: "#e7eee8",
		roadMinor: "#e2e6ee",
		roadMajor: "#cfd6e4",
		boundaryRegion: "rgba(56, 66, 86, 0.22)",
		boundaryCountry: "rgba(42, 50, 68, 0.42)",
		labelCountry: "#1f2430",
		labelRegion: "#475066",
		labelLocality: "#2a3142",
		labelHalo: "#f6f8fc",
	},
	dark: {
		background: "#0d1220",
		earth: "#181d2e",
		water: "#0f1526",
		landcover: "#1b2433",
		roadMinor: "#252c42",
		roadMajor: "#343d59",
		boundaryRegion: "rgba(180, 192, 220, 0.16)",
		boundaryCountry: "rgba(196, 208, 236, 0.34)",
		labelCountry: "#eef1fa",
		labelRegion: "#aeb7cf",
		labelLocality: "#d7ddf0",
		labelHalo: "#111524",
	},
} as const

/**
 * Builds a single-source Cartographer basemap style with population-rank label hierarchy.
 */
export function createNativeBasemapStyle(options: NativeBasemapOptions): StyleSpecification {
	const sourceID = options.sourceID ?? MailwomanBaseTileSetID
	const lang = options.lang ?? "en"
	const variant = options.variant ?? "choropleth"

	if (variant === "street") {
		const flavor = options.colorMode === "dark" ? MailwomanDarkFlavor : MailwomanBaseFlavor

		return {
			version: 8,
			name: `Mailwoman street ${options.colorMode}`,
			glyphs: PROTOMAPS_GLYPHS_URL,
			sprite: protomapsSpriteURL(options.colorMode === "dark" ? "dark" : "light"),
			sources: {
				[sourceID]: {
					type: "vector",
					url: options.tileJSONURL,
					...(options.attribution ? { attribution: options.attribution } : {}),
				},
			},
			layers: layers(sourceID, flavor, { lang }),
		}
	}

	const palette = NATIVE_PALETTES[options.colorMode]
	const popRank: ExpressionSpecification = ["coalesce", ["get", "population_rank"], 0]
	const countryName = get_country_name(lang) as ExpressionSpecification
	const multilineName = get_multiline_name(lang, undefined, MAP_FONT_REGULAR) as ExpressionSpecification

	const styleLayers: LayerSpecification[] = [
		{
			id: "background",
			type: "background",
			paint: { "background-color": palette.background },
		},
		{
			id: "earth",
			type: "fill",
			source: sourceID,
			"source-layer": "earth",
			paint: { "fill-color": palette.earth },
		},
		...(variant === "guide"
			? [
					{
						id: "landcover",
						type: "fill" as const,
						source: sourceID,
						"source-layer": "landcover",
						paint: { "fill-color": palette.landcover, "fill-opacity": 0.65 },
					},
				]
			: []),
		{
			id: "water",
			type: "fill",
			source: sourceID,
			"source-layer": "water",
			paint: { "fill-color": palette.water },
		},
		{
			id: "roads_minor",
			type: "line",
			source: sourceID,
			"source-layer": "roads",
			minzoom: variant === "guide" ? 10 : 11,
			filter: ["in", ["get", "kind"], ["literal", ["minor_road", "other"]]],
			paint: {
				"line-color": palette.roadMinor,
				"line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.4, 15, 1.4],
			},
		},
		{
			id: "roads_major",
			type: "line",
			source: sourceID,
			"source-layer": "roads",
			minzoom: variant === "guide" ? 6 : 8,
			filter: ["in", ["get", "kind"], ["literal", ["highway", "major_road", "medium_road"]]],
			paint: {
				"line-color": palette.roadMajor,
				"line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 12, 1.4, 16, 2.8],
			},
		},
		{
			id: "boundaries_region",
			type: "line",
			source: sourceID,
			"source-layer": "boundaries",
			minzoom: 4,
			filter: ["==", ["get", "kind"], "region"],
			paint: {
				"line-color": palette.boundaryRegion,
				"line-width": 0.6,
				"line-dasharray": [4, 2],
			},
		},
		{
			id: "boundaries_country",
			type: "line",
			source: sourceID,
			"source-layer": "boundaries",
			filter: ["==", ["get", "kind"], "country"],
			paint: {
				"line-color": palette.boundaryCountry,
				"line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.65, 6, 1.2],
			},
		},
		{
			id: "places_region",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: 4,
			filter: ["==", ["get", "kind"], "region"],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], 100],
				"text-field": ["step", ["zoom"], ["coalesce", ["get", "ref:en"], ["get", "ref"]], 6, multilineName],
				"text-font": [MAP_FONT_MEDIUM],
				"text-letter-spacing": 0.12,
				"text-size": ["interpolate", ["linear"], ["zoom"], 4, 10.5, 6, 12.5, 9, 15],
				"text-padding": 10,
				"text-transform": "uppercase",
			},
			paint: {
				"text-color": palette.labelRegion,
				"text-halo-color": palette.labelHalo,
				"text-halo-width": 1.8,
				"text-halo-blur": 0.3,
			},
		},
		{
			id: "places_locality",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: variant === "guide" ? 3 : 4.2,
			filter:
				variant === "guide"
					? ["==", ["get", "kind"], "locality"]
					: [
							"all",
							["==", ["get", "kind"], "locality"],
							["step", ["zoom"], [">=", popRank, 11], 6, [">=", popRank, 8], 8, true],
						],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], ["get", "min_zoom"], 100],
				"text-field": multilineName,
				"text-font": ["case", [">=", popRank, 8], ["literal", [MAP_FONT_MEDIUM]], ["literal", [MAP_FONT_REGULAR]]],
				"text-padding": ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 12, 12, 14],
				"text-size": [
					"interpolate",
					["linear"],
					["zoom"],
					4,
					["step", popRank, 10.5, 11, 12],
					8,
					["step", popRank, 11, 7, 13, 10, 15],
					12,
					["step", popRank, 12, 7, 14.5, 10, 17],
				],
			},
			paint: {
				"text-color": palette.labelLocality,
				"text-halo-color": palette.labelHalo,
				"text-halo-width": 2,
				"text-halo-blur": 0.25,
			},
		},
		{
			id: "places_country",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: 1,
			filter: ["==", ["get", "kind"], "country"],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], ["get", "min_zoom"], 100],
				"text-field": countryName,
				"text-font": [MAP_FONT_MEDIUM],
				"text-letter-spacing": 0.1,
				"text-padding": ["interpolate", ["linear"], ["zoom"], 1, 12, 4, 10, 8, 8],
				"text-size": [
					"interpolate",
					["linear"],
					["zoom"],
					1,
					["step", popRank, 9.5, 10, 11.5],
					4,
					["step", popRank, 11, 9, 14],
					7,
					["step", popRank, 13, 8, 17],
				],
				"text-transform": "uppercase",
			},
			paint: {
				"text-color": palette.labelCountry,
				"text-halo-color": palette.labelHalo,
				"text-halo-width": 2.1,
				"text-halo-blur": 0.3,
			},
		},
	]

	return {
		version: 8,
		name: `Mailwoman native ${variant} ${options.colorMode}`,
		glyphs: PROTOMAPS_GLYPHS_URL,
		sprite: protomapsSpriteURL(options.colorMode === "dark" ? "dark" : "light"),
		sources: {
			[sourceID]: {
				type: "vector",
				url: options.tileJSONURL,
				...(options.attribution ? { attribution: options.attribution } : {}),
			},
		},
		layers: styleLayers,
	}
}
