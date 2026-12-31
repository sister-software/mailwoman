// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { isActiveWOFRecord, normalizeCountryISO2, wofOwnCountryCode } from "#whosonfirst/metadata"

describe("whosonfirst metadata helpers", () => {
	it("distinguishes active records from non-current, superseded, deprecated, and ceased records", () => {
		expect(
			isActiveWOFRecord({ "wof:id": 1, "mz:is_current": 1, "edtf:deprecated": "", "edtf:cessation": "uuuu" })
		).toBe(true)

		expect(isActiveWOFRecord({ "wof:id": 2, "mz:is_current": 0 })).toBe(false)
		expect(isActiveWOFRecord({ "wof:id": 3, "wof:superseded_by": [1] })).toBe(false)
		expect(isActiveWOFRecord({ "wof:id": 4, "edtf:deprecated": "2020-01-01" })).toBe(false)
		expect(isActiveWOFRecord({ "wof:id": 5, "edtf:cessation": "1991-12-26" })).toBe(false)
		expect(isActiveWOFRecord(undefined)).toBe(false)
	})

	it("resolves own country codes for countries and dependencies while filtering sentinels", () => {
		expect(normalizeCountryISO2(" us ")).toBe("US")
		expect(normalizeCountryISO2("XX")).toBeNull()
		expect(normalizeCountryISO2("UN")).toBeNull()

		// Puerto Rico stores US as parent wof:country and PR as its own iso:country.
		expect(
			wofOwnCountryCode(
				{ "wof:id": 85_633_729, "wof:placetype": "dependency", "wof:country": "US", "iso:country": "PR" },
				{ validISO2Only: true }
			)
		).toBe("PR")

		// A dependency without iso:country must not fall back to its parent sovereign.
		expect(
			wofOwnCountryCode({ "wof:id": 10, "wof:placetype": "dependency", "wof:country": "US" }, { validISO2Only: true })
		).toBeNull()

		// A country falls back to wof:country when iso:country is absent.
		expect(wofOwnCountryCode({ "wof:id": 11, "wof:placetype": "country", "wof:country": "cd" })).toBe("CD")
	})
})
