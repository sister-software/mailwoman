// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	CoordinateProvenance,
	lookupRegisterProvenance,
	REGISTER_COORDINATE_PROVENANCE,
	SourceRegister,
} from "#registers"

describe("REGISTER_COORDINATE_PROVENANCE", () => {
	test("declares coordinate provenance for every SourceRegister entry", () => {
		const validProvenances = new Set<string>(Object.values(CoordinateProvenance))
		const registerValues = Object.values(SourceRegister)

		expect(Object.keys(REGISTER_COORDINATE_PROVENANCE)).toHaveLength(registerValues.length)

		for (const register of registerValues) {
			const provenance = REGISTER_COORDINATE_PROVENANCE[register]

			expect(validProvenances.has(provenance)).toBe(true)
			expect(lookupRegisterProvenance(register)).toBe(provenance)
		}
	})

	test("marks South Korea Juso text register as admin-span-only-legal", () => {
		expect(REGISTER_COORDINATE_PROVENANCE[SourceRegister.KoreaJuso]).toBe(CoordinateProvenance.AdminSpanOnlyLegal)
		expect(lookupRegisterProvenance("kr-juso")).toBe(CoordinateProvenance.AdminSpanOnlyLegal)
	})

	test("returns null for unknown or absent register strings", () => {
		expect(lookupRegisterProvenance(null)).toBeNull()
		expect(lookupRegisterProvenance("")).toBeNull()
		expect(lookupRegisterProvenance("unknown-register")).toBeNull()
	})
})
