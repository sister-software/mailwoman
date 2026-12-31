// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { dualUseVenueHeadConfirmed, rowFitsVenueHead } from "#poi/venue-head-fit"

describe("rowFitsVenueHead", () => {
	it("refuses a row whose category disagrees with the name's last word", () => {
		expect(rowFitsVenueHead("JFK Airport", "key_and_locksmith")).toBe(false)
		expect(rowFitsVenueHead("Detroit Metro Airport", "travel_service")).toBe(false)
		expect(rowFitsVenueHead("Central Park", "cafe")).toBe(false)
	})

	it("accepts a row filed under the stated category or a narrower one", () => {
		expect(rowFitsVenueHead("JFK Airport", "airport")).toBe(true)
		expect(rowFitsVenueHead("Central Park", "park")).toBe(true)
	})

	it("maps OpenStreetMap key:value categories to their matching taxonomy head", () => {
		expect(rowFitsVenueHead("Rouyn-Noranda Airport", "aeroway:aerodrome")).toBe(true)
		expect(rowFitsVenueHead("Musée Eugène Delacroix", "tourism:museum")).toBe(true)
		expect(rowFitsVenueHead("Rouyn-Noranda Airport", "amenity:cafe")).toBe(false)
	})

	it("refuses a row with no category when the name states one", () => {
		expect(rowFitsVenueHead("Griffith Park", null)).toBe(false)
	})

	it("accepts any row when the last word states no category", () => {
		expect(rowFitsVenueHead("Empire State Building", "historic_site")).toBe(true)
		expect(rowFitsVenueHead("Empire State Building", null)).toBe(true)
		expect(rowFitsVenueHead("Last Exit", "bar")).toBe(true)
	})
})

describe("dualUseVenueHeadConfirmed", () => {
	it("confirms mall names only against shopping_mall, shopping_center, and OSM shop:mall", () => {
		expect(dualUseVenueHeadConfirmed("ORION MALL", "shopping_mall")).toBe(true)
		expect(dualUseVenueHeadConfirmed("ORION MALL", "shopping_center")).toBe(true)
		expect(dualUseVenueHeadConfirmed("ORION MALL", "shop:mall")).toBe(true)
		expect(dualUseVenueHeadConfirmed("ORION MALL", null)).toBe(false)
		expect(dualUseVenueHeadConfirmed("ORION MALL", "fast_food_restaurant")).toBe(false)
		expect(dualUseVenueHeadConfirmed("ORION MALL", "parking")).toBe(false)
		expect(dualUseVenueHeadConfirmed("ORION MALL", "retail")).toBe(false)
	})

	it("confirms bounded dual-use heads and refuses ordinary street words", () => {
		expect(dualUseVenueHeadConfirmed("Rockefeller Plaza", "plaza")).toBe(true)
		expect(dualUseVenueHeadConfirmed("Eiffel Tower", "tower")).toBe(true)
		expect(dualUseVenueHeadConfirmed("Aquatic Visitors Center", "visitor_center")).toBe(true)
		expect(dualUseVenueHeadConfirmed("Old Street", "shopping_mall")).toBe(false)
		expect(dualUseVenueHeadConfirmed("Old Street", null)).toBe(false)
	})
})
