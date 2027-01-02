// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { scriptAwareNormalizedEditDistance } from "#script-edit-distance"

describe("scriptAwareNormalizedEditDistance", () => {
	it("scores Korean Hangul single-Jamo typos as 1 Jamo edit", () => {
		expect(scriptAwareNormalizedEditDistance("곰", "공")).toBeCloseTo(1 / 3, 6)
		expect(scriptAwareNormalizedEditDistance("강남", "강담")).toBeCloseTo(1 / 6, 6)
		expect(scriptAwareNormalizedEditDistance("강남", "부산")).toBeCloseTo(5 / 6, 6)
	})

	it("handles Latin edits, transpositions, and identity", () => {
		expect(scriptAwareNormalizedEditDistance("Redmund", "Redmond")).toBeCloseTo(1 / 7, 6)
		expect(scriptAwareNormalizedEditDistance("Aucklnad", "Auckland")).toBeCloseTo(1 / 8, 6)
		expect(scriptAwareNormalizedEditDistance("Redmond", "Redmond")).toBe(0)
	})
})
