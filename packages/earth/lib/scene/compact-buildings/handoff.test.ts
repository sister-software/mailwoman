// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { COMPACT_BUILDINGS_ENGAGE_PITCH, shouldEngageCompactBuildings } from "#scene/compact-buildings/handoff"

describe("compact building pitch engagement", () => {
	test("keeps compact buildings unmounted in flat top-down views", () => {
		expect(shouldEngageCompactBuildings({ zoom: 16, pitch: 0, everEngaged: false })).toBe(false)
		expect(shouldEngageCompactBuildings({ zoom: 16, pitch: 3.9, everEngaged: false })).toBe(false)
	})

	test("engages compact building downloads as soon as pitch tilts at building zoom", () => {
		expect(shouldEngageCompactBuildings({ zoom: 10.9, pitch: 20, everEngaged: false })).toBe(false)

		expect(shouldEngageCompactBuildings({ zoom: 11, pitch: COMPACT_BUILDINGS_ENGAGE_PITCH, everEngaged: false })).toBe(
			true
		)

		// Once engaged, the layer remains mounted when flattening back to pitch 0.
		expect(shouldEngageCompactBuildings({ zoom: 16, pitch: 0, everEngaged: true })).toBe(true)
	})
})
