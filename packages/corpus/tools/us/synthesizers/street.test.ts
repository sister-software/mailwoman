// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { makeLcg } from "@mailwoman/core/math/random"
import { describe, expect, it } from "vitest"

import { synthesizeStreetRow } from "#tools/us/synthesizers/street"

describe("synthesizeStreetRow", () => {
	it("emits all required components", () => {
		const row = synthesizeStreetRow(
			{ locality: "Burlington", region: "VT", postcode: "05401", country: "US" },
			{ random: makeLcg(1) }
		)

		expect(row).not.toBeNull()
		expect(row!.locale).toBe("en-US")
		expect(row!.components.locality).toBe("Burlington")
		expect(row!.components.region).toBe("VT")
		expect(row!.components.postcode).toBe("05401")
		// `country` is intentionally omitted from `components`.
		// See the note in `synthesizers/street.ts` about the aligner's edit-distance-2 fuzzy
		// match spuriously pairing "US" with arbitrary 2-char tokens (e.g. A house number "45").
		// The base country is consumed only to condition the synthesizer (US-only)
		// and to select the locale tag.
		expect(row!.components.country).toBeUndefined()
		// At minimum a street name must be present
		expect(row!.components.street).toBeDefined()
	})

	it("emits Stage 3 decomposed components when applicable", () => {
		// Generate a batch of variants and check that at least some get decomposed
		let hasPrefix = 0
		let hasSuffix = 0
		const rng = makeLcg(42)

		for (let i = 0; i < 50; i++) {
			const r = synthesizeStreetRow(
				{ locality: "Boston", region: "MA", postcode: "02101", country: "US" },
				{ random: rng }
			)

			if (r!.components.street_prefix) {
				hasPrefix++
			}

			if (r!.components.street_suffix) {
				hasSuffix++
			}
		}

		// At least some should have prefix (directional sampling = ~13/18) and most should have suffix
		expect(hasPrefix).toBeGreaterThan(5)
		expect(hasSuffix).toBeGreaterThan(30)
	})

	it("house_number is included most of the time", () => {
		const rng = makeLcg(7)
		let withHN = 0

		for (let i = 0; i < 100; i++) {
			const r = synthesizeStreetRow(
				{ locality: "Chicago", region: "IL", postcode: "60601", country: "US" },
				{ random: rng }
			)

			if (r!.components.house_number) {
				withHN++
			}
		}

		// Default 0.85 — allow noise
		expect(withHN).toBeGreaterThan(70)
		expect(withHN).toBeLessThan(95)
	})

	it("raw string is the assembled address", () => {
		const r = synthesizeStreetRow(
			{ locality: "Burlington", region: "VT", postcode: "05401", country: "US" },
			{ random: makeLcg(42), includeHouseNumberProb: 0 }
		)

		expect(r!.raw).toContain("Burlington")
		expect(r!.raw).toContain("VT")
		expect(r!.raw).toContain("05401")
		// No house_number when prob=0
		expect(r!.components.house_number).toBeUndefined()
	})

	it("non-US returns null", () => {
		const r = synthesizeStreetRow(
			{ locality: "Paris", region: "Île-de-France", postcode: "75001", country: "FR" },
			{ random: makeLcg(1) }
		)

		expect(r).toBeNull()
	})
})
