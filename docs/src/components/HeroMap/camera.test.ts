// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { interpolateStraightDive } from "./camera.ts"

describe("interpolateStraightDive", () => {
	it("returns exact endpoints at t=0 and t=1", () => {
		const from = { center: [-96, 39] as const, zoom: 3.4 }
		const to = { center: [-73.9857, 40.7484] as const, zoom: 16.2 }

		expect(interpolateStraightDive(from, to, 0)).toEqual(from)
		expect(interpolateStraightDive(from, to, 1)).toEqual(to)
	})

	it("centers over the target early while diving in so zoom descent stays vertical", () => {
		const from = { center: [-96, 39] as const, zoom: 3.4 }
		const to = { center: [-73.9857, 40.7484] as const, zoom: 16.2 }
		const mid = interpolateStraightDive(from, to, 0.5)

		// At halfway through the zoom-in, camera should already be over NYC rather than halfway across the US.
		expect(Math.abs(mid.center[0] - to.center[0])).toBeLessThan(0.5)
		expect(Math.abs(mid.center[1] - to.center[1])).toBeLessThan(0.1)
	})

	it("pulls straight up before panning sideways when zooming out to another country", () => {
		const from = { center: [-73.9857, 40.7484] as const, zoom: 16.2 }
		const to = { center: [2.2, 46.6] as const, zoom: 5 }
		const early = interpolateStraightDive(from, to, 0.35)

		// Early in zoom-out, stay locked above the departing street before sweeping across the Atlantic.
		expect(Math.abs(early.center[0] - from.center[0])).toBeLessThan(2)
	})

	it("wraps across the antimeridian along the shorter arc", () => {
		const from = { center: [139.7, 35.6] as const, zoom: 5 }
		const to = { center: [-122.3, 47.6] as const, zoom: 5 }
		const mid = interpolateStraightDive(from, to, 0.5)

		// Midpoint between Japan and Seattle crosses the Pacific (~178°E), not Europe (~8°E).
		expect(Math.abs(mid.center[0])).toBeGreaterThan(150)
	})
})
