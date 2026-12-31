// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	ADDRESS_ADAPTER_LOCALITY_FORMS,
	DerivedLocalityRule,
	derivePostalCityFromPostcode,
} from "#address-records/locality-forms"

describe("ADDRESS_ADAPTER_LOCALITY_FORMS", () => {
	it("records field mappings and derived locality rules for every address adapter", () => {
		expect(Object.keys(ADDRESS_ADAPTER_LOCALITY_FORMS).toSorted()).toEqual([
			"ban",
			"nad",
			"openaddresses",
			"osm-staging",
			"overture",
		])

		expect(ADDRESS_ADAPTER_LOCALITY_FORMS.nad.derived).toEqual([
			DerivedLocalityRule.BareMunicipality,
			DerivedLocalityRule.PostcodeGazetteerPostalCity,
		])

		expect(ADDRESS_ADAPTER_LOCALITY_FORMS.ban.derived).toEqual([DerivedLocalityRule.ArrondissementCity])
		expect(ADDRESS_ADAPTER_LOCALITY_FORMS["osm-staging"].streetStandInField).toBe("addr:place")
	})

	it("derives a postal city only when both postcode and lookup return a non-empty value", () => {
		const lookup = (_country: string, postcode: string) => (postcode === "53213" ? "Milwaukee" : null)

		expect(derivePostalCityFromPostcode("US", "53213", lookup)).toBe("Milwaukee")
		expect(derivePostalCityFromPostcode("US", " 53213 ", lookup)).toBe("Milwaukee")
		expect(derivePostalCityFromPostcode("US", "99999", lookup)).toBeNull()
		expect(derivePostalCityFromPostcode("US", null, lookup)).toBeNull()
		expect(derivePostalCityFromPostcode("US", "53213", undefined)).toBeNull()
	})
})
