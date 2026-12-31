// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { mongolianLatinVariant } from "#candidate/mongolian-variants"

describe("mongolianLatinVariant", () => {
	test("transliterates Ulaanbaatar duureg names from ISO-9 x/apostrophe to standard kh", () => {
		expect(mongolianLatinVariant("Bayanzu'rx")).toBe("Bayanzurkh")
		expect(mongolianLatinVariant("Su'xbaatar")).toBe("Sukhbaatar")
		expect(mongolianLatinVariant("Xan-Uul")).toBe("Khan-Uul")
		expect(mongolianLatinVariant("Nalaix")).toBe("Nalaikh")
		expect(mongolianLatinVariant("Songinoxairxan")).toBe("Songinokhairkhan")
		expect(mongolianLatinVariant("Bagaxangai")).toBe("Bagakhangai")
		expect(mongolianLatinVariant("Orxon")).toBe("Orkhon")
		expect(mongolianLatinVariant("Darxan")).toBe("Darkhan")
	})

	test("returns null when a name already lacks ISO-9 x", () => {
		expect(mongolianLatinVariant("Bayangol")).toBeNull()
		expect(mongolianLatinVariant("Chingeltei")).toBeNull()
		expect(mongolianLatinVariant("Baganuur")).toBeNull()
		expect(mongolianLatinVariant("Ulaanbaatar")).toBeNull()
	})
})
