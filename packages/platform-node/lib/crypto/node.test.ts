// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { normalizeSHASeeds } from "#crypto/node"

describe("normalizeSHASeeds", () => {
	it("discards nullish, empty, and whitespace-only seeds", () => {
		expect(normalizeSHASeeds(["a", "", "   ", null, undefined, " b "])).toEqual(["a", "b"])
	})

	it("throws when no non-empty seeds remain", () => {
		expect(() => normalizeSHASeeds(["", "   ", null, undefined])).toThrow("Cannot generate a SHA3 hash without input.")
	})
})
