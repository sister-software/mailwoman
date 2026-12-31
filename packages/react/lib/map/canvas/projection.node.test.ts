// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { DEFAULT_GLOBE_PROJECTION, isGlobeRenderingAtZoom } from "#map/canvas/projection"

describe("DEFAULT_GLOBE_PROJECTION", () => {
	test("interpolates from vertical-perspective at z9.25 to mercator at z9.6", () => {
		expect(DEFAULT_GLOBE_PROJECTION).toEqual({
			type: ["interpolate", ["linear"], ["zoom"], 9.25, "vertical-perspective", 9.6, "mercator"],
		})
	})
})

describe("isGlobeRenderingAtZoom", () => {
	test("treats the default globe expression as spherical below z9.6 and mercator from z9.6", () => {
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 2)).toBe(true)
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 7.68)).toBe(true)
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 9.25)).toBe(true)
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 9.59)).toBe(true)
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 9.6)).toBe(false)
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 9.9)).toBe(false)
		expect(isGlobeRenderingAtZoom(DEFAULT_GLOBE_PROJECTION, 11.56)).toBe(false)
	})

	test("handles MapLibre string shorthands and missing projections", () => {
		expect(isGlobeRenderingAtZoom("globe", 4)).toBe(true)
		expect(isGlobeRenderingAtZoom({ type: "globe" }, 11.5)).toBe(true)
		expect(isGlobeRenderingAtZoom({ type: "globe" }, 12)).toBe(false)
		expect(isGlobeRenderingAtZoom("vertical-perspective", 15)).toBe(true)
		expect(isGlobeRenderingAtZoom({ type: "vertical-perspective" }, 15)).toBe(true)
		expect(isGlobeRenderingAtZoom("mercator", 2)).toBe(false)
		expect(isGlobeRenderingAtZoom({ type: "mercator" }, 2)).toBe(false)
		expect(isGlobeRenderingAtZoom(undefined, 2)).toBe(false)
		expect(isGlobeRenderingAtZoom(null, 2)).toBe(false)
	})

	test("handles custom projection expressions", () => {
		const customRange = {
			type: ["interpolate", ["linear"], ["zoom"], 6, "vertical-perspective", 9, "mercator"],
		}

		expect(isGlobeRenderingAtZoom(customRange, 8.9)).toBe(true)
		expect(isGlobeRenderingAtZoom(customRange, 9)).toBe(false)
		expect(isGlobeRenderingAtZoom({ type: ["step", ["zoom"], "vertical-perspective", 10, "globe"] }, 14)).toBe(true)
		expect(isGlobeRenderingAtZoom({ type: ["literal", "mercator"] }, 3)).toBe(false)
	})
})
