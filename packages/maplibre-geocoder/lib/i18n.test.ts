// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

import { MAILWOMAN_UI_LOCALES } from "@mailwoman/sdk"
import { describe, expect, test } from "vitest"

import { resolveGeocoderMessages } from "#i18n"

function placeholders(template: string): string[] {
	return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]!).toSorted()
}

describe("@mailwoman/maplibre-geocoder i18n", () => {
	test("every bundled locale matches English keys and placeholders", () => {
		const en = resolveGeocoderMessages("en")
		const enKeys = Object.keys(en).toSorted()

		for (const locale of MAILWOMAN_UI_LOCALES) {
			const catalog = resolveGeocoderMessages(locale)

			expect(Object.keys(catalog).toSorted()).toEqual(enKeys)

			for (const key of enKeys) {
				const value = catalog[key as keyof typeof en]

				expect(value.trim().length).toBeGreaterThan(0)
				expect(placeholders(value)).toEqual(placeholders(en[key as keyof typeof en]))
			}
		}
	})

	test("resolves regional tags, script variants, and applies overrides", () => {
		expect(MAILWOMAN_UI_LOCALES).toHaveLength(11)

		const messages = resolveGeocoderMessages("de-AT", { placeholder: "Custom placeholder" })

		expect(messages.placeholder).toBe("Custom placeholder")
		expect(messages.clearLabel).toBe(resolveGeocoderMessages("de").clearLabel)
		expect(messages.clearLabel).not.toBe(resolveGeocoderMessages("en").clearLabel)

		expect(resolveGeocoderMessages("zh-TW")).toEqual(resolveGeocoderMessages("zh-Hant"))
		expect(resolveGeocoderMessages("zh-CN")).toEqual(resolveGeocoderMessages("zh-Hans"))
		expect(resolveGeocoderMessages("pt")).toEqual(resolveGeocoderMessages("pt-BR"))
		expect(resolveGeocoderMessages("ar-SA")).toEqual(resolveGeocoderMessages("ar"))
		expect(resolveGeocoderMessages("ko-KR")).toEqual(resolveGeocoderMessages("ko"))
		expect(resolveGeocoderMessages("it-CH")).toEqual(resolveGeocoderMessages("it"))
	})
})
