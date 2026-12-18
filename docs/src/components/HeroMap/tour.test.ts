// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { initialTourStopIndex, TourStops } from "./tour.ts"

describe("initialTourStopIndex", () => {
	it("selects a locale-matched default hero address for every docs language", () => {
		expect(TourStops[initialTourStopIndex("en")]?.landmark).toBe("Empire State Building")
		expect(TourStops[initialTourStopIndex("de")]?.landmark).toBe("Brandenburger Tor")
		expect(TourStops[initialTourStopIndex("fr")]?.landmark).toBe("Notre-Dame de Paris")
		expect(TourStops[initialTourStopIndex("es")]?.landmark).toBe("Sagrada Família")
		expect(TourStops[initialTourStopIndex("ja")]?.landmark).toBe("Shibuya")
	})

	it("matches BCP-47 region tags and falls back to index 0 for unlisted locales", () => {
		expect(TourStops[initialTourStopIndex("ja-JP")]?.landmark).toBe("Shibuya")
		expect(initialTourStopIndex("pt-BR")).toBe(0)
	})
})
