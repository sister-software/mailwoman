// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Precision and collision tests for the compiled `route` recognizer family.
 */

import { describe, expect, it } from "vitest"

import { isPrecededByUnitLeader, type PostalExclusionRange } from "#route"
import { findRouteSpans } from "#route/find"

describe("findRouteSpans", () => {
	it.each([
		["26042 Highway 54 East, Dumas, AR 71639", "US", "Highway 54", "explicit"],
		["1937 Hwy 82 East, Hamburg, AR", "US", "Hwy 82", "explicit"],
		["100 I-95 North, Miami, FL", "US", "I-95", "explicit"],
		["200 Interstate 405, Los Angeles, CA", "US", "Interstate 405", "explicit"],
		["500 US-101, San Jose, CA", "US", "US-101", "explicit"],
		["12 US Hwy 82, Tuscaloosa, AL", "US", "US Hwy 82", "explicit"],
		["88 US Route 66, Flagstaff, AZ", "US", "US Route 66", "explicit"],
		["44 State Route 9, Saratoga Springs, NY", "US", "State Route 9", "explicit"],
		["10 SR-520, Bellevue, WA", "US", "SR-520", "explicit"],
		["77 County Road 14, Erie, CO", "US", "County Road 14", "explicit"],
		["12 CR-14, Erie, CO", "US", "CR-14", "explicit"],
		["450 FM 1960, Houston, TX", "US", "FM 1960", "explicit"],
		["12 RM 12, Dripping Springs, TX", "US", "RM 12", "explicit"],
		["99 Farm to Market 1638, Nacogdoches, TX", "US", "Farm to Market 1638", "explicit"],
		["55 State Highway 55, Boise, ID", "US", "State Highway 55", "explicit"],
		["12 SH 1, Auckland", "NZ", "SH 1", "explicit"],
		["SP49a 2232, ROMA", "IT", "SP49a", "explicit"],
		["SP 1 km 12, Torino", "IT", "SP 1", "explicit"],
		["SS 16 Adriatica, Bari", "IT", "SS 16", "explicit"],
		["SR 2 Cassia, Siena", "IT", "SR 2", "explicit"],
		["SC 4, Cagliari", "IT", "SC 4", "explicit"],
		["14 RN 7, Lyon", "FR", "RN 7", "explicit"],
		["8 RD 2, Marseille", "FR", "RD 2", "explicit"],
		["Aire de repos Autoroute A6, Beaune", "FR", "Autoroute A6", "explicit"],
		["Raststätte Autobahn A7, Fulda", "DE", "Autobahn A7", "explicit"],
		["Km 12 AP-7, Valencia", "ES", "AP-7", "explicit"],
		["Salida 4 CV-35, Paterna", "ES", "CV-35", "explicit"],
		["RR 1, Kingston, ON", "CA", "RR 1", "explicit"],
		["120 A40 Western Avenue, London", "GB", "A40", "code"],
		["Junction 4 M1, Watford", "GB", "M1", "code"],
		["15 B1234, Bedford", "GB", "B1234", "code"],
		["18 D940, Calais", "FR", "D940", "code"],
		["5 N7, Nice", "FR", "N7", "code"],
		["22 L123, Köln", "DE", "L123", "code"],
		["9 K45, Bonn", "DE", "K45", "code"],
		["Km 18 C-32, Barcelona", "ES", "C-32", "code"],
		["Km 7 M-30, Madrid", "ES", "M-30", "code"],
	])("matches %j for %s as %j (%s)", (input, country, expectedText, expectedForm) => {
		const hits = findRouteSpans(input, { country })

		expect(hits).toHaveLength(1)
		expect(hits[0]?.text).toBe(expectedText)
		expect(hits[0]?.form).toBe(expectedForm)
	})

	it("keeps explicit Route 66 in venue strings so the neural model decides from right context", () => {
		const hits = findRouteSpans("Route 66 Diner, 1405 Central Ave NE, Albuquerque, NM")

		expect(hits).toHaveLength(1)
		expect(hits[0]?.text).toBe("Route 66")
		expect(hits[0]?.form).toBe("explicit")
	})

	it("drops compact code matches inside longer alnum or any designated postal span, while keeping standalone codes", () => {
		const ukManchester: PostalExclusionRange[] = [{ start: 18, end: 24, form: "alnum" }]
		const ukBirmingham: PostalExclusionRange[] = [{ start: 21, end: 28, form: "alnum" }]
		const caToronto: PostalExclusionRange[] = [{ start: 19, end: 26, form: "alnum" }]
		const luDesignated: PostalExclusionRange[] = [{ start: 0, end: 6, form: "designated" }]
		const arExact: PostalExclusionRange[] = [{ start: 0, end: 5, form: "alnum" }]
		const szExact: PostalExclusionRange[] = [{ start: 0, end: 4, form: "alnum" }]

		expect(findRouteSpans("10 Market St, Man M1 1AE", { postalSpans: ukManchester })).toEqual([])
		expect(findRouteSpans("10 High St, Birmingh B10 0AA", { postalSpans: ukBirmingham })).toEqual([])
		expect(findRouteSpans("100 King St, Toron M5V 3L9", { postalSpans: caToronto })).toEqual([])
		expect(findRouteSpans("L-1234 Luxembourg", { postalSpans: luDesignated })).toEqual([])
		expect(findRouteSpans("B1234, München", { postalSpans: arExact }).map((s) => s.text)).toEqual(["B1234"])
		expect(findRouteSpans("L123, Köln", { postalSpans: szExact }).map((s) => s.text)).toEqual(["L123"])
	})

	it("drops compact code matches immediately preceded by a unit leader or #/№", () => {
		for (const input of [
			"100 Main St Apt B2, Austin, TX",
			"100 Main St Apt. B2, Austin, TX",
			"100 Main St Unit A4, Boston, MA",
			"100 Main St Suite M10, London",
			"100 Main St #A4, Seattle, WA",
			"100 Main St № B10, Paris",
			"12 Rue de la Paix, Porte D4, Paris",
			"12 Rue de la Paix, Étage B2, Paris",
			"Hauptstraße 5, Whg. L12, Berlin",
			"Calle Mayor 8, Piso B4, Madrid",
		]) {
			expect(findRouteSpans(input), input).toEqual([])
		}
	})

	it("does not drop an explicit route designator after a unit-like word or numeric postcode", () => {
		const numericPostal: PostalExclusionRange[] = [{ start: 0, end: 5, form: "numeric" }]

		expect(findRouteSpans("71639 Highway 54, Dumas, AR", { postalSpans: numericPostal })).toHaveLength(1)
		expect(findRouteSpans("Lot 5, SP49a, Roma")).toHaveLength(1)
	})

	it("does not match Roman numerals, US state + 5-digit ZIP codes, or ordinary words", () => {
		expect(findRouteSpans("Cluster I 95, Dubai")).toEqual([])
		expect(findRouteSpans("123 Main St, Charleston, SC 29401")).toEqual([])
		expect(findRouteSpans("100 Main Street, Austin, TX 78701")).toEqual([])
	})

	it("checks unit-leader lookbehind boundaries cleanly", () => {
		expect(isPrecededByUnitLeader("Apt B2", 4)).toBe(true)
		expect(isPrecededByUnitLeader("Apt. B2", 5)).toBe(true)
		expect(isPrecededByUnitLeader("#A4", 1)).toBe(true)
		expect(isPrecededByUnitLeader("№ A4", 2)).toBe(true)
		expect(isPrecededByUnitLeader("12no A4", 5)).toBe(false)
		expect(isPrecededByUnitLeader("A40", 0)).toBe(false)
	})
})
