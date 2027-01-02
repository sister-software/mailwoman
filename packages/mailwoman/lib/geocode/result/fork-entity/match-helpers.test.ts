// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EMPTY_PLACE_FIELDS } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { applyTrailingLocalityVenueRescue, collapseSingleComplex } from "#geocode/result/fork-entity/match-helpers"
import type { POIExecutorLookup } from "#poi/executor"

function makeEmptyResult(
	overrides: Partial<{
		lat: number | null
		lon: number | null
		resolution_tier: string | null
		countryCode: string | null
		venue: string | null
		locality: string | null
		dependent_locality: string | null
	}> = {}
) {
	return {
		lat: null as number | null,
		lon: null as number | null,
		resolution_tier: null as string | null,
		countryCode: null as string | null,
		venue: null as string | null,
		locality: null as string | null,
		dependent_locality: null as string | null,
		entity: null as { name: string; categoryID: string | null; confidence: number; country: string } | null,
		admin_coherence: null,
		street: null,
		house_number: null,
		postcode: null,
		...overrides,
	}
}

describe("collapseSingleComplex", () => {
	it("collapses station sub-features spanning 270 m and prefers train_station over bicycle rental", () => {
		const hit = collapseSingleComplex([
			{
				name: "Mainz Hauptbahnhof",
				categoryID: "amenity:bicycle_rental",
				brandWikidata: null,
				latitude: 50.00074,
				longitude: 8.2595,
				country: "DE",
				confidence: 1,
				gersID: null,
				distanceM: null,
			},
			{
				name: "Mainz Hauptbahnhof",
				categoryID: "train_station",
				brandWikidata: null,
				latitude: 50.00112,
				longitude: 8.25866,
				country: "DE",
				confidence: 0.9,
				gersID: null,
				distanceM: null,
			},
			{
				name: "Mainz Hauptbahnhof",
				categoryID: "railway:stop",
				brandWikidata: null,
				latitude: 50.0029,
				longitude: 8.2571,
				country: "DE",
				confidence: 1,
				gersID: null,
				distanceM: null,
			},
		])

		expect(hit?.categoryID).toBe("train_station")
	})

	it("abstains when exact rows sit farther than 1 km apart or belong to commercial chains", () => {
		const distant = collapseSingleComplex([
			{
				name: "Central Station",
				categoryID: "train_station",
				brandWikidata: null,
				latitude: 50,
				longitude: 8,
				country: "DE",
				confidence: 1,
				gersID: null,
				distanceM: null,
			},
			{
				name: "Central Station",
				categoryID: "train_station",
				brandWikidata: null,
				latitude: 51,
				longitude: 8,
				country: "DE",
				confidence: 1,
				gersID: null,
				distanceM: null,
			},
		])

		expect(distant).toBeNull()

		const chain = collapseSingleComplex([
			{
				name: "Blue Bottle Coffee",
				categoryID: "cafe",
				brandWikidata: null,
				latitude: 37.78,
				longitude: -122.4,
				country: "US",
				confidence: 1,
				gersID: null,
				distanceM: null,
			},
			{
				name: "Blue Bottle Coffee",
				categoryID: "cafe",
				brandWikidata: null,
				latitude: 37.783,
				longitude: -122.4,
				country: "US",
				confidence: 1,
				gersID: null,
				distanceM: null,
			},
		])

		expect(chain).toBeNull()
	})
})

