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

import { getBestMatchLocale } from "@mailwoman/sdk/locale/display"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "@maplibre/maplibre-gl-style-spec"
import { type Flavor, language_script_pairs, layers, namedFlavor } from "@protomaps/basemaps"

import { MailwomanBaseFlavor, MailwomanDarkFlavor } from "#base/flavors"
import { getCountryNameExpression, getMultilineNameExpression } from "#base/i18n"
import { MailwomanBaseTileSetID } from "#base/theme"
import { PROTOMAPS_GLYPHS_URL, protomapsSpriteURL, type ProtomapsSpriteName } from "#styles/assets"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"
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

let cachedProtomapsLanguages: readonly string[] | null = null

function protomapsBasemapLanguages(): readonly string[] {
	cachedProtomapsLanguages ??= language_script_pairs.map((pair) => pair.lang)

	return cachedProtomapsLanguages
}

/**
 * Normalizes a BCP 47 UI locale tag to the Protomaps vector-tile language key it corresponds to.
 *
 * Maps regional tags such as `pt-BR` to `pt`, preserves Han script tags (`zh-Hans`, `zh-Hant`)
 * present in Protomaps planet tiles, and maps `zh-CN`/`zh-TW` to their Han script tags.
 *
 * @public
 */
export function normalizeBasemapLanguage(lang?: string): string {
	if (!lang) return "en"

	return getBestMatchLocale(lang, protomapsBasemapLanguages()) ?? "en"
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
	const rawLang = options.lang ?? "en"

	if (!isBasemapLanguage(rawLang)) {
		throw new Error(`createBasemapStyle: invalid language tag ${stringifyJSON(rawLang)}`)
	}

	const lang = normalizeBasemapLanguage(rawLang)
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
	 *
	 * Omit when `tiles` is provided inline to avoid a TileJSON round-trip.
	 */
	tileJSONURL?: string
	/**
	 * Inline vector tile URL templates (for example `https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt`).
	 */
	tiles?: string[]
	/**
	 * Minimum zoom level for inline `tiles`.
	 */
	minzoom?: number
	/**
	 * Maximum zoom level for inline `tiles`.
	 */
	maxzoom?: number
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
	 * Map styling variant: `"choropleth"`, `"guide"`, `"street"`, `"grayscale"`, or `"hero"`.
	 */
	variant?: "choropleth" | "guide" | "street" | "grayscale" | "hero"
}

const HERO_PALETTES = {
	light: {
		background: "#cdd2d8",
		earth: "#e5e6e8",
		park: "#dadce0",
		water: "#cdd2d8",
		building: "#d6d8dc",
		buildingOutline: "#c8cbd1",
		rail: "#c5c9d0",
		roadMinor: "#f7f8fa",
		roadMajor: "#ffffff",
		roadHighway: "#ffffff",
		roadLabel: "#565d68",
		roadHalo: "#f5f6f8",
		boundaryCountry: "rgba(86, 93, 104, 0.38)",
		countryLabel: "#68707d",
		placeLabel: "#5f6672",
		placeHalo: "#eceef2",
	},
	dark: {
		background: "#0d1220",
		earth: "#181d2e",
		park: "#1d2438",
		water: "#0f1526",
		building: "#22293e",
		buildingOutline: "#2b344d",
		rail: "#2d3650",
		roadMinor: "#28314a",
		roadMajor: "#364161",
		roadHighway: "#425075",
		roadLabel: "#a7b2cc",
		roadHalo: "#141928",
		boundaryCountry: "rgba(184, 195, 220, 0.28)",
		countryLabel: "#94a3c4",
		placeLabel: "#b8c3dc",
		placeHalo: "#141928",
	},
} as const

