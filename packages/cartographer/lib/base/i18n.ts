// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * MapLibre expression builders for localized country and bilingual multiline place labels.
 *
 * Replaces `@protomaps/basemaps`'s `language_script_pairs` with `@mailwoman/sdk`'s canonical
 * `MailwomanUILocale` table plus `@mailwoman/registry` ISO 639 / ISO 15924 script lookups
 * so `@mailwoman/earth` bundles zero bytes of `@protomaps/basemaps`.
 */

import { getLanguage } from "@mailwoman/registry/iso639/languages"
import { getScript } from "@mailwoman/registry/iso15924/codes"
import type { MailwomanUILocale } from "@mailwoman/sdk"
import type { ExpressionSpecification } from "@maplibre/maplibre-gl-style-spec"

import { MAP_FONT_REGULAR } from "#styles/fonts"

const DEVANAGARI_FONT = "Noto Sans Devanagari Regular v1"

/**
 * Tile `script` property names treated as native (same-script) for each canonical UI locale.
 *
 * An empty array represents Latin script.
 * Protomaps vector tiles encode Latin script by omitting `script`.
 */
const UI_LOCALE_TILE_SCRIPTS: Readonly<Record<MailwomanUILocale, readonly string[]>> = {
	en: [],
	de: [],
	es: [],
	fr: [],
	it: [],
	"pt-BR": [],
	ar: ["Arabic"],
	"zh-Hans": ["Han"],
	"zh-Hant": ["Han"],
	ja: ["Han", "Hiragana", "Katakana", "Mixed-Japanese"],
	ko: ["Hangul"],
}

/**
 * Resolves the tile `script` property names that match a viewer language tag.
 *
 * Returns an empty array for Latin-script languages (encoded by an absent `script` property in tiles).
 */
export function resolveTileScriptsForLanguage(language: string): readonly string[] {
	if (language in UI_LOCALE_TILE_SCRIPTS) {
		return UI_LOCALE_TILE_SCRIPTS[language as MailwomanUILocale]
	}

	const parts = language.split("-")
	const primary = parts[0]?.toLowerCase() ?? "en"
	const explicitScript = parts.find((part) => /^[A-Za-z]{4}$/.test(part))

	const scriptCode = explicitScript
		? `${explicitScript[0]!.toUpperCase()}${explicitScript.slice(1).toLowerCase()}`
		: (getLanguage(primary)?.suppressScript ?? null)

	if (!scriptCode || scriptCode === "Latn") return []

	if (scriptCode === "Jpan") return UI_LOCALE_TILE_SCRIPTS.ja

	if (scriptCode === "Hans" || scriptCode === "Hant" || scriptCode === "Hani") return ["Han"]

	if (scriptCode === "Kore" || scriptCode === "Hang") return ["Hangul"]

	const scriptRecord = getScript(scriptCode)

	return scriptRecord ? [scriptRecord.name] : []
}

function differsFromViewerScript(scriptProp: string, viewerScripts: readonly string[]): ExpressionSpecification {
	if (!viewerScripts.length) {
		return ["has", scriptProp]
	}

	if (viewerScripts.length === 1) {
		return ["!=", ["get", scriptProp], viewerScripts[0]!]
	}

	return ["all", ...viewerScripts.map((scriptName): ExpressionSpecification => ["!=", ["get", scriptProp], scriptName])]
}

function fontForScriptProp(scriptProp: string, fallbackFont: string): ExpressionSpecification {
	return [
		"case",
		["==", ["get", scriptProp], "Devanagari"],
		["literal", [DEVANAGARI_FONT]],
		["literal", [fallbackFont]],
	]
}

/**
 * Builds a MapLibre `format` expression for country labels in the requested language.
 */
export function getCountryNameExpression(language: string): ExpressionSpecification {
	const localized: ExpressionSpecification =
		language === "en" ? ["get", "name:en"] : ["coalesce", ["get", `name:${language}`], ["get", "name:en"]]

	return ["format", localized, {}]
}

/**
 * Builds a MapLibre `case`/`format` expression for single- or multi-script place labels.
 *
 * When a feature's local name uses a script different from the viewer's language, displays the
 * localized name above the local-script name (supporting up to three native `name` slots).
 */
