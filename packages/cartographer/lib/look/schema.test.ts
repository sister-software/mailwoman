// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { LOOK_PRESETS, LookPresetName, SceneLookStore } from "#look"
import { parseLookConfigJSON } from "#look/schema"

describe("LookConfig schema and SceneLookStore", () => {
	it("validates every built-in preset and round-trips through JSON", () => {
		for (const preset of Object.values(LookPresetName)) {
			const store = new SceneLookStore(LOOK_PRESETS[preset])
			const parsed = parseLookConfigJSON(store.toJSON())

			expect(parsed.name).toBe(preset)
			expect(parsed.version).toBe(1)
		}
	})

	it("rejects malformed hex colors and inverted zoom ranges", () => {
		const base = LOOK_PRESETS[LookPresetName.GuideDay]

		expect(() =>
			parseLookConfigJSON(
				stringifyJSON({
					...base,
					lighting: { ...base.lighting, keyColor: "not-a-hex" },
				})
			)
		).toThrow(/hex color/u)

		expect(() =>
			parseLookConfigJSON(
				stringifyJSON({
					...base,
					transitions: {
						zoom: { roadAsphaltCrossfade: [17, 15] },
					},
				})
			)
		).toThrow(/less than or equal/u)
	})
})