const NATIVE_PALETTES = {
	light: {
		background: "#dde7f0",
		earth: "#f3f4f7",
		water: "#d8e5f1",
		landcover: "#e7eee8",
		roadMinor: "#e2e6ee",
		roadMajor: "#cfd6e4",
		boundaryRegion: "rgba(26, 34, 52, 0.34)",
		boundaryCountry: "rgba(20, 26, 40, 0.54)",
		labelCountry: "#1f2430",
		labelRegion: "#525c72",
		labelLocality: "#171a1d",
		labelHalo: "#f6f8fc",
	},
	dark: {
		background: "#0d1220",
		earth: "#181d2e",
		water: "#0f1526",
		landcover: "#1b2433",
		roadMinor: "#252c42",
		roadMajor: "#343d59",
		boundaryRegion: "rgba(180, 194, 224, 0.22)",
		boundaryCountry: "rgba(210, 222, 245, 0.36)",
		labelCountry: "#f2f5ff",
		labelRegion: "#c2cce3",
		labelLocality: "#f6f8ff",
		labelHalo: "#0f1424",
	},
} as const

function buildVectorSource(options: NativeBasemapOptions) {
	if (options.tiles?.length) {
		return {
			type: "vector" as const,
			tiles: options.tiles,
			minzoom: options.minzoom ?? 0,
			maxzoom: options.maxzoom ?? 15,
			...(options.attribution ? { attribution: options.attribution } : {}),
		}
	}

	return {
		type: "vector" as const,
		url: options.tileJSONURL,
		...(options.attribution ? { attribution: options.attribution } : {}),
	}
}

/**
 * Minimal architectural street basemap for high-zoom hero canvases.
 *
 * Uses static local-first labels (`name` with `name:en` fallback) by default.
 * When `options.lang` is set, prefers `name:<lang>` before `name` and `name:en`.
 *
 * Uses one glyph stack and no sprites or POI layers so tile caches survive city jumps.
 */
