// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { MAILWOMAN_UI_LOCALES } from "@mailwoman/sdk"
import { describe, expect, test } from "vitest"

import { formatMessage, messagesForLocale, resolveMailwomanLocale } from "#i18n"

function placeholders(template: string): string[] {
	return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]!).toSorted()
}

describe("@mailwoman/react i18n catalogs", () => {
	test("every bundled locale matches English keys and placeholders exactly", () => {
		const en = messagesForLocale("en")
		const enKeys = Object.keys(en).toSorted()

		for (const locale of MAILWOMAN_UI_LOCALES) {
			const catalog = messagesForLocale(locale)

			expect(Object.keys(catalog).toSorted()).toEqual(enKeys)

			for (const key of enKeys) {
				const value = catalog[key as keyof typeof en]

				expect(typeof value).toBe("string")
				expect(value.trim().length).toBeGreaterThan(0)
				expect(placeholders(value)).toEqual(placeholders(en[key as keyof typeof en]))
			}
		}
	})

	test("resolveMailwomanLocale matches exact tags, regional/script tags, and falls back to en", () => {
		expect(MAILWOMAN_UI_LOCALES).toHaveLength(11)
		expect(resolveMailwomanLocale("de-DE")).toBe("de")
		expect(resolveMailwomanLocale(["fr-CA", "en-US"])).toBe("fr")
		expect(resolveMailwomanLocale(["ja-JP"])).toBe("ja")
		expect(resolveMailwomanLocale("zh-TW")).toBe("zh-Hant")
		expect(resolveMailwomanLocale("zh-HK")).toBe("zh-Hant")
		expect(resolveMailwomanLocale("zh-CN")).toBe("zh-Hans")
		expect(resolveMailwomanLocale("pt")).toBe("pt-BR")
		expect(resolveMailwomanLocale("ar-SA")).toBe("ar")
		expect(resolveMailwomanLocale("ko-KR")).toBe("ko")
		expect(resolveMailwomanLocale("it-CH")).toBe("it")
		expect(resolveMailwomanLocale(["xx-YY"])).toBe("en")
		expect(resolveMailwomanLocale(null)).toBe("en")
	})

	test("formatMessage interpolates named placeholders", () => {
		expect(formatMessage(messagesForLocale("de")["search.statusCount"], { count: 12 })).toBe("12 Ergebnisse")

		expect(formatMessage(messagesForLocale("ja")["search.corrected"], { query: "東京" })).toBe(
			"「東京」の検索結果を表示しています"
		)
	})
})