export function getMultilineNameExpression(
	language: string,
	explicitScript?: string,
	regularFont: string = MAP_FONT_REGULAR
): ExpressionSpecification {
	const viewerScripts = explicitScript ? [explicitScript] : resolveTileScriptsForLanguage(language)

	const localizedName: ExpressionSpecification =
		language === "en" ? ["get", "name:en"] : ["coalesce", ["get", `name:${language}`], ["get", "name:en"]]

	const name1: ExpressionSpecification = ["coalesce", ["get", "pgf:name"], ["get", "name"]]
	const name2: ExpressionSpecification = ["coalesce", ["get", "pgf:name2"], ["get", "name2"]]
	const name3: ExpressionSpecification = ["coalesce", ["get", "pgf:name3"], ["get", "name3"]]

	const diff1 = differsFromViewerScript("script", viewerScripts)
	const diff2 = differsFromViewerScript("script2", viewerScripts)
	const diff3 = differsFromViewerScript("script3", viewerScripts)

	const font1 = { "text-font": fontForScriptProp("script", regularFont) }
	const font2 = { "text-font": fontForScriptProp("script2", regularFont) }
	const font3 = { "text-font": fontForScriptProp("script3", regularFont) }

	const hasName1: ExpressionSpecification = ["any", ["has", "name"], ["has", "pgf:name"]]
	const hasName2: ExpressionSpecification = ["any", ["has", "name2"], ["has", "pgf:name2"]]
	const hasName3: ExpressionSpecification = ["any", ["has", "name3"], ["has", "pgf:name3"]]

	const oneNameExpr: ExpressionSpecification = [
		"case",
		diff1,
		[
			"case",
			["any", ["is-supported-script", ["get", "name"]], ["has", "pgf:name"]],
			[
				"format",
				localizedName,
				{},
				"\n",
				{},
				["case", ["all", ["!", ["has", `name:${language}`]], ["has", "name:en"], ["!", diff1]], "", name1],
				font1,
			],
			["get", "name:en"],
		],
		["format", ["coalesce", ["get", `name:${language}`], ["get", "pgf:name"], ["get", "name"]], {}],
	]

	const twoNameExpr: ExpressionSpecification = [
		"case",
		["all", diff1, diff2],
		["format", ["get", `name:${language}`], {}, "\n", {}, name1, font1, "\n", {}, name2, font2],
		[
			"case",
			diff2,
			[
				"format",
				["coalesce", ["get", `name:${language}`], ["get", "pgf:name"], ["get", "name"]],
				{},
				"\n",
				{},
				name2,
				font2,
			],
			[
				"format",
				["coalesce", ["get", `name:${language}`], ["get", "pgf:name2"], ["get", "name2"]],
				{},
				"\n",
				{},
				name1,
				font1,
			],
		],
	]

	const threeNameExpr: ExpressionSpecification = [
		"case",
		["all", diff1, diff2, diff3],
		["format", ["get", `name:${language}`], {}, "\n", {}, name1, font1, "\n", {}, name2, font2, "\n", {}, name3, font3],
		[
			"case",
			["!", diff1],
			[
				"format",
				["coalesce", ["get", `name:${language}`], ["get", "pgf:name"], ["get", "name"]],
				{},
				"\n",
				{},
				name2,
				font2,
				"\n",
				{},
				name3,
				font3,
			],
			["!", diff2],
			[
				"format",
				["coalesce", ["get", `name:${language}`], ["get", "pgf:name2"], ["get", "name2"]],
				{},
				"\n",
				{},
				name1,
				font1,
				"\n",
				{},
				name3,
				font3,
			],
			[
				"format",
				["coalesce", ["get", `name:${language}`], ["get", "pgf:name3"], ["get", "name3"]],
				{},
				"\n",
				{},
				name1,
				font1,
				"\n",
				{},
				name2,
				font2,
			],
		],
	]

	return [
		"case",
		["all", hasName1, ["!", hasName2], ["!", hasName3]],
		oneNameExpr,
		["all", hasName1, hasName2, ["!", hasName3]],
		twoNameExpr,
		threeNameExpr,
	]
}
