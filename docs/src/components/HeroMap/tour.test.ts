// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import rawGeometries from "./geometries.json" with { type: "json" }
import { initialTourStopIndex, TourStops } from "./tour.ts"

const geometries = rawGeometries as Readonly<Record<string, unknown>>

describe("initialTourStopIndex", () => {
	it("selects a locale-matched default hero address for all 11 docs languages", () => {
		expect(TourStops[initialTourStopIndex("en")]?.landmark).toBe("Empire State Building")
		expect(TourStops[initialTourStopIndex("de")]?.landmark).toBe("Brandenburger Tor")
		expect(TourStops[initialTourStopIndex("es")]?.landmark).toBe("Sagrada Família")
		expect(TourStops[initialTourStopIndex("fr")]?.landmark).toBe("Notre-Dame de Paris")
		expect(TourStops[initialTourStopIndex("it")]?.landmark).toBe("Colosseo")
		expect(TourStops[initialTourStopIndex("pt-BR")]?.landmark).toBe("MASP")
		expect(TourStops[initialTourStopIndex("ar")]?.landmark).toBe("مكتبة الإسكندرية")
		expect(TourStops[initialTourStopIndex("zh-Hans")]?.landmark).toBe("上海中心大厦")
		expect(TourStops[initialTourStopIndex("zh-Hant")]?.landmark).toBe("台北101")
		expect(TourStops[initialTourStopIndex("ja")]?.landmark).toBe("Shibuya")
		expect(TourStops[initialTourStopIndex("ko")]?.landmark).toBe("경복궁")
	})

	it("matches BCP-47 region tags and falls back to index 0 for unlisted locales", () => {
		expect(TourStops[initialTourStopIndex("ja-JP")]?.landmark).toBe("Shibuya")
		expect(TourStops[initialTourStopIndex("pt")]?.landmark).toBe("MASP")
		expect(initialTourStopIndex("sv-SE")).toBe(0)
	})
})

describe("TourStops", () => {
	it("defines valid country framing, intermediate places, geometries, and non-overlapping parse spans for every stop", () => {
		for (const stop of TourStops) {
			expect(stop.country.length).toBeGreaterThan(0)
			expect(stop.countryZoom).toBeGreaterThan(0)
			expect(stop.countryZoom).toBeLessThan(stop.zoom)
			expect(geometries).toHaveProperty(stop.countryGeometry)
			expect(geometries).toHaveProperty(stop.footprintGeometry)
			expect(stop.places.length).toBeGreaterThan(0)

			let prevZoom: number = stop.countryZoom

			for (const place of stop.places) {
				expect(place.name.length).toBeGreaterThan(0)
				expect(place.zoom).toBeGreaterThan(prevZoom)
				expect(place.zoom).toBeLessThan(stop.zoom)
				expect(geometries).toHaveProperty(place.geometry)
				prevZoom = place.zoom
			}

			expect(stop.spans.length).toBeGreaterThan(0)

			let cursor = 0

			for (const span of stop.spans) {
				expect(span.start).toBeGreaterThanOrEqual(cursor)
				expect(span.end).toBeGreaterThan(span.start)
				expect(span.end).toBeLessThanOrEqual(stop.query.length)
				expect(span.confidence).toBeGreaterThanOrEqual(0)
				expect(span.confidence).toBeLessThanOrEqual(1)
				cursor = span.end
			}
		}
	})
})
