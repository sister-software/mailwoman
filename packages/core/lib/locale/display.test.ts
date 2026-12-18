// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	findSupportedLocale,
	formatLocaleDisplayNames,
	formatRelativeLocaleDisplayName,
	getBestMatchLocale,
	HanScriptTag,
	isCJKLanguageTag,
	isHanLanguageTag,
	normalizeDisplayName,
	resolveChineseScript,
	safeParseLocale,
} from "#locale/display"

const SUPPORTED = ["en", "de", "es", "fr", "it", "pt-BR", "ar", "zh-Hans", "zh-Hant", "ja", "ko"] as const

describe("Han script resolution and locale matching", () => {
	it("resolves regional Chinese tags to Simplified or Traditional Han scripts", () => {
		expect(resolveChineseScript(new Intl.Locale("zh-TW"))).toBe(HanScriptTag.Traditional)
		expect(resolveChineseScript(new Intl.Locale("zh-HK"))).toBe(HanScriptTag.Traditional)
		expect(resolveChineseScript(new Intl.Locale("zh-MO"))).toBe(HanScriptTag.Traditional)
		expect(resolveChineseScript(new Intl.Locale("zh-CN"))).toBe(HanScriptTag.Simplified)
		expect(resolveChineseScript(new Intl.Locale("zh-SG"))).toBe(HanScriptTag.Simplified)
		expect(resolveChineseScript(new Intl.Locale("zh-Hant-CN"))).toBe(HanScriptTag.Traditional)
		expect(resolveChineseScript(new Intl.Locale("zh-Hans-TW"))).toBe(HanScriptTag.Simplified)
	})

	it("matches browser tags across Han scripts, regional variants, and fallbacks", () => {
		expect(getBestMatchLocale("zh-TW", SUPPORTED)).toBe("zh-Hant")
		expect(getBestMatchLocale("zh-HK", SUPPORTED)).toBe("zh-Hant")
		expect(getBestMatchLocale("zh-CN", SUPPORTED)).toBe("zh-Hans")
		expect(getBestMatchLocale("zh", SUPPORTED)).toBe("zh-Hans")
		expect(getBestMatchLocale("pt", SUPPORTED)).toBe("pt-BR")
		expect(getBestMatchLocale("pt-PT", SUPPORTED)).toBe("pt-BR")
		expect(getBestMatchLocale("pt-BR", SUPPORTED)).toBe("pt-BR")
		expect(getBestMatchLocale("ar-SA", SUPPORTED)).toBe("ar")
		expect(getBestMatchLocale("ja-JP", SUPPORTED)).toBe("ja")
		expect(getBestMatchLocale("ko-KR", SUPPORTED)).toBe("ko")
		expect(getBestMatchLocale("en-GB", SUPPORTED)).toBe("en")
		expect(getBestMatchLocale("sv-SE", SUPPORTED)).toBeNull()
	})

	it("picks the first supported match from an ordered candidate list", () => {
		expect(findSupportedLocale(["sv-SE", "zh-HK", "en-US"], SUPPORTED)).toBe("zh-Hant")
		expect(findSupportedLocale(["nb-NO", "it-CH"], SUPPORTED)).toBe("it")
		expect(findSupportedLocale(["fi-FI"], SUPPORTED)).toBeNull()
	})

	it("returns null safely on invalid locale strings", () => {
		expect(safeParseLocale("not_a_valid_locale!!!")).toBeNull()
	})

	it("classifies CJK and Han tags cleanly", () => {
		expect(isHanLanguageTag("zh-Hans")).toBe(true)
		expect(isHanLanguageTag("zh-Hant")).toBe(true)
		expect(isHanLanguageTag("ja")).toBe(false)
		expect(isCJKLanguageTag("ja")).toBe(true)
		expect(isCJKLanguageTag("ko")).toBe(true)
		expect(isCJKLanguageTag("zh-Hans")).toBe(true)
		expect(isCJKLanguageTag("ar")).toBe(false)
	})
})

describe("formatLocaleDisplayNames and five-tier sorting", () => {
	it("pins English first and groups CJK (Han before ja/ko) at the end for English readers", () => {
		const entries = formatLocaleDisplayNames("en", SUPPORTED)
		const codes = entries.map(([code]) => code)

		expect(codes[0]).toBe("en")
		expect(codes.slice(1, 7)).toEqual(["ar", "fr", "de", "it", "pt-BR", "es"])
		expect(codes.slice(7)).toEqual(["zh-Hans", "zh-Hant", "ja", "ko"])

		const labels = entries.map(([, localized, relative]) => formatRelativeLocaleDisplayName(localized, relative))

		expect(labels[0]).toBe("English")
		expect(labels).toContain("日本語 (Japanese)")
		expect(labels).toContain("한국어 (Korean)")
		expect(labels).toContain("العربية (Arabic)")
	})

	it("pins Japanese first and groups remaining CJK before non-CJK for Japanese readers", () => {
		const entries = formatLocaleDisplayNames("ja", SUPPORTED)
		const codes = entries.map(([code]) => code)

		expect(codes[0]).toBe("ja")
		expect(codes.slice(1, 4)).toEqual(["zh-Hans", "zh-Hant", "ko"])

		const englishEntry = entries.find(([code]) => code === "en")!
		expect(formatRelativeLocaleDisplayName(englishEntry[1], englishEntry[2])).toBe("English (英語)")
	})

	it("keeps Simplified and Traditional Chinese distinct in both autonym and localized name", () => {
		const hantEntries = formatLocaleDisplayNames("zh-Hant", SUPPORTED)
		expect(hantEntries[0]?.[0]).toBe("zh-Hant")
		expect(hantEntries[1]?.[0]).toBe("zh-Hans")

		const hansOnHant = formatRelativeLocaleDisplayName(hantEntries[1]![1], hantEntries[1]![2])
		expect(hansOnHant).toContain("简体中文")
		expect(hansOnHant).toContain("簡體中文")
	})

	it("pins Arabic first and formats labels in Arabic script for Arabic readers", () => {
		const arEntries = formatLocaleDisplayNames("ar", SUPPORTED)
		expect(arEntries[0]?.[0]).toBe("ar")
		expect(formatRelativeLocaleDisplayName(arEntries[0]![1], arEntries[0]![2])).toBe("العربية")
		// In Arabic collation, "الصينية التقليدية" (zh-Hant) precedes "الصينية المبسطة" (zh-Hans), both before ko/ja.
		expect(arEntries.slice(-4).map(([code]) => code)).toEqual(["zh-Hant", "zh-Hans", "ko", "ja"])
	})

	it("deduplicates diacritic and casing differences cleanly", () => {
		expect(normalizeDisplayName("Français")).toBe("francais")
		expect(formatRelativeLocaleDisplayName("English", "english")).toBe("English")
	})
})
