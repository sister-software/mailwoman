// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A French number with a repetition index reaches every spelling BAN stores (`3 bis` across most of France,
 *   `3 b` in Paris) before the bare number, and the same spellings stay out of a locale without the index.
 */

import { describe, expect, it } from "vitest"

import { houseNumberForms } from "#address/number-forms"
import { parseStreetLocale } from "#labels/street/normalize"

const forms = (number: string, locale: string) => [...houseNumberForms(number, parseStreetLocale(locale))]

describe("houseNumberForms", () => {
	it("tries each spelling of a repetition index under fr, tagging respelled forms before the base number", () => {
		const spellings = ["3 bis", "3bis", "3 b", "3b", "3"]

		for (const written of ["3bis", "3 bis", "3 b", "3b"]) {
			expect(forms(written, "fr")).toEqual([
				{ number: written, match: "written" },
				...spellings
					.filter((form) => form !== written)
					.map((form) => ({ number: form, match: form === "3" ? "base" : "respelled" })),
			])
		}

		expect(forms("12 ter", "fr")).toEqual([
			{ number: "12 ter", match: "written" },
			{ number: "12ter", match: "respelled" },
			{ number: "12 t", match: "respelled" },
			{ number: "12t", match: "respelled" },
			{ number: "12", match: "base" },
		])
	})

	it("keeps a locale without repetition indexes to its letter forms", () => {
		expect(forms("12 b", "us")).toEqual([
			{ number: "12 b", match: "written" },
			{ number: "12b", match: "respelled" },
			{ number: "12", match: "base" },
		])

		expect(forms("3bis", "us")).toEqual([{ number: "3bis", match: "written" }])
	})

	it("leaves a French letter that names no index to the letter forms", () => {
		expect(forms("3 a", "fr")).toEqual([
			{ number: "3 a", match: "written" },
			{ number: "3a", match: "respelled" },
			{ number: "3", match: "base" },
		])
	})

	it("tags grid spacing and joined hyphenated forms as respelled, and range or zh sub-number fallbacks as base", () => {
		expect(forms("n3971", "us")).toEqual([
			{ number: "n3971", match: "written" },
			{ number: "n 3971", match: "respelled" },
		])

		expect(forms("19-4074", "us")).toEqual([
			{ number: "19-4074", match: "written" },
			{ number: "194074", match: "respelled" },
			{ number: "19", match: "base" },
		])

		expect(forms("123-45", "us")).toEqual([
			{ number: "123-45", match: "written" },
			{ number: "12345", match: "respelled" },
			{ number: "123", match: "base" },
		])

		expect(forms("385-387", "us")).toEqual([
			{ number: "385-387", match: "written" },
			{ number: "385", match: "base" },
		])

		expect(forms("14之12", "zh")).toEqual([
			{ number: "14之12", match: "written" },
			{ number: "14", match: "base" },
		])
	})

	it("never joins hyphenated building-apartment numbers such as LV 9-1 into building 91 outside us", () => {
		for (const locale of ["und", "de", "pl", "fr", "en"]) {
			expect(forms("9-1", locale)).toEqual([
				{ number: "9-1", match: "written" },
				{ number: "9", match: "base" },
			])
		}
	})

	it("strips dual conscription/orientation and letter slash numbers to the base number under it, und, de, and pl", () => {
		for (const locale of ["it", "und", "de", "pl"]) {
			expect(forms("481/32", locale)).toEqual([
				{ number: "481/32", match: "written" },
				{ number: "481", match: "base" },
			])

			expect(forms("12a/3", locale)).toEqual([
				{ number: "12a/3", match: "written" },
				{ number: "12a", match: "base" },
			])

			expect(forms("29/a", locale)).toEqual([
				{ number: "29/a", match: "written" },
				{ number: "29", match: "base" },
			])

			expect(forms("42/f", locale)).toEqual([
				{ number: "42/f", match: "written" },
				{ number: "42", match: "base" },
			])

			expect(forms("29/bis", locale)).toEqual([
				{ number: "29/bis", match: "written" },
				{ number: "29", match: "base" },
			])
		}
	})

	it("keeps slash unit/number shapes verbatim under en and us so AU/NZ units are never stripped", () => {
		for (const locale of ["en", "us"]) {
			expect(forms("12/345", locale)).toEqual([{ number: "12/345", match: "written" }])
			expect(forms("5/32", locale)).toEqual([{ number: "5/32", match: "written" }])
			expect(forms("29/a", locale)).toEqual([{ number: "29/a", match: "written" }])
		}
	})

	it("probes Indonesian designator-prefixed spellings after the bare number and before base fallbacks", () => {
		expect(forms("63", "id")).toEqual([
			{ number: "63", match: "written" },
			{ number: "no. 63", match: "respelled" },
			{ number: "no.63", match: "respelled" },
			{ number: "no 63", match: "respelled" },
			{ number: "nomor 63", match: "respelled" },
		])

		expect(forms("16 a", "id")).toEqual([
			{ number: "16 a", match: "written" },
			{ number: "no. 16 a", match: "respelled" },
			{ number: "no.16 a", match: "respelled" },
			{ number: "no 16 a", match: "respelled" },
			{ number: "nomor 16 a", match: "respelled" },
			{ number: "16a", match: "respelled" },
			{ number: "16", match: "base" },
		])

		expect(forms("63", "us")).toEqual([{ number: "63", match: "written" }])
	})
})
