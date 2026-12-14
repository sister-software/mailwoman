// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OceanPalette } from "@mailwoman/cartographer/base/ocean"
import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import { describe, expect, test } from "vitest"

import { chooseAdaptiveBackgroundColor } from "#scene/adaptive-background"

describe("chooseAdaptiveBackgroundColor", () => {
	test("keeps abyssal ocean blue at globe zoom below z7", () => {
		expect(chooseAdaptiveBackgroundColor({ zoom: 5, landHits: 20, oceanHits: 5, inlandWaterHits: 0 })).toBe(
			OceanPalette.abyss
		)
	})

	test("uses warm land ground color when street-zoom tiles are predominantly land or still loading", () => {
		expect(chooseAdaptiveBackgroundColor({ zoom: 17, landHits: 0, oceanHits: 0, inlandWaterHits: 0 })).toBe(
			GuideMapPalette.ground
		)

		expect(chooseAdaptiveBackgroundColor({ zoom: 14, landHits: 16, oceanHits: 9, inlandWaterHits: 0 })).toBe(
			GuideMapPalette.ground
		)
	})

	test("switches to deep ocean blue at mid zoom over open sea and shelf blue at coastal zoom", () => {
		expect(chooseAdaptiveBackgroundColor({ zoom: 8.5, landHits: 2, oceanHits: 23, inlandWaterHits: 0 })).toBe(
			OceanPalette.abyss
		)

		expect(chooseAdaptiveBackgroundColor({ zoom: 13, landHits: 4, oceanHits: 18, inlandWaterHits: 3 })).toBe(
			GuideMapPalette.water
		)
	})
})