describe("applyTrailingLocalityVenueRescue", () => {
	it("matches hyphenated and connector-omitted global landmarks while rejecting reversed unit fragments", async () => {
		const airportLookup: POIExecutorLookup = {
			search: ({ name }) =>
				name === "Rouyn Noranda Airport"
					? [
							{
								name: "Rouyn-Noranda Airport",
								categoryID: "aeroway:aerodrome",
								brandWikidata: null,
								latitude: 48.2061,
								longitude: -78.8356,
								country: "CA",
								confidence: 1,
								gersID: null,
								distanceM: null,
							},
						]
					: name === "Floor 3"
						? [
								{
									name: "3 floor",
									categoryID: "cafe",
									brandWikidata: null,
									latitude: 25.2,
									longitude: 55.27,
									country: "AE",
									confidence: 1,
									gersID: null,
									distanceM: null,
								},
							]
						: [],
		}

		const airport = makeEmptyResult({ venue: "Rouyn Noranda Airport" })
		await applyTrailingLocalityVenueRescue(airport, "Rouyn Noranda Airport", [], { poiLookup: airportLookup })

		expect(airport.resolution_tier).toBe("venue")
		expect(airport.countryCode).toBe("CA")
		expect(airport.entity?.name).toBe("Rouyn-Noranda Airport")

		const unitFragment = makeEmptyResult({ venue: "Floor 3" })
		await applyTrailingLocalityVenueRescue(unitFragment, "Floor 3", [], { poiLookup: airportLookup })

		expect(unitFragment.lat).toBeNull()
		expect(unitFragment.entity).toBeNull()
	})

	it("strips French public-establishment prefixes and trailing acronyms on admin-tier venues", async () => {
		const seenQueries: string[] = []

		const lookup: POIExecutorLookup = {
			search: ({ name }) => {
				if (name) {
					seenQueries.push(name)
				}

				return name === "MUSÉE DU QUAI BRANLY"
					? [
							{
								name: "Musée du Quai Branly - Jacques-Chirac",
								categoryID: "tourism:museum",
								brandWikidata: null,
								latitude: 48.861,
								longitude: 2.2978,
								country: "FR",
								confidence: 1,
								gersID: null,
								distanceM: 2500,
							},
						]
					: []
			},
		}

		const result = makeEmptyResult({
			lat: 48.8587,
			lon: 2.3428,
			resolution_tier: "admin",
			countryCode: "FR",
			venue: "ÉTABLISSEMENT PUBLIC DU MUSÉE DU QUAI BRANLY (EPQBM)",
			locality: "Paris",
		})

		await applyTrailingLocalityVenueRescue(result, "ÉTABLISSEMENT PUBLIC DU MUSÉE DU QUAI BRANLY (EPQBM) PARIS", [], {
			poiLookup: lookup,
		})

		expect(seenQueries).toContain("MUSÉE DU QUAI BRANLY")
		expect(result.resolution_tier).toBe("venue")
		expect(result.entity?.name).toBe("Musée du Quai Branly - Jacques-Chirac")
	})

	it("guards a bare prominent city name duplicated into venue while allowing a fuzzy airport span", async () => {
		const lookup: POIExecutorLookup = {
			search: ({ name }) =>
				name === "Long Beach"
					? [
							{
								name: "Long Beach",
								categoryID: "hotel",
								brandWikidata: null,
								latitude: 33.77,
								longitude: -118.19,
								country: "US",
								confidence: 1,
								gersID: null,
								distanceM: 1200,
							},
						]
					: name === "Timmins/Victor M. Power"
						? [
								{
									name: "Timmins/Victor M. Power Airport",
									categoryID: "aeroway:aerodrome",
									brandWikidata: null,
									latitude: 48.5697,
									longitude: -81.3767,
									country: "CA",
									confidence: 1,
									gersID: null,
									distanceM: 11_000,
								},
							]
						: [],
		}

		const cityRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Long Beach",
				start: 0,
				end: 10,
				confidence: 0.9,
				lat: 33.79,
				lon: -118.12,
				children: [],
				metadata: { resolver_score: 5.5, resolver_name: "Long Beach" },
			},
		]

		const cityResult = makeEmptyResult({
			lat: 33.79,
			lon: -118.12,
			resolution_tier: "admin",
			countryCode: "US",
			venue: "Long Beach",
			locality: "Long Beach",
		})

		await applyTrailingLocalityVenueRescue(cityResult, "Long Beach", cityRoots, { poiLookup: lookup })
		expect(cityResult.resolution_tier).toBe("admin")
		expect(cityResult.entity).toBeNull()

		const airportRoots: AddressNode[] = [
			{
				tag: "locality",
				value: "Timmins/Victor M. Power",
				start: 0,
				end: 23,
				confidence: 0.9,
				lat: 48.47,
				lon: -81.33,
				children: [],
				metadata: { resolver_score: 4.6, resolver_name: "Timmins" },
			},
		]

		const airportResult = makeEmptyResult({
			lat: 48.47,
			lon: -81.33,
			resolution_tier: "admin",
			countryCode: "CA",
			venue: "Timmins/Victor M. Power",
			locality: "Timmins",
		})

		await applyTrailingLocalityVenueRescue(airportResult, "Timmins/Victor M. Power", airportRoots, {
			poiLookup: lookup,
		})

		expect(airportResult.resolution_tier).toBe("venue")
		expect(airportResult.entity?.name).toBe("Timmins/Victor M. Power Airport")
	})

	it("extracts a trailing locality suffix and resolves the venue inside its 30 km anchor", async () => {
		const lookup: POIExecutorLookup = {
			search: ({ name }) =>
				name?.toLowerCase().includes("delacroix")
					? [
							{
								name: "Musée Eugène Delacroix",
								categoryID: "tourism:museum",
								brandWikidata: null,
								latitude: 48.85445,
								longitude: 2.3356,
								country: "FR",
								confidence: 1,
								gersID: null,
								distanceM: 500,
							},
						]
					: [],
		}

		const result = makeEmptyResult({
			resolution_tier: "admin",
			venue: "Musee Eugene Delacroix Paris",
		})

		await applyTrailingLocalityVenueRescue(result, "MUSEE EUGENE DELACROIX PARIS", [], {
			poiLookup: lookup,
			resolver: {
				artifactCoverage: null,
				resolveTree: async (t) => t,
				findPlace: async ({ text }) =>
					text.toLowerCase() === "paris"
						? [
								{
									...EMPTY_PLACE_FIELDS,
									id: "101751119",
									name: "Paris",
									placetype: "locality",
									country: "FR",
									lat: 48.8587,
									lon: 2.3428,
									score: 6.3,
									exactMatch: true,
								},
							]
						: [],
			},
		})

		expect(result.resolution_tier).toBe("venue")
		expect(result.countryCode).toBe("FR")
		expect(result.lat).toBeCloseTo(48.85445, 4)
		expect(result.entity?.name).toBe("Musée Eugène Delacroix")
	})

	it("keeps a resolved dependent_locality neighborhood instead of overwriting it with a same-name POI", async () => {
		const lookup: POIExecutorLookup = {
			search: () => [
				{
					name: "Little Italy",
					categoryID: "restaurant",
					brandWikidata: null,
					latitude: 40.6982,
					longitude: -73.991,
					country: "US",
					confidence: 1,
					gersID: null,
					distanceM: 2200,
				},
			],
		}

		const result = makeEmptyResult({
			lat: 40.7185,
			lon: -73.997,
			resolution_tier: "admin",
			countryCode: "US",
			dependent_locality: "Little Italy",
			locality: "New York",
		})

		const resolvedRoots: AddressNode[] = [
			{
				tag: "dependent_locality",
				value: "Little Italy",
				start: 0,
				end: 12,
				confidence: 0.9,
				lat: 40.7185,
				lon: -73.997,
				children: [],
			},
		]

		await applyTrailingLocalityVenueRescue(result, "Little Italy, New York, NY", resolvedRoots, {
			poiLookup: lookup,
		})

		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBeCloseTo(40.7185, 4)
		expect(result.entity).toBeNull()
	})
})