function buildHeroBasemapStyle(sourceID: string, options: NativeBasemapOptions): StyleSpecification {
	const palette = HERO_PALETTES[options.colorMode]
	const lang = options.lang ? normalizeBasemapLanguage(options.lang) : null

	const localName: ExpressionSpecification = lang
		? lang === "en"
			? ["coalesce", ["get", "name:en"], ["get", "name"]]
			: ["coalesce", ["get", `name:${lang}`], ["get", "name"], ["get", "name:en"]]
		: ["coalesce", ["get", "name"], ["get", "name:en"]]

	const heroLayers: LayerSpecification[] = [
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
		{
			id: "landuse_park",
			type: "fill",
			source: sourceID,
			"source-layer": "landuse",
			filter: [
				"in",
				["get", "kind"],
				[
					"literal",
					[
						"park",
						"garden",
						"meadow",
						"grass",
						"forest",
						"wood",
						"cemetery",
						"pitch",
						"golf_course",
						"nature_reserve",
						"recreation_ground",
						"playground",
					],
				],
			],
			paint: { "fill-color": palette.park },
		},
		{
			id: "water",
			type: "fill",
			source: sourceID,
			"source-layer": "water",
			paint: { "fill-color": palette.water },
		},
		{
			id: "water_stream",
			type: "line",
			source: sourceID,
			"source-layer": "water",
			filter: ["==", ["geometry-type"], "LineString"],
			paint: {
				"line-color": palette.water,
				"line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.8, 16, 2.5],
			},
		},
		{
			id: "buildings",
			type: "fill",
			source: sourceID,
			"source-layer": "buildings",
			minzoom: 13,
			paint: {
				"fill-color": palette.building,
				"fill-outline-color": palette.buildingOutline,
			},
		},
		{
			id: "roads_rail",
			type: "line",
			source: sourceID,
			"source-layer": "roads",
			minzoom: 12,
			filter: [
				"all",
				["==", ["get", "kind"], "rail"],
				[
					"in",
					["get", "kind_detail"],
					[
						"literal",
						["rail", "light_rail", "subway", "tram", "narrow_gauge", "monorail", "funicular", "miniature", "preserved"],
					],
				],
				["!", ["has", "is_tunnel"]],
			],
			paint: {
				"line-color": palette.rail,
				"line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.6, 16, 1.4],
				"line-dasharray": [3, 2],
			},
		},
		{
			id: "roads_minor",
			type: "line",
			source: sourceID,
			"source-layer": "roads",
			minzoom: 12,
			filter: ["in", ["get", "kind"], ["literal", ["minor_road", "other", "path"]]],
			layout: { "line-cap": "round", "line-join": "round" },
			paint: {
				"line-color": palette.roadMinor,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0.6, 15, 2.4, 17, 6],
			},
		},
		{
			id: "roads_major",
			type: "line",
			source: sourceID,
			"source-layer": "roads",
			minzoom: 10,
			filter: ["in", ["get", "kind"], ["literal", ["medium_road", "major_road"]]],
			layout: { "line-cap": "round", "line-join": "round" },
			paint: {
				"line-color": palette.roadMajor,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 10, 0.8, 14, 3.2, 16, 6.5, 17, 10],
			},
		},
		{
			id: "roads_highway",
			type: "line",
			source: sourceID,
			"source-layer": "roads",
			minzoom: 8,
			filter: ["==", ["get", "kind"], "highway"],
			layout: { "line-cap": "round", "line-join": "round" },
			paint: {
				"line-color": palette.roadHighway,
				"line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 8, 1, 14, 4.5, 16, 8.5, 17, 12],
			},
		},
		{
			id: "boundaries_country",
			type: "line",
			source: sourceID,
			"source-layer": "boundaries",
			minzoom: 1,
			maxzoom: 10,
			filter: ["==", ["get", "kind"], "country"],
			paint: {
				"line-color": palette.boundaryCountry,
				"line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.6, 6, 1.2],
			},
		},
		{
			id: "roads_labels",
			type: "symbol",
			source: sourceID,
			"source-layer": "roads",
			minzoom: 13,
			filter: ["in", ["get", "kind"], ["literal", ["highway", "major_road", "medium_road", "minor_road"]]],
			layout: {
				"symbol-placement": "line",
				"symbol-spacing": 320,
				"text-field": localName,
				"text-font": [MAP_FONT_REGULAR],
				"text-size": ["interpolate", ["linear"], ["zoom"], 13, 10, 16, 12],
				"text-padding": 6,
			},
			paint: {
				"text-color": palette.roadLabel,
				"text-halo-color": palette.roadHalo,
				"text-halo-width": 1.6,
			},
		},
		{
			id: "places_subplace",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: 12,
			filter: ["in", ["get", "kind"], ["literal", ["neighbourhood", "suburb", "quarter", "borough"]]],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], 100],
				"text-field": localName,
				"text-font": [MAP_FONT_REGULAR],
				"text-letter-spacing": 0.06,
				"text-size": ["interpolate", ["linear"], ["zoom"], 12, 11, 16, 14],
				"text-padding": 14,
			},
			paint: {
				"text-color": palette.placeLabel,
				"text-halo-color": palette.placeHalo,
				"text-halo-width": 2,
			},
		},
		{
			id: "places_locality",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: 5,
			maxzoom: 15,
			filter: [
				"all",
				["==", ["get", "kind"], "locality"],
				["step", ["zoom"], [">=", ["coalesce", ["get", "population_rank"], 0], 10], 8, true],
			],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], 100],
				"text-field": localName,
				"text-font": [MAP_FONT_REGULAR],
				"text-size": ["interpolate", ["linear"], ["zoom"], 5, 11, 14, 16],
				"text-padding": 12,
			},
			paint: {
				"text-color": palette.placeLabel,
				"text-halo-color": palette.placeHalo,
				"text-halo-width": 2,
			},
		},
		{
			id: "places_country",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: 1,
			maxzoom: 7,
			filter: ["==", ["get", "kind"], "country"],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], ["get", "min_zoom"], 100],
				"text-field": localName,
				"text-font": [MAP_FONT_REGULAR],
				"text-letter-spacing": 0.1,
				"text-size": ["interpolate", ["linear"], ["zoom"], 1, 10, 5, 13],
				"text-padding": 10,
				"text-transform": "uppercase",
			},
			paint: {
				"text-color": palette.countryLabel,
				"text-halo-color": palette.placeHalo,
				"text-halo-width": 1.8,
			},
		},
	]

	return {
		version: 8,
		name: `Mailwoman hero ${options.colorMode}`,
		glyphs: PROTOMAPS_GLYPHS_URL,
		sources: {
			[sourceID]: buildVectorSource(options),
		},
		layers: heroLayers,
	}
}

/**
 * Builds a single-source Cartographer basemap style with population-rank label hierarchy.
 */
