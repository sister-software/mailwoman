// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, describe, expect, it } from "vitest"

import {
	ADDRESS_POINT_COLUMNS,
	type AddressPointDatabase,
	AddressPointSqliteLookup,
	createAddressPointIndexes,
	createAddressPointTable,
	createStreetScopeIndex,
} from "#address"
import { postcodesAgree, postcodeProbeForms } from "#address/point/scope-search"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "#labels/street"

const NL = streetLocaleForCountry("NL")
const US = streetLocaleForCountry("US")

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

interface FixtureRow {
	streetRaw: string
	number: string
	postcode: string | null
	locality: string | null
	lat: number
	lon: number
}

async function buildFixture(
	country: string,
	rows: readonly FixtureRow[],
	options: { withScopeIndex?: boolean } = {}
): Promise<AddressPointSqliteLookup> {
	const locale = streetLocaleForCountry(country)
	const dir = fixtures.use(await temporaryDirectory(`ap-scope-${country.toLowerCase()}-`)).path
	const path = dir("fixture.db")

	{
		using kdb = new DatabaseClient<AddressPointDatabase>(path)

		await createAddressPointTable(kdb)

		const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)

		for (const row of rows) {
			const streetNorm = normalizeStreetForKeyLocale(row.streetRaw, locale)
			const number = normalizeHouseNumberForKey(row.number, locale)
			const locality = row.locality ? normalizeLocalityForKeyLocale(row.locality, locale) : null

			insert.run(
				streetNorm,
				canonicalizeRouteKey(streetNorm),
				number,
				null,
				row.postcode,
				locality,
				row.streetRaw,
				row.lat,
				row.lon,
				`overture:${country.toLowerCase()}`,
				"2026-11-01",
				null,
				null
			)
		}

		await createAddressPointIndexes(kdb)

		if (options.withScopeIndex !== false) {
			await createStreetScopeIndex(kdb, locale, { country })
		}
	}

	const lookup = new AddressPointSqliteLookup(path, { streetLocale: locale })

	fixtures.defer(() => lookup[Symbol.dispose]())

	return lookup
}

describe("postcode normalization helpers", () => {
	it("produces raw and compact postcode probe forms and compares postcodes space-insensitively", () => {
		expect(postcodeProbeForms("4413 ND", NL)).toEqual(["4413 ND", "4413ND"])
		expect(postcodeProbeForms("4413ND", NL)).toEqual(["4413ND"])
		expect(postcodeProbeForms("53221-3633", US)).toEqual(["53221-3633", "53221"])
		expect(postcodesAgree("4413ND", "4413 ND", NL)).toBe(true)
		expect(postcodesAgree("4413ND", "4414 ND", NL)).toBe(false)
		expect(postcodesAgree("SW1A1AA", "sw1a 1aa", streetLocaleForCountry("GB"))).toBe(true)
	})
})

