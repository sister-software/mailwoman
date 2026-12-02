// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { pinnedSwitch, switchPinEntry, SwitchPinSchema } from "#tools/eval-harness/rig/switch-pin"

describe("switch pins", () => {
	it("resolve to the production value only when unpinned", () => {
		expect(pinnedSwitch("production", true)).toBe(true)
		expect(pinnedSwitch("production", false)).toBe(false)
		expect(pinnedSwitch("on", false)).toBe(true)
		expect(pinnedSwitch("off", true)).toBe(false)
	})

	it("contribute an entry only when pinned, so the consumer's defaults table decides otherwise", () => {
		expect(switchPinEntry("formerDivisions", "production")).toEqual({})
		expect(switchPinEntry("formerDivisions", "on")).toEqual({ formerDivisions: true })
		expect(switchPinEntry("formerDivisions", "off")).toEqual({ formerDivisions: false })
	})

	it("refuse any other spelling", () => {
		expect(SwitchPinSchema.safeParse("true").success).toBe(false)
	})
})