export function createNativeBasemapStyle(options: NativeBasemapOptions): StyleSpecification {
	const sourceID = options.sourceID ?? MailwomanBaseTileSetID
	const lang = normalizeBasemapLanguage(options.lang)
	const variant = options.variant ?? "choropleth"

	if (variant === "hero") {
		return buildHeroBasemapStyle(sourceID, options)
	}

	if (variant === "street" || variant === "grayscale") {
		const isDark = options.colorMode === "dark"

		const flavor: Flavor =
			variant === "grayscale"
				? {
						...namedFlavor(isDark ? "dark" : "grayscale"),
						regular: MAP_FONT_REGULAR,
						bold: MAP_FONT_MEDIUM,
						italic: MAP_FONT_ITALIC,
					}
				: isDark
					? MailwomanDarkFlavor
					: MailwomanBaseFlavor

		const spriteName: ProtomapsSpriteName = isDark ? "dark" : variant === "grayscale" ? "grayscale" : "light"

		return {
			version: 8,
			name: `Mailwoman ${variant} ${options.colorMode}`,
			glyphs: PROTOMAPS_GLYPHS_URL,
			sprite: protomapsSpriteURL(spriteName),
			sources: {
				[sourceID]: buildVectorSource(options),
			},
			layers: layers(sourceID, flavor, { lang }),
		}
	}

	const palette = NATIVE_PALETTES[options.colorMode]
	const popRank: ExpressionSpecification = ["coalesce", ["get", "population_rank"], 0]
	const countryName = getCountryNameExpression(lang)
	const multilineName = getMultilineNameExpression(lang, undefined, MAP_FONT_REGULAR)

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
			minzoom: 1,
			filter: ["==", ["get", "kind"], "region"],
			paint: {
				"line-color": palette.boundaryRegion,
				"line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.35, 3, 0.55, 6, 0.9, 10, 1.15],
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 1, 0.55, 3, 0.85, 5, 1],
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
				"line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.8, 6, 1.35],
			},
		},
		{
			id: "places_region",
			type: "symbol",
			source: sourceID,
			"source-layer": "places",
			minzoom: 3,
			filter: ["==", ["get", "kind"], "region"],
			layout: {
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], 100],
				"text-field": ["step", ["zoom"], ["coalesce", ["get", "ref:en"], ["get", "ref"]], 5.5, multilineName],
				"text-font": [MAP_FONT_MEDIUM],
				"text-letter-spacing": 0.16,
				"text-size": ["interpolate", ["linear"], ["zoom"], 3, 10, 5.5, 13, 8.5, 16.5],
				"text-anchor": "center",
				"text-padding": 10,
				"text-transform": "uppercase",
			},
			paint: {
				"text-color": palette.labelRegion,
				"text-opacity": 0.88,
				"text-halo-color": palette.labelHalo,
				"text-halo-width": 2,
				"text-halo-blur": 0.35,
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
				"icon-image": ["step", ["zoom"], ["case", ["==", ["get", "capital"], "yes"], "capital", "townspot"], 8, ""],
				"icon-size": 0.65,
				"icon-padding": ["interpolate", ["linear"], ["zoom"], 4, 2, 8, 5, 12, 6],
				"symbol-sort-key": ["coalesce", ["get", "sort_key"], ["get", "min_zoom"], 100],
				"text-field": multilineName,
				"text-font": ["case", [">=", popRank, 9], ["literal", [MAP_FONT_MEDIUM]], ["literal", [MAP_FONT_REGULAR]]],
				"text-justify": "auto",
				"text-variable-anchor": [
					"step",
					["zoom"],
					["literal", ["bottom", "left", "right", "top"]],
					8,
					["literal", ["center"]],
				],
				"text-radial-offset": 0.35,
				"text-padding": ["interpolate", ["linear"], ["zoom"], 4, 8, 8, 10, 12, 12],
				"text-size": [
					"interpolate",
					["linear"],
					["zoom"],
					4,
					["step", popRank, 10, 11, 11.5],
					8,
					["step", popRank, 10.5, 7, 12, 10, 14],
					12,
					["step", popRank, 11.5, 7, 13.5, 10, 15.5],
				],
			},
			paint: {
				"text-color": palette.labelLocality,
				"text-halo-color": palette.labelHalo,
				"text-halo-width": 2.2,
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
			[sourceID]: buildVectorSource(options),
		},
		layers: styleLayers,
	}
}