describe("AddressPointSqliteLookup canonical-alias, scoped fuzzy-edit1, and postcode normalization", () => {
	it("resolves Spanish and Catalan thoroughfare/connector/apostrophe aliases while keeping Calle Mayor apart from Plaza Mayor", async () => {
		const lookup = await buildFixture("ES", [
			{ streetRaw: "CALLE BARCELONA", number: "130", postcode: "08001", locality: "Barcelona", lat: 41.38, lon: 2.17 },
			{ streetRaw: "CALLE CABESTREROS", number: "15", postcode: "28012", locality: "Madrid", lat: 40.409, lon: -3.702 },
			{ streetRaw: "CALLE AMPARO", number: "18", postcode: "28012", locality: "Madrid", lat: 40.41, lon: -3.701 },
			{
				streetRaw: "CALLE D'ENRIC GRANADOS",
				number: "42",
				postcode: "08008",
				locality: "Barcelona",
				lat: 41.39,
				lon: 2.158,
			},
			{ streetRaw: "CALLE MAYOR", number: "1", postcode: "28013", locality: "Madrid", lat: 40.415, lon: -3.707 },
			{ streetRaw: "PLAZA MAYOR", number: "1", postcode: "28013", locality: "Madrid", lat: 40.4155, lon: -3.7074 },
		])

		expect(
			lookup.find({
				street: "Carrer de Barcelona",
				number: "130",
				postcode: "08001",
				locality: "Barcelona",
				bbox: null,
			})
		).toMatchObject({
			lat: 41.38,
			matchedStreet: "calle barcelona",
			streetMatch: "canonical-alias",
			matchedNumber: "130",
			numberMatch: "written",
		})

		expect(
			lookup.find({ street: "C. de los Cabestreros", number: "15", postcode: "28012", locality: "Madrid", bbox: null })
		).toMatchObject({
			lat: 40.409,
			matchedStreet: "calle cabestreros",
			streetMatch: "canonical-alias",
		})

		expect(
			lookup.find({ street: "C. del Amparo", number: "18", postcode: "28012", locality: "Madrid", bbox: null })
		).toMatchObject({
			lat: 40.41,
			matchedStreet: "calle amparo",
			streetMatch: "canonical-alias",
		})

		expect(
			lookup.find({
				street: "Carrer d'Enric Granados",
				number: "42",
				postcode: "08008",
				locality: "Barcelona",
				bbox: null,
			})
		).toMatchObject({
			lat: 41.39,
			matchedStreet: "calle denric granados",
			streetMatch: "canonical-alias",
		})

		// Exact written street stays "written" and Calle Mayor never collapses onto Plaza Mayor.
		expect(lookup.find({ street: "Calle Mayor", number: "1", postcode: "28013", bbox: null })).toMatchObject({
			lat: 40.415,
			matchedStreet: "calle mayor",
			streetMatch: "written",
		})

		expect(lookup.find({ street: "Plaza Mayor", number: "1", postcode: "28013", bbox: null })).toMatchObject({
			lat: 40.4155,
			matchedStreet: "plaza mayor",
			streetMatch: "written",
		})

		// Plaça Mayor aliases to Plaza Mayor (square), never Calle Mayor (way).
		expect(lookup.find({ street: "Plaça Mayor", number: "1", postcode: "28013", bbox: null })).toMatchObject({
			lat: 40.4155,
			matchedStreet: "plaza mayor",
			streetMatch: "canonical-alias",
		})
	})

	it("matches spaced NL postcodes against compact stored postcodes in both postcode probe and scopeContradicts", async () => {
		const lookup = await buildFixture("NL", [
			{
				streetRaw: "Kerkstraat",
				number: "12",
				postcode: "4413ND",
				locality: "Krabbendijke",
				lat: 51.431,
				lon: 4.113,
			},
		])

		expect(
			lookup.find({ street: "Kerkstraat", number: "12", postcode: "4413 ND", locality: "Krabbendijke", bbox: null })
		).toMatchObject({
			lat: 51.431,
			postcode: "4413ND",
			matchedStreet: "kerkstraat",
			streetMatch: "written",
		})

		// Bbox / locality hit must also accept equivalent spaced vs compact postcode and reject a different postcode.
		expect(
			lookup.find({
				street: "Kerkstraat",
				number: "12",
				postcode: "4413 ND",
				bbox: { minLat: 51.4, maxLat: 51.5, minLon: 4, maxLon: 4.2 },
			})
		).toMatchObject({ lat: 51.431 })

		expect(
			lookup.find({
				street: "Kerkstraat",
				number: "12",
				postcode: "4414 ND",
				bbox: { minLat: 51.4, maxLat: 51.5, minLon: 4, maxLon: 4.2 },
			})
		).toBeNull()
	})

	it("recovers unique 1-edit street typos with exact number confirmation, abstains on ties, and never fuzzy-matches numbers", async () => {
		const lookup = await buildFixture("ES", [
			{ streetRaw: "CALLE CABESTREROS", number: "15", postcode: "28012", locality: "Madrid", lat: 40.409, lon: -3.702 },
			// Two 1-edit neighbors of "calle marquez": both have 10 (tie -> abstain), only one has 22 (unique -> recover).
			{ streetRaw: "CALLE MARQUES", number: "10", postcode: "28014", locality: "Madrid", lat: 40.412, lon: -3.694 },
			{ streetRaw: "CALLE MARQUED", number: "10", postcode: "28014", locality: "Madrid", lat: 40.413, lon: -3.695 },
			{ streetRaw: "CALLE MARQUES", number: "22", postcode: "28014", locality: "Madrid", lat: 40.4125, lon: -3.6945 },
		])

		expect(
			lookup.find({ street: "Calle de Cabstreros", number: "15", postcode: "28012", locality: "Madrid", bbox: null })
		).toMatchObject({
			lat: 40.409,
			matchedStreet: "calle cabestreros",
			streetMatch: "fuzzy-edit1",
			matchedNumber: "15",
			numberMatch: "written",
		})

		// House numbers are never fuzzy-matched: 75 doesn't match 15.
		expect(
			lookup.find({ street: "Calle de Cabstreros", number: "75", postcode: "28012", locality: "Madrid", bbox: null })
		).toBeNull()

		expect(
			lookup.find({ street: "CALLE CABESTREROS", number: "75", postcode: "28012", locality: "Madrid", bbox: null })
		).toBeNull()

		// Two edit-1 streets in the same scope both hold number 10: abstain.
		expect(
			lookup.find({ street: "Calle Marquez", number: "10", postcode: "28014", locality: "Madrid", bbox: null })
		).toBeNull()

		// Only one edit-1 street holds number 22: unique confirmation succeeds.
		expect(
			lookup.find({ street: "Calle Marquez", number: "22", postcode: "28014", locality: "Madrid", bbox: null })
		).toMatchObject({
			lat: 40.4125,
			matchedStreet: "calle marques",
			streetMatch: "fuzzy-edit1",
		})
	})

	it("continues answering exact queries on legacy databases built without street_scope_index", async () => {
		const legacy = await buildFixture(
			"ES",
			[
				{
					streetRaw: "CALLE CABESTREROS",
					number: "15",
					postcode: "28012",
					locality: "Madrid",
					lat: 40.409,
					lon: -3.702,
				},
			],
			{ withScopeIndex: false }
		)

		expect(
			legacy.find({ street: "CALLE CABESTREROS", number: "15", postcode: "28012", locality: "Madrid", bbox: null })
		).toMatchObject({
			lat: 40.409,
			matchedStreet: "calle cabestreros",
			streetMatch: "written",
		})

		expect(
			legacy.find({ street: "C. de los Cabestreros", number: "15", postcode: "28012", locality: "Madrid", bbox: null })
		).toBeNull()
	})

	it("matches a register street with a trailing parenthetical section disambiguator when exact canonical key misses", async () => {
		const lookup = await buildFixture("BE", [
			{
				streetRaw: "Rue de Dampremy (CH)",
				number: "4",
				postcode: "6000",
				locality: "Charleroi",
				lat: 50.4087,
				lon: 4.44237,
			},
		])

		expect(
			lookup.find({ street: "Rue de Dampremy", number: "4", postcode: "6000", locality: "Charleroi", bbox: null })
		).toMatchObject({
			lat: 50.4087,
			lon: 4.44237,
			matchedStreet: "rue de dampremy (ch)",
			streetMatch: "canonical-alias",
		})

		// Wrong house number still abstains.
		expect(
			lookup.find({ street: "Rue de Dampremy", number: "99", postcode: "6000", locality: "Charleroi", bbox: null })
		).toBeNull()
	})
})
