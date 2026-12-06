// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { describe, expect, test } from "vitest"

import { buildCountryGuides } from "./build-data.ts"

const DOCS_ROOT = resolvePackagePath("@mailwoman/docs").toString()

describe("buildCountryGuides", () => {
	test("builds cited country guides for all codex and support-promise jurisdictions", async () => {
		const output = await buildCountryGuides(DOCS_ROOT)

		expect(output.countries.length).toBeGreaterThanOrEqual(40)
		expect(output.summaries).toHaveLength(output.countries.length)
		expect(output.postcodePatterns.length).toBeGreaterThan(100)

		for (const country of output.countries) {
			expect(country.citation.url, `${country.code} missing citation URL`).toBeTruthy()
			expect(country.localSkeleton.length, `${country.code} missing local skeleton`).toBeGreaterThan(0)
			expect(country.relatedCountries.length, `${country.code} missing related countries`).toBeGreaterThan(0)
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
			expect(country?.hasEditorial, `${code} expected editorial sections`).toBe(true)
			expect(country?.editorialSections.length).toBeGreaterThanOrEqual(3)
		}

		const japan = byCode.get("JP")

		expect(japan?.hasDistinctLatin).toBe(true)
		expect(japan?.latinSkeleton?.length).toBeGreaterThan(0)
		expect(japan?.largestFirst).toBe(true)
		expect(japan?.postcode?.prefix).toBe("〒")

		const uae = byCode.get("AE")

		expect(uae?.postcode).toBeNull()
	})
})
