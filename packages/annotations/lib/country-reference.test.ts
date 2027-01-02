// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import { countryReferenceAnnotator } from "#country-reference"

test("countryReferenceAnnotator: fills iso3166 + flag + calling code + currency", async () => {
	expect(countryReferenceAnnotator({ lat: 0, lon: 0, countryCode: "us" })).toEqual({
		iso3166: { alpha2: "US", alpha3: null, numeric: null },
		flag: "🇺🇸",
		callingCode: 1,
		currency: { isoCode: "USD", name: "United States dollar", symbol: "$" },
	})

	const gb = await countryReferenceAnnotator({ lat: 0, lon: 0, countryCode: "GB" })

	expect(gb.callingCode).toBe(44)
	expect(gb.currency?.isoCode).toBe("GBP")
})

test("countryReferenceAnnotator: abstains without a valid country code", () => {
	expect(countryReferenceAnnotator({ lat: 0, lon: 0 })).toEqual({})
	expect(countryReferenceAnnotator({ lat: 0, lon: 0, countryCode: "USA" })).toEqual({})
})
