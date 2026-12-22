// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CountryISO2 } from "@mailwoman/codex/country"
import { US_TERRITORY_ABBREVIATIONS } from "@mailwoman/codex/us"
import { describe, expect, it } from "vitest"

import { US_STATE_CODES_READ_AS_COUNTRIES } from "#tools/us/state-country-codes"

const COUNTRY_CODES = new Set<string>(Object.values(CountryISO2))

describe("US_STATE_CODES_READ_AS_COUNTRIES (#2769)", () => {
	it("leaves out the territories, each of which is the same place under both readings", () => {
		for (const territory of US_TERRITORY_ABBREVIATIONS) {
			expect(COUNTRY_CODES.has(territory), territory).toBe(true)
			expect(US_STATE_CODES_READ_AS_COUNTRIES).not.toContain(territory)
		}
	})

	it("covers the six states the recipe used to type by hand", () => {
		for (const code of ["CA", "GA", "IN", "MA", "PA", "AL"]) {
			expect(US_STATE_CODES_READ_AS_COUNTRIES, code).toContain(code)
		}
	})
})
