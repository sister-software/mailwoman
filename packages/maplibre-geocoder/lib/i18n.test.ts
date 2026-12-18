// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { MAPLIBRE_GEOCODER_LOCALES, resolveGeocoderMessages } from "#i18n"

function placeholders(template: string): string[] {
	return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]!).toSorted()
}

describe("@mailwoman/maplibre-geocoder i18n", () => {
	test("every bundled locale matches English keys and placeholders", () => {
		const en = resolveGeocoderMessages("en")
		const enKeys = Object.keys(en).toSorted()

		for (const locale of MAPLIBRE_GEOCODER_LOCALES) {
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
		expect(MAPLIBRE_GEOCODER_LOCALES).toHaveLength(11)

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
