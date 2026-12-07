// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { layoutCitationForCountry } from "@mailwoman/codex/address/layouts"
import { SUPPORT_PROMISES } from "@mailwoman/codex/support"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { COUNTRY_POSTCODE_FORMAT_SOURCES } from "@mailwoman/postcode/country-formats/data"
import { describe, expect, test } from "vitest"

import { buildCountryGuides } from "./build-data.ts"
import { INSTITUTION_SAMPLES, sampleForCountryGuide } from "./postal-guide-samples.ts"

const DOCS_ROOT = resolvePackagePath("@mailwoman/docs").toString()

describe("buildCountryGuides", () => {
	test("builds cited country guides for all codex and support-promise jurisdictions", async () => {
		const output = await buildCountryGuides(DOCS_ROOT)

		expect(output.countries.map((guide) => guide.code)).toEqual(
			expect.arrayContaining(SUPPORT_PROMISES.map((row) => row.country))
		)

		expect(output.summaries).toHaveLength(output.countries.length)
		expect(output.postcodePatterns).toHaveLength(Object.keys(COUNTRY_POSTCODE_FORMAT_SOURCES).length)

		for (const country of output.countries) {
			expect(country.citation.url, `${country.code} missing citation URL`).toBeTruthy()
			expect(country.localLayout.lines.length, `${country.code} missing local layout`).toBeGreaterThan(0)
		}
	})

	test("loads flagship editorial sections and distinct script metadata", async () => {
		const output = await buildCountryGuides(DOCS_ROOT)
		const byCode = new Map(output.countries.map((country) => [country.code, country]))

		for (const code of [
			"AT",
			"AU",
			"BE",
			"BR",
			"CA",
			"CH",
			"DE",
			"ES",
			"FR",
			"GB",
			"IN",
			"IT",
			"JP",
			"NL",
			"NZ",
			"PL",
			"PT",
			"SE",
			"US",
		]) {
			const country = byCode.get(code)

			expect(country, `Missing editorial guide ${code}`).toBeDefined()
			expect(output.summaries.find((row) => row.code === code)?.hasEditorial, code).toBe(true)
			expect(country?.editorialSections.some((section) => section.paragraphs.length)).toBe(true)
		}

		const japan = byCode.get("JP")

		const prose = (code: string) =>
			byCode
				.get(code)
				?.editorialSections.flatMap((section) => section.paragraphs)
				.join("\n")

		expect(prose("JP")).toContain("丁目")
		expect(prose("JP")).toContain("Kyoto")
		expect(prose("JP")).toContain("１−３−２")
		expect(prose("JP")).toContain("1-3-2 Kasumigaseki")
		expect(prose("AU")).toContain("unit")
		expect(prose("DE")).toContain("Postnummer")
		expect(prose("GB")).toContain("post town")
		expect(japan?.hasDistinctLatin).toBe(true)
		expect(japan?.latinLayout?.lines.length).toBeGreaterThan(0)
		expect(japan?.largestFirst).toBe(true)
		expect(japan?.postcode?.prefix).toBe("〒")

		const uae = byCode.get("AE")

		expect(uae?.postcode).toBeNull()
	})

	test("seeds each formatter from one local source, never a generic fallback address", async () => {
		const { countries } = await buildCountryGuides(DOCS_ROOT)

		for (const country of countries) {
			const fields = Object.values(country.sampleComponents)
			expect(fields.length, country.code).toBeGreaterThan(0)

			if (country.postcode) {
				expect(country.sampleComponents.postcode, country.code).toBeTruthy()
			}

			const institution = INSTITUTION_SAMPLES[country.code]

			if (institution) {
				expect(country.sampleSource.url).toEqual(institution.url)

				continue
			}

			expect(country.sampleSource.url).toEqual(country.citation.url)

			expect(
				layoutCitationForCountry(country.code, "local")?.examples.some((lines) => {
					const text = lines.join("\n").replaceAll("–", "-")

					return fields.every((value) => text.includes(value))
				}),
				country.code
			).toBe(true)
		}
	})

	test("refuses a guide without a cited sample", () => {
		expect(() =>
			sampleForCountryGuide("ZZ", {
				sourceLabel: "Postal authority",
				url: "https://example.org",
				documentDate: "2026-12",
			})
		).toThrow("Missing cited address sample for ZZ")
	})
})
