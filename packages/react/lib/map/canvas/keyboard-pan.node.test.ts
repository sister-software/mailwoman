// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	createKeyboardPanVelocity,
	isNavigationKey,
	isPageKeyInsideScrollableChrome,
	normalizeNavigationKey,
	shouldIgnoreKeyboardTarget,
	stepKeyboardPanVelocity,
} from "#map/canvas/keyboard-pan"

describe("keyboard-pan kinematics", () => {
	test("accelerates immediately on arrow hold and normalizes diagonal pan speed by 1/sqrt(2)", () => {
		const cardinal = createKeyboardPanVelocity()
		const diagonal = createKeyboardPanVelocity()
		const rightOnly = new Set(["ArrowRight"])
		const downRight = new Set(["ArrowRight", "ArrowDown"])

		for (let i = 0; i < 60; i++) {
			stepKeyboardPanVelocity(cardinal, rightOnly, false, 1 / 60)
			stepKeyboardPanVelocity(diagonal, downRight, false, 1 / 60)
		}

		expect(cardinal.vx).toBeGreaterThan(550)
		expect(cardinal.vy).toBe(0)

		const diagonalSpeed = Math.hypot(diagonal.vx, diagonal.vy)
		expect(diagonalSpeed).toBeCloseTo(cardinal.vx, 0)
		expect(diagonal.vx).toBeCloseTo(diagonal.vy, 3)
	})

	test("coasts smoothly to rest after keys are released", () => {
		const velocity = createKeyboardPanVelocity()
		const held = new Set(["ArrowUp"])

		for (let i = 0; i < 20; i++) {
			stepKeyboardPanVelocity(velocity, held, false, 1 / 60)
		}

		expect(velocity.vy).toBeLessThan(-400)

		const empty = new Set<string>()
		let moving = true

		for (let i = 0; i < 45; i++) {
			moving = stepKeyboardPanVelocity(velocity, empty, false, 1 / 60)
		}

		expect(moving).toBe(false)
		expect(velocity.vy).toBe(0)
	})

	test("routes Shift+Arrow to bearing and pitch while keeping +/- on zoom", () => {
		const velocity = createKeyboardPanVelocity()
		const held = new Set(["ArrowRight", "ArrowUp", "+"])

		stepKeyboardPanVelocity(velocity, held, true, 0.05)

		expect(velocity.vx).toBe(0)
		expect(velocity.vy).toBe(0)
		expect(velocity.vBearing).toBeGreaterThan(0)
		expect(velocity.vPitch).toBeGreaterThan(0)
		expect(velocity.vZoom).toBeGreaterThan(0)
	})

	test("ignores modifier shortcuts, inputs, contenteditable elements, and interactive roles", () => {
		const baseEvent = {
			key: "ArrowRight",
			shiftKey: false,
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			defaultPrevented: false,
		}

		expect(isNavigationKey("ArrowRight")).toBe(true)
		expect(isNavigationKey("a")).toBe(false)
		expect(shouldIgnoreKeyboardTarget(baseEvent, null)).toBe(false)
		expect(shouldIgnoreKeyboardTarget({ ...baseEvent, metaKey: true }, null)).toBe(true)
		expect(shouldIgnoreKeyboardTarget({ ...baseEvent, defaultPrevented: true }, null)).toBe(true)
		expect(shouldIgnoreKeyboardTarget(baseEvent, { tagName: "INPUT" })).toBe(true)
		expect(shouldIgnoreKeyboardTarget(baseEvent, { isContentEditable: true })).toBe(true)

		expect(
			shouldIgnoreKeyboardTarget(baseEvent, {
				tagName: "DIV",
				getAttribute: (name) => (name === "role" ? "combobox" : null),
			})
		).toBe(true)

		expect(shouldIgnoreKeyboardTarget(baseEvent, { tagName: "CANVAS" })).toBe(false)
	})

	test("normalizes single-character keys, steps elevation on e/q/PageUp/PageDown, and guards scrollable panels", () => {
		expect(normalizeNavigationKey("E")).toBe("e")
		expect(normalizeNavigationKey("Q")).toBe("q")
		expect(normalizeNavigationKey("PageUp")).toBe("PageUp")
		expect(isNavigationKey("E")).toBe(true)
		expect(isNavigationKey("q")).toBe(true)
		expect(isNavigationKey("PageUp")).toBe(true)
		expect(isNavigationKey("PageDown")).toBe(true)

		expect(
			isPageKeyInsideScrollableChrome("PageDown", {
				closest: (selector) => (selector.includes(".mw-map-sheet") ? {} : null),
			})
		).toBe(true)

		expect(isPageKeyInsideScrollableChrome("e", { closest: () => ({}) })).toBe(false)

		const velocity = createKeyboardPanVelocity()
		stepKeyboardPanVelocity(velocity, new Set(["e"]), false, 0.05)
		expect(velocity.vElevation).toBeGreaterThan(0)

		const down = createKeyboardPanVelocity()
		stepKeyboardPanVelocity(down, new Set(["PageDown"]), false, 0.05)
		expect(down.vElevation).toBeLessThan(0)
	})
})
