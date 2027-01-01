// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { MAILWOMAN_UI_LOCALES, type MailwomanUILocale } from "#index"

describe("MAILWOMAN_UI_LOCALES", () => {
	it("lists all 11 canonical Mailwoman UI locales without duplicates", () => {
		expect(MAILWOMAN_UI_LOCALES).toHaveLength(11)
		expect(new Set(MAILWOMAN_UI_LOCALES).size).toBe(MAILWOMAN_UI_LOCALES.length)

		const defaultLocale: MailwomanUILocale = "en"
		expect(MAILWOMAN_UI_LOCALES).toContain(defaultLocale)
	})
})
