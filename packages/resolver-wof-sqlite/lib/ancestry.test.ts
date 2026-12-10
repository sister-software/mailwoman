// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { PLACETYPE_SPECIFICITY } from "@mailwoman/gazetteer/whosonfirst/placetypes"
import { describe, expect, test } from "vitest"

import { PLACETYPE_DEPTH, placetypeDepth } from "#ancestry"

/**
 * The eleven Who's On First administrative placetype tiers ordered coarsest to finest.
 */
const ELEVEN_ADMIN_TIERS = [
	"country",
	"macroregion",
	"region",
	"macrocounty",
	"county",
	"localadmin",
	"locality",
	"borough",
	"macrohood",
	"neighbourhood",
	"microhood",
] as const

describe("PLACETYPE_DEPTH", () => {
	test("pins the eleven admin tiers identically to PLACETYPE_SPECIFICITY in @mailwoman/gazetteer", () => {
		expect(Object.keys(PLACETYPE_DEPTH)).toEqual([...ELEVEN_ADMIN_TIERS])

		for (let index = 0; index < ELEVEN_ADMIN_TIERS.length; index++) {
			const tier = ELEVEN_ADMIN_TIERS[index]!
			const depth = placetypeDepth(tier)
			const specificity = PLACETYPE_SPECIFICITY[tier]

			expect(depth, `${tier} depth`).toBe(index + 1)
			expect(specificity, `${tier} specificity`).toBe(depth - 3)
		}

		expect(placetypeDepth("continent")).toBe(0)
		expect(placetypeDepth("unknown")).toBe(0)
	})
})
