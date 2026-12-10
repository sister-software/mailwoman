// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The S42 template inventory's internal consistency.
 *
 *   The 72 codes were confirmed against UPU's own 72-option template selector on 2026-09-30, and the 2010 group
 *   of seventeen is quoted from UPU's own announcement. Both documents are retained under
 *   `internal/strategy/rights-receipts/upu-s42-2026-09-30/`. These assertions hold the counts, the code
 *   resolution and the cohort containment. That's what a reader can check without re-fetching.
 */

import { describe, expect, it } from "vitest"

import { S42_ADDRESS_LAYOUTS, S42_READ_LAYOUTS } from "#address/layouts/s42"
import {
	S42Cohort,
	s42CohortForJurisdiction,
	S42TemplateStatus,
	s42TemplateStatusOf,
	S42_COHORT_2006,
	S42_COHORT_2010_ADDITIONS,
	S42_TEMPLATE_JURISDICTIONS,
	unreadS42LayoutsMissingFromCodex,
} from "#address/s42-templates"
import { ISO2_TO_NAME } from "#country"

describe("the S42 template inventory", () => {
	it("holds 72 distinct jurisdictions", () => {
		expect(S42_TEMPLATE_JURISDICTIONS).toHaveLength(72)
		expect(new Set(S42_TEMPLATE_JURISDICTIONS).size).toBe(72)
	})

	it("holds the 2006 group of eleven and the 2010 group of seventeen", () => {
		expect(S42_COHORT_2006).toHaveLength(11)
		expect(S42_COHORT_2006.length + S42_COHORT_2010_ADDITIONS.length).toBe(17)
		expect(new Set([...S42_COHORT_2006, ...S42_COHORT_2010_ADDITIONS]).size).toBe(17)
	})

	it("keeps every cohort member in the current inventory", () => {
		const current = new Set(S42_TEMPLATE_JURISDICTIONS)

		for (const code of [...S42_COHORT_2006, ...S42_COHORT_2010_ADDITIONS]) {
			expect(current.has(code), code).toBe(true)
		}
	})

	it("gives every code a country this repository can name", () => {
		// A typo in a supplied list reads as a template for a country that doesn't exist.
		for (const code of S42_TEMPLATE_JURISDICTIONS) {
			expect(ISO2_TO_NAME.get(code), code).toBeDefined()
		}
	})

	it("sorts each code into one cohort, earliest first", () => {
		expect(s42CohortForJurisdiction("GB")).toBe(S42Cohort.Original2006)
		expect(s42CohortForJurisdiction("US")).toBe(S42Cohort.Original2006)
		expect(s42CohortForJurisdiction("DE")).toBe(S42Cohort.Added2010)
		expect(s42CohortForJurisdiction("ZA")).toBe(S42Cohort.Added2010)
		expect(s42CohortForJurisdiction("CN")).toBe(S42Cohort.Current)
	})

	it("answers `null` for a jurisdiction the inventory omits, which states that no crosswalk exists", () => {
		// Japan runs a national addressing system and has no S42 template in this inventory,
		// so the two facts have to stay separable.
		expect(s42CohortForJurisdiction("JP")).toBeNull()
		expect(s42CohortForJurisdiction("SE")).toBeNull()
		expect(s42CohortForJurisdiction("")).toBeNull()
		expect(s42CohortForJurisdiction(null)).toBeNull()
	})

	it("reads a code in any case, with surrounding space", () => {
		expect(s42CohortForJurisdiction(" gb ")).toBe(S42Cohort.Original2006)
	})
})

describe("S42 template read tracking", () => {
	const readCodes = new Set([...Object.keys(S42_ADDRESS_LAYOUTS), ...Object.keys(S42_READ_LAYOUTS)])

	it("reports read, unread, and none accurately across the inventory", () => {
		for (const code of S42_TEMPLATE_JURISDICTIONS) {
			const expected = readCodes.has(code) ? S42TemplateStatus.Read : S42TemplateStatus.Unread

			expect(s42TemplateStatusOf(code), code).toBe(expected)
		}

		expect(s42TemplateStatusOf("JP")).toBe(S42TemplateStatus.None)
		expect(s42TemplateStatusOf("HK")).toBe(S42TemplateStatus.None)
		expect(s42TemplateStatusOf("AG")).toBe(S42TemplateStatus.None)
		expect(s42TemplateStatusOf("")).toBe(S42TemplateStatus.None)
		expect(s42TemplateStatusOf(null)).toBe(S42TemplateStatus.None)
		expect(s42TemplateStatusOf(undefined)).toBe(S42TemplateStatus.None)
	})

	it("normalizes case and surrounding whitespace in s42TemplateStatusOf", () => {
		expect(s42TemplateStatusOf(" gb ")).toBe(S42TemplateStatus.Read)
		expect(s42TemplateStatusOf(" bw ")).toBe(S42TemplateStatus.Read)
		expect(s42TemplateStatusOf(" us ")).toBe(S42TemplateStatus.Unread)
		expect(s42TemplateStatusOf(" jp ")).toBe(S42TemplateStatus.None)
	})

	it("computes unread S42 layouts dynamically from S42_TEMPLATE_JURISDICTIONS minus read tables", () => {
		const unread = unreadS42LayoutsMissingFromCodex()
		const expected = S42_TEMPLATE_JURISDICTIONS.filter((code) => !readCodes.has(code))

		expect(unread).toEqual(expected)
		expect(unread).toEqual([...unread].toSorted())

		for (const code of readCodes) {
			expect(unread).not.toContain(code)
		}

		for (const code of unread) {
			expect(s42TemplateStatusOf(code), code).toBe(S42TemplateStatus.Unread)
		}
	})
})
