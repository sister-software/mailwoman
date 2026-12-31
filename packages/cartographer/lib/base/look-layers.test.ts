// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { BaseLayers, createBaseLayers } from "#base/layers"
import { LOOK_PRESETS, LookPresetName } from "#look"

describe("LookConfig parameterized base layers", () => {
	test("guide-day preset produces byte-identical base layers to static BaseLayers", () => {
		const fromGuideDay = createBaseLayers("en", LOOK_PRESETS[LookPresetName.GuideDay])

		expect(fromGuideDay).toEqual(BaseLayers)
	})

	test("custom road colors and asphalt crossfade update road layers without altering layer IDs", () => {
		const custom = createBaseLayers("en", {
			...LOOK_PRESETS[LookPresetName.GuideDay],
			roads: {
				expressway: { guide: "#d95b43", asphalt: "#404850" },
				local: { guide: "#f7f5f0", asphalt: "#525860" },
			},
			transitions: {
				zoom: {
					roadAsphaltCrossfade: [15.2, 15.8],
				},
			},
		})

		expect(custom.map((l) => l.id)).toEqual(BaseLayers.map((l) => l.id))

		const highwayLayer = custom.find((l) => l.id === "roads_highway")
		expect(highwayLayer?.type).toBe("line")
		const lineColor = (highwayLayer as { paint?: Record<string, unknown> })?.paint?.["line-color"]
		expect(lineColor).toEqual(["interpolate-lab", ["linear"], ["zoom"], 15.2, "#d95b43", 15.8, "#404850"])
	})
})
