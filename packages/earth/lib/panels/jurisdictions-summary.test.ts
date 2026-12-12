// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	formatPostcodeGrain,
	jurisdictionSummaryByISO2,
	jurisdictionSummaryByNameOrCode,
} from "#panels/jurisdictions-summary"

describe("jurisdictions-summary lookup", () => {
	test("resolves countries by ISO-2 code and common WOF country name aliases", () => {
		const us = jurisdictionSummaryByNameOrCode("United States")
		const de = jurisdictionSummaryByISO2("de")
		const kr = jurisdictionSummaryByNameOrCode("South Korea")
		const bo = jurisdictionSummaryByNameOrCode("Bolivia")

		expect(us?.iso2).toBe("US")
		expect(us?.summary.parser_familiarity).toBe("familiar")
		expect(us?.summary.rooftop_layer).toBe(true)

		expect(de?.iso2).toBe("DE")
		expect(de?.summary.parser_familiarity).toBe("familiar")
		expect(de?.summary.data_blocker).toBe("odbl_only")

		expect(kr?.iso2).toBe("KR")
		expect(kr?.summary.data_blocker).toBe("data_residency")

		expect(bo?.iso2).toBe("BO")
		expect(bo?.summary.parser_familiarity).toBe("unfamiliar")
	})

	test("formats postcode grain labels", () => {
		expect(formatPostcodeGrain("unit")).toContain("50")
		expect(formatPostcodeGrain("sub-district")).toContain("200")
		expect(formatPostcodeGrain("area")).toContain("2–10")
		expect(formatPostcodeGrain("none")).toBe("none")
	})
})
