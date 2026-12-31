// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { COUNTRY_SCRIPTS, COUNTRY_WRITTEN_SCRIPTS } from "#country/writing-systems"

describe("COUNTRY_WRITTEN_SCRIPTS", () => {
	it("retains every script from COUNTRY_SCRIPTS for every territory", () => {
		for (const [country, scripts] of Object.entries(COUNTRY_SCRIPTS)) {
			const written = COUNTRY_WRITTEN_SCRIPTS[country]

			expect(written).toBeDefined()

			for (const script of scripts) {
				expect(written).toContain(script)
			}
		}
	})

	it("covers India's constitutional regional scripts beyond Deva and Latn", () => {
		expect(COUNTRY_SCRIPTS["IN"]).toEqual(["Deva", "Latn"])

		for (const script of ["Arab", "Beng", "Deva", "Gujr", "Guru", "Knda", "Latn", "Mlym", "Orya", "Taml", "Telu"]) {
			expect(COUNTRY_WRITTEN_SCRIPTS["IN"]).toContain(script)
		}
	})

	it("covers China's regional official scripts alongside Hani", () => {
		expect(COUNTRY_SCRIPTS["CN"]).toEqual(["Hani"])

		for (const script of ["Arab", "Hang", "Hani", "Latn", "Mong", "Tibt"]) {
			expect(COUNTRY_WRITTEN_SCRIPTS["CN"]).toContain(script)
		}
	})

	it("includes Hebr for PS while leaving COUNTRY_SCRIPTS['PS'] at Arab only", () => {
		expect(COUNTRY_SCRIPTS["PS"]).toEqual(["Arab"])
		expect(COUNTRY_WRITTEN_SCRIPTS["PS"]).toEqual(["Arab", "Hebr"])
	})
})
