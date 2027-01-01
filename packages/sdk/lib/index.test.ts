// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { parseLanguageTag } from "@mailwoman/registry/bcp47/tag"
import { describe, expect, it } from "vitest"

import { MAILWOMAN_UI_LOCALES, type MailwomanUILocale } from "#index"

describe("MAILWOMAN_UI_LOCALES", () => {
	it("contains the 11 canonical UI locales in order", () => {
		const locales: readonly MailwomanUILocale[] = MAILWOMAN_UI_LOCALES

		expect(locales).toEqual(["en", "de", "es", "fr", "it", "pt-BR", "ar", "zh-Hans", "zh-Hant", "ja", "ko"])
	})

	it("validates every UI locale tag against @mailwoman/registry BCP 47 parser", () => {
		for (const tag of MAILWOMAN_UI_LOCALES) {
			const parsed = parseLanguageTag(tag)

			expect(parsed.ok, `expected "${tag}" to be a canonical BCP 47 language tag`).toBe(true)

			if (parsed.ok) {
				expect(parsed.value.tag).toBe(tag)
			}
		}
	})
})
