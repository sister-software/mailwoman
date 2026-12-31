// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, it } from "vitest"

import {
	BASEMAP_STYLE_NAMES,
	createBasemapStyle,
	createNativeBasemapStyle,
	isBasemapLanguage,
	normalizeBasemapLanguage,
} from "#base/standalone"
import { MailwomanBaseTileSetID } from "#base/theme"
import { PROTOMAPS_GLYPHS_URL } from "#styles/assets"

const tileJSON = {
	tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
	minzoom: 0,
	maxzoom: 15,
	bounds: [-180, -90, 180, 90] as [number, number, number, number],
	attribution: "© OpenStreetMap",
}

describe("createBasemapStyle", () => {
	it.each(BASEMAP_STYLE_NAMES)("builds a valid style for %s", (style) => {
		const spec = createBasemapStyle({ tileJSON, style })

		expect(validateStyleMin(spec)).toEqual([])
		expect(Object.keys(spec.sources)).toEqual([MailwomanBaseTileSetID])
		expect(spec.glyphs).toBe(PROTOMAPS_GLYPHS_URL)
		expect(spec.layers.length).toBeGreaterThan(50)
		expect(spec.layers.every((layer) => !("source" in layer) || layer.source === MailwomanBaseTileSetID)).toBe(true)
	})

	it("copies the TileJSON's tiles and zoom range into its one vector source", () => {
		const source = createBasemapStyle({ tileJSON }).sources[MailwomanBaseTileSetID]

		expect(source).toEqual({ type: "vector", ...tileJSON })
	})

	it("reads the sprite of the flavor a theme starts from", () => {
		expect(createBasemapStyle({ tileJSON, style: "dark" }).sprite).toMatch(/\/sprites\/v4\/dark$/)
		expect(createBasemapStyle({ tileJSON, style: "mailwoman" }).sprite).toMatch(/\/sprites\/v4\/light$/)
		expect(createBasemapStyle({ tileJSON, style: "mailwoman-dark" }).sprite).toMatch(/\/sprites\/v4\/dark$/)
	})

	it("labels in the requested language, normalizes regional tags, and refuses a malformed tag", () => {
		const labels = stringifyJSON(createBasemapStyle({ tileJSON, lang: "ja" }).layers)
		const ptLabels = stringifyJSON(createBasemapStyle({ tileJSON, lang: "pt-BR" }).layers)
		const zhHansLabels = stringifyJSON(createBasemapStyle({ tileJSON, lang: "zh-Hans" }).layers)

		expect(labels).toContain("name:ja")
		expect(ptLabels).toContain("name:pt")
		expect(ptLabels).not.toContain("name:pt-BR")
		expect(zhHansLabels).toContain("name:zh-Hans")
		expect(isBasemapLanguage("zh-Hans")).toBe(true)
		expect(isBasemapLanguage("en;drop")).toBe(false)
		expect(() => createBasemapStyle({ tileJSON, lang: "EN" })).toThrow(/invalid language tag/)
	})
})

describe("normalizeBasemapLanguage", () => {
	it("maps regional tags to Protomaps tile languages and preserves Han script variants", () => {
		expect(normalizeBasemapLanguage(undefined)).toBe("en")
		expect(normalizeBasemapLanguage("")).toBe("en")
		expect(normalizeBasemapLanguage("pt-BR")).toBe("pt")
		expect(normalizeBasemapLanguage("zh-Hans")).toBe("zh-Hans")
		expect(normalizeBasemapLanguage("zh-Hant")).toBe("zh-Hant")
		expect(normalizeBasemapLanguage("zh-CN")).toBe("zh-Hans")
		expect(normalizeBasemapLanguage("zh-TW")).toBe("zh-Hant")
		expect(normalizeBasemapLanguage("zh")).toBe("zh-Hans")
		expect(normalizeBasemapLanguage("ar-SA")).toBe("ar")
		expect(normalizeBasemapLanguage("ko-KR")).toBe("ko")
		expect(normalizeBasemapLanguage("it-CH")).toBe("it")
		expect(normalizeBasemapLanguage("xx-YY")).toBe("en")
	})
})

describe("createNativeBasemapStyle hero variant", () => {
	it.each(["light", "dark"] as const)(
		"builds a minimal sprite-free %s hero style with inline vector tiles",
		(colorMode) => {
			const spec = createNativeBasemapStyle({
				tiles: tileJSON.tiles,
				minzoom: tileJSON.minzoom,
				maxzoom: tileJSON.maxzoom,
				attribution: tileJSON.attribution,
				colorMode,
				variant: "hero",
			})

			expect(validateStyleMin(spec)).toEqual([])
			expect(spec.sprite).toBeUndefined()
			expect(spec.layers.length).toBeLessThanOrEqual(15)
			expect(spec.layers.some((layer) => "source-layer" in layer && layer["source-layer"] === "pois")).toBe(false)

			expect(spec.sources[MailwomanBaseTileSetID]).toEqual({
				type: "vector",
				tiles: tileJSON.tiles,
				minzoom: 0,
				maxzoom: 15,
				attribution: tileJSON.attribution,
			})
		}
	)

	it("prefers name:<lang> with local and English fallbacks when lang is supplied", () => {
		const ptSpec = createNativeBasemapStyle({
			tiles: tileJSON.tiles,
			colorMode: "light",
			variant: "hero",
			lang: "pt-BR",
		})

		expect(validateStyleMin(ptSpec)).toEqual([])

		const placeLayer = ptSpec.layers.find((layer) => layer.id === "places_locality")

		expect(placeLayer?.type === "symbol" ? placeLayer.layout?.["text-field"] : null).toEqual([
			"coalesce",
			["get", "name:pt"],
			["get", "name"],
			["get", "name:en"],
		])

		const zhSpec = createNativeBasemapStyle({
			tiles: tileJSON.tiles,
			colorMode: "dark",
			variant: "hero",
			lang: "zh-Hant",
		})

		expect(validateStyleMin(zhSpec)).toEqual([])

		const countryLayer = zhSpec.layers.find((layer) => layer.id === "places_country")

		expect(countryLayer?.type === "symbol" ? countryLayer.layout?.["text-field"] : null).toEqual([
			"coalesce",
			["get", "name:zh-Hant"],
			["get", "name"],
			["get", "name:en"],
		])
	})
})
