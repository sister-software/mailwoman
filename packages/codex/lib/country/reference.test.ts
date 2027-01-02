// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "vitest"

import { countryFlag } from "#country"

test("countryFlag: alpha-2 → regional-indicator emoji, case-insensitive", () => {
	expect(countryFlag("US")).toBe("🇺🇸")
	expect(countryFlag("us")).toBe("🇺🇸")
	expect(countryFlag("GB")).toBe("🇬🇧")
	expect(countryFlag("FR")).toBe("🇫🇷")
})

test("countryFlag: non-two-letter input → empty string", () => {
	expect(countryFlag("USA")).toBe("")
	expect(countryFlag("1")).toBe("")
	expect(countryFlag("")).toBe("")
})
