// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	isOSMFirstOrder,
	SOURCE_ORDER,
	SOURCE_ORDER_TABLE,
	SOURCE_ORDERS,
	usesDesignatedRegisterPrecedence,
} from "#geocode/options/source-order"

describe("source-order table", () => {
	it("lists every declared source order with unique sources per tier", () => {
		expect(SOURCE_ORDERS).toEqual(["registers-first", "osm-first", "osm-first-strict"])

		for (const order of SOURCE_ORDERS) {
			const table = SOURCE_ORDER_TABLE[order]

			for (const sources of Object.values(table)) {
				expect(sources.length).toBeGreaterThan(0)
				expect(new Set(sources).size).toBe(sources.length)
			}
		}
	})

	it("keeps registers-first aligned with national and regional registers ahead of OSM", () => {
		expect(SOURCE_ORDER_TABLE[SOURCE_ORDER.RegistersFirst].addressPoint).toEqual([
			"national-register",
			"us-region-register",
			"osm-address-points",
		])

		expect(SOURCE_ORDER_TABLE[SOURCE_ORDER.RegistersFirst].interpolation).toEqual(["tiger-ranges", "osm-interpolation"])

		expect(SOURCE_ORDER_TABLE[SOURCE_ORDER.RegistersFirst].street).toEqual([
			"national-street-centroids",
			"gb-street-table",
			"osm-streets",
		])

		expect(SOURCE_ORDER_TABLE[SOURCE_ORDER.RegistersFirst].venue).toEqual([
			"overture-poi",
			"landmarks",
			"osm-places",
			"osm-poi",
		])

		expect(SOURCE_ORDER_TABLE[SOURCE_ORDER.RegistersFirst].placeName).toEqual(["candidate-gazetteer", "osm-places"])

		expect(isOSMFirstOrder(SOURCE_ORDER.RegistersFirst)).toBe(false)
		expect(usesDesignatedRegisterPrecedence(SOURCE_ORDER.RegistersFirst)).toBe(true)
	})

	it("orders OSM first for both osm-first modes while preserving designated precedence only on non-strict osm-first", () => {
		for (const order of [SOURCE_ORDER.OSMFirst, SOURCE_ORDER.OSMFirstStrict] as const) {
			expect(SOURCE_ORDER_TABLE[order].addressPoint[0]).toBe("osm-address-points")
			expect(SOURCE_ORDER_TABLE[order].interpolation[0]).toBe("osm-interpolation")
			expect(SOURCE_ORDER_TABLE[order].street[0]).toBe("osm-streets")
			expect(SOURCE_ORDER_TABLE[order].venue[0]).toBe("osm-poi")
			expect(SOURCE_ORDER_TABLE[order].placeName[0]).toBe("osm-places")
			expect(isOSMFirstOrder(order)).toBe(true)
		}

		expect(usesDesignatedRegisterPrecedence(SOURCE_ORDER.OSMFirst)).toBe(true)
		expect(usesDesignatedRegisterPrecedence(SOURCE_ORDER.OSMFirstStrict)).toBe(false)
	})
})
