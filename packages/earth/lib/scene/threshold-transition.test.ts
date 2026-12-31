// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { ThresholdTransition } from "#scene/threshold-transition"

describe("ThresholdTransition", () => {
	test("snaps on initial sample without animating", () => {
		const below = new ThresholdTransition()

		expect(below.sample(15.2, 100, { threshold: 15.75, hysteresis: 0.08, durationMs: 250 })).toEqual({
			active: false,
			weight: 0,
			animating: false,
			changed: false,
		})

		const above = new ThresholdTransition()

		expect(above.sample(16.1, 100, { threshold: 15.75, hysteresis: 0.08, durationMs: 250 })).toEqual({
			active: true,
			weight: 1,
			animating: false,
			changed: false,
		})
	})

	test("eases over time after crossing the threshold and holds through the hysteresis band", () => {
		const tr = new ThresholdTransition()
		const opts = { threshold: 15.75, hysteresis: 0.08, durationMs: 200 }

		tr.sample(15.5, 0, opts)

		// Crossing threshold starts the timed ease from 0 toward 1.
		const trigger = tr.sample(15.76, 100, opts)
		expect(trigger).toEqual({ active: true, weight: 0, animating: true, changed: true })

		const mid = tr.sample(15.76, 200, opts)
		expect(mid.active).toBe(true)
		expect(mid.weight).toBeCloseTo(0.5, 6)
		expect(mid.animating).toBe(true)
		expect(mid.changed).toBe(false)

		const done = tr.sample(15.76, 300, opts)
		expect(done).toEqual({ active: true, weight: 1, animating: false, changed: false })

		// Hovering slightly below threshold inside the hysteresis deadband stays active at 1.
		const insideBand = tr.sample(15.7, 400, opts)
		expect(insideBand).toEqual({ active: true, weight: 1, animating: false, changed: false })

		// Dropping past threshold - hysteresis starts the timed ease back toward 0.
		const leave = tr.sample(15.66, 500, opts)
		expect(leave).toEqual({ active: false, weight: 1, animating: true, changed: true })

		const doneOff = tr.sample(15.66, 700, opts)
		expect(doneOff).toEqual({ active: false, weight: 0, animating: false, changed: false })
	})

	test("reverses smoothly from the current in-flight weight without jumping", () => {
		const tr = new ThresholdTransition()
		const opts = { threshold: 15, hysteresis: 0.1, durationMs: 200 }

		tr.sample(14, 0, opts)
		tr.sample(15.1, 100, opts)

		// At t = 200 (midpoint, weight = 0.5), reverse back below hysteresis.
		const reversed = tr.sample(14.8, 200, opts)
		expect(reversed.active).toBe(false)
		expect(reversed.weight).toBeCloseTo(0.5, 6)
		expect(reversed.animating).toBe(true)
		expect(reversed.changed).toBe(true)

		const halfReturn = tr.sample(14.8, 300, opts)
		expect(halfReturn.weight).toBeCloseTo(0.25, 6)
		expect(halfReturn.animating).toBe(true)

		const settled = tr.sample(14.8, 400, opts)
		expect(settled).toEqual({ active: false, weight: 0, animating: false, changed: false })
	})
})
