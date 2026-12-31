// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseStreetLocale } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { describe, expect, it } from "vitest"

import { createUnitSplitter } from "#adapters/street/unit"
import { overtureAddressRecord, type OvertureAddressRow } from "#address-records/overture"

const EN = parseStreetLocale("en")

/**
 * The May 2026 release's row for 1927 Blessings Ave, Lorida, from Highlands County's OpenAddresses run.
 */
const LORIDA: OvertureAddressRow = {
	id: "08b2a8e3c5a6dfff0200b9d2e5c1a0b1",
	country: "US",
	postcode: null,
	street: "BLESSINGS AVE",
	number: "1927",
	unit: null,
	address_levels: [{ value: "FL" }, { value: "LORIDA" }],
	postal_city: null,
	sources: [{ dataset: "OpenAddresses/FL/Highlands County", record_id: "a3c9e144-facf-40f3-a174-84fe9d81df5e" }],
	lon: -81.249841,
	lat: 27.4409658,
}

describe("overtureAddressRecord", () => {
	it("keeps the source id today's builder writes, and reads the state as the subdivision", () => {
		expect(overtureAddressRecord(LORIDA, EN)).toMatchObject({
			source: "overture:OpenAddresses/FL/Highlands County",
			sourceRecordID: "a3c9e144-facf-40f3-a174-84fe9d81df5e",
			country: "US",
			subdivision: "US-FL",
			number: "1927",
			lat: 27.4409658,
		})
	})

	it("states the region, the locality with its bare form, and the postal city", () => {
		const record = overtureAddressRecord(
			{ ...LORIDA, address_levels: [{ value: "WI" }, { value: "Town of Madison" }], postal_city: "Madison" },
			EN
		)

		expect(record?.names.map(({ level, form, value }) => `${level}:${form}:${value}`)).toEqual([
			"region:written:WI",
			"locality:written:Town of Madison",
			"locality:bare:Madison",
		])
	})

	it("reads no subdivision from a region name, and takes the row id when the source states none", () => {
		const record = overtureAddressRecord(
			{
				...LORIDA,
				country: "IT",
				address_levels: [{ value: "Lombardia" }, { value: "Milano" }],
				sources: [{ dataset: "Comune di Milano", record_id: null }],
			},
			parseStreetLocale("it")
		)

		expect(record).toMatchObject({ subdivision: null, sourceRecordID: LORIDA.id, source: "overture:Comune di Milano" })
	})

	it("splits a unit written at the end of the street when the row's unit is empty", async () => {
		const units = await createUnitSplitter()

		// Contra Costa County's dataset writes `COOGINS DR #106` with no unit.
		const record = overtureAddressRecord({ ...LORIDA, street: "COOGINS DR #106", unit: null }, EN, units)

		expect(record?.streetRaw).toBe("COOGINS DR")
		expect(record?.unit).toBe("#106")
	})

	it("refuses a row without a number, a source or a position", () => {
		expect(overtureAddressRecord({ ...LORIDA, number: " " }, EN)).toBeNull()
		expect(overtureAddressRecord({ ...LORIDA, sources: [] }, EN)).toBeNull()
		expect(overtureAddressRecord({ ...LORIDA, lat: null }, EN)).toBeNull()
	})

	it("emits seven of ten fixture rows, handles Wisconsin cases, and derives postal city from a postcode lookup", () => {
		const fixture: OvertureAddressRow[] = [
			{
				...LORIDA,
				id: "wi-1",
				postcode: "53713",
				street: "Fish Hatchery Rd",
				number: "2120",
				address_levels: [{ value: "WI" }, { value: "Town of Madison" }],
				postal_city: null,
			},
			{
				...LORIDA,
				id: "wi-2",
				postcode: null,
				street: "Harwood Ave",
				number: "7720",
				address_levels: [{ value: "WI" }, { value: "CITY OF WAUWATOSA" }],
				postal_city: null,
			},
			{
				...LORIDA,
				id: "wi-3",
				postcode: "53213",
				street: "Blanchard St",
				number: "6840",
				address_levels: [{ value: "WI" }, { value: "CITY OF WAUWATOSA" }],
				postal_city: null,
			},
			{
				...LORIDA,
				id: "wi-4",
				postcode: "54304",
				street: "11th Ave",
				number: "1140",
				address_levels: [{ value: "WI" }, { value: "Green Bay" }],
				postal_city: "Green Bay",
			},
			{ ...LORIDA, id: "fl-5", postcode: "33857" },
			{
				...LORIDA,
				id: "ca-6",
				postcode: "95678",
				street: "Vernon St",
				number: "100",
				unit: "Apt 4",
				address_levels: [{ value: "CA" }, { value: "Roseville" }],
			},
			{
				...LORIDA,
				id: "ny-7",
				postcode: "10001",
				street: "W 34th St",
				number: "350",
				address_levels: [{ value: "NY" }, { value: "New York" }],
				postal_city: "New York",
			},
			// Three refused rows: missing number, missing street, missing coordinates.
			{ ...LORIDA, id: "bad-8", number: null },
			{ ...LORIDA, id: "bad-9", street: "  " },
			{ ...LORIDA, id: "bad-10", lat: null },
		]

		const lookup = (_country: string, postcode: string) => (postcode === "53213" ? "Milwaukee" : null)
		const records = fixture.map((row) => overtureAddressRecord(row, EN, undefined, lookup)).filter((r) => r != null)

		expect(fixture).toHaveLength(10)
		expect(records).toHaveLength(7)

		expect(records[0]?.names.map(({ level, form, value }) => `${level}:${form}:${value}`)).toEqual([
			"region:written:WI",
			"locality:written:Town of Madison",
			"locality:bare:Madison",
		])

		expect(records[1]?.postcode).toBeNull()

		expect(records[1]?.names.map(({ level, form, value }) => `${level}:${form}:${value}`)).toEqual([
			"region:written:WI",
			"locality:written:CITY OF WAUWATOSA",
			"locality:bare:WAUWATOSA",
		])

		expect(records[2]?.names.map(({ level, form, value }) => `${level}:${form}:${value}`)).toEqual([
			"region:written:WI",
			"locality:written:CITY OF WAUWATOSA",
			"locality:bare:WAUWATOSA",
			"locality:postal:Milwaukee",
		])
	})
})
