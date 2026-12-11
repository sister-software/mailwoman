// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { Ancestor } from "@mailwoman/core/resolver"
import { describe, expect, test } from "vitest"

import { geocodeSearchHits, OGCCollectionID, toISO19160Part4Elements } from "#index"

/**
 * A geocode result with every field the projection doesn't read left empty.
 */
function geocodeResult(fields: Partial<GeocodeResult> & Pick<GeocodeResult, "input">): GeocodeResult {
	return {
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: null,
		lon: null,
		resolution_tier: "admin",
		epistemic_status: "observed",
		derivation: null,
		entity: null,
		rooftop: null,
		coordinate_source: null,
		uncertainty_m: null,
		locality: null,
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: null,
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		...fields,
	}
}

// The fields below are the ones `mw geocode --json` printed for each input on 2026-11-20.
const AMSTERDAM = {
	name: "Amsterdam",
	tag: "locality",
	value: "Amsterdam",
	placetype: "locality",
	lat: 52.37243,
	lon: 4.89973,
	countryCode: "NL",
	placeID: "wof:101751893",
	score: 5.92097073042671,
}

const CAMDEN_NJ = {
	name: "Camden",
	tag: "locality",
	value: "Camden",
	placetype: "locality",
	lat: 39.936906,
	lon: -75.11261,
	countryCode: "US",
	placeID: "wof:85975673",
	score: 4.8518757089073725,
}

describe("geocodeSearchHits", () => {
	test("an address-point answer is an address with no measured score, followed by its locality", () => {
		const hits = geocodeSearchHits(
			geocodeResult({
				input: "Dam 1, 1012JS Amsterdam",
				lat: 52.3732926,
				lon: 4.8937175,
				resolution_tier: "address_point",
				house_number: "1",
				street: "Dam",
				postcode: "1012JS",
				locality: "Amsterdam",
				countryCode: "NL",
				rooftop: { localityNorm: "amsterdam", postcode: "1012JS" },
				hierarchy: [{ ...AMSTERDAM, in_winner_lineage: true }],
				candidates: [AMSTERDAM],
			})
		)

		expect(hits).toEqual([
			{
				collectionID: OGCCollectionID.Addresses,
				kind: "address",
				lon: 4.8937175,
				lat: 52.3732926,
				displayName: "Dam 1, 1012JS Amsterdam, Netherlands",
				score: null,
				scoreUnmeasured: "unrecorded",
				components: {
					house_number: "1",
					street: "Dam",
					locality: "Amsterdam",
					postcode: "1012JS",
					country_code: "NL",
				},
			},
			{
				collectionID: OGCCollectionID.Places,
				kind: "address",
				lon: 4.89973,
				lat: 52.37243,
				displayName: "Amsterdam, Netherlands",
				score: 5.92097073042671,
				placeID: "wof:101751893",
				placetype: "locality",
			},
		])
	})

	test("projects rooftop sourceRecordID and externalIDs onto house-grade address hits", () => {
		const hits = geocodeSearchHits(
			geocodeResult({
				input: "Flat 2, 42 Fictional Way, Testminster, SW1A 9ZZ",
				lat: 51.50122,
				lon: -0.14122,
				resolution_tier: "address_point",
				house_number: "42",
				street: "Fictional Way",
				unit: "Flat 2",
				postcode: "SW1A 9ZZ",
				locality: "Testminster",
				countryCode: "GB",
				rooftop: {
					localityNorm: "testminster",
					postcode: "SW1A 9ZZ",
					sourceRecordID: "100099900002",
					externalIDs: { uprn: "100099900002", usrn: "99000421", toid: "osgb1000009990002" },
				},
			})
		)

		expect(hits[0]).toMatchObject({
			collectionID: OGCCollectionID.Addresses,
			lon: -0.14122,
			lat: 51.50122,
			sourceRecordID: "100099900002",
			externalIDs: { uprn: "100099900002", usrn: "99000421", toid: "osgb1000009990002" },
		})
	})

	test("projects OS Places API provenance alongside local permissive and ODbL-1.0 features", () => {
		const osAttribution = "Contains OS data © Crown copyright and database right (OS Places API)"

		const osHits = geocodeSearchHits(
			geocodeResult({
				input: "42 Fictional Meadow Close, Exampleton, EX1 1AA",
				lat: 50.7184,
				lon: -3.5339,
				resolution_tier: "address_point",
				epistemic_status: "designated",
				house_number: "42",
				street: "Fictional Meadow Close",
				postcode: "EX1 1AA",
				locality: "Exampleton",
				countryCode: "GB",
				rooftop: {
					localityNorm: "exampleton",
					postcode: "EX1 1AA",
					sourceRecordID: "100099900001",
					externalIDs: {
						uprn: "100099900001",
						udprn: "99900001",
						usrn: "99900001",
						toid: "osgb1000000999001",
					},
				},
				coordinate_source: { source: "OS Places API (DPA)", release: "112" },
				authoritative: {
					provider: "OS Places API",
					status: "matched",
					matches: null,
					attribution: osAttribution,
					license: "LicenseRef-OrdnanceSurvey-Customer",
					retrieved_at: "2026-12-09T10:30:00Z",
					dataset_version: "112",
					error: null,
				},
			})
		)

		expect(osHits[0]).toMatchObject({
			collectionID: OGCCollectionID.Addresses,
			sourceRecordID: "100099900001",
			externalIDs: {
				uprn: "100099900001",
				udprn: "99900001",
				usrn: "99900001",
				toid: "osgb1000000999001",
			},
			source: "OS Places API (DPA)",
			license: "LicenseRef-OrdnanceSurvey-Customer",
			attribution: osAttribution,
		})

		const osmHits = geocodeSearchHits(
			geocodeResult({
				input: "10 Rue de Rivoli, 75004 Paris",
				lat: 48.8566,
				lon: 2.3522,
				resolution_tier: "address_point",
				house_number: "10",
				street: "Rue de Rivoli",
				postcode: "75004",
				locality: "Paris",
				countryCode: "FR",
				coordinate_source: { source: "openstreetmap:fr", release: "2026-11-01" },
				authoritative: {
					provider: "OS Places API",
					status: "transport_error",
					matches: null,
					attribution: osAttribution,
					license: "LicenseRef-OrdnanceSurvey-Customer",
					retrieved_at: "2026-12-09T10:30:00Z",
					dataset_version: null,
					error: "503 Service Unavailable",
				},
			})
		)

		expect(osmHits[0]).toMatchObject({
			collectionID: OGCCollectionID.Addresses,
			source: "openstreetmap:fr",
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright",
		})
	})

	test("a place answer takes its candidate's score, and a second place at the same coordinate stays a match", () => {
		const localadmin = { ...CAMDEN_NJ, placetype: "localadmin", placeID: "wof:404477989" }
		const postcode = { ...CAMDEN_NJ, placetype: "postalcode", placeID: "wof:1", lat: 1, lon: 1, score: null }

		const hits = geocodeSearchHits(
			geocodeResult({
				input: "Camden",
				lat: CAMDEN_NJ.lat,
				lon: CAMDEN_NJ.lon,
				locality: "Camden",
				countryCode: "US",
				hierarchy: [{ ...CAMDEN_NJ, in_winner_lineage: true }],
				candidates: [
					CAMDEN_NJ,
					localadmin,
					{ ...postcode, scoreUnmeasured: "population_unrecorded" },
					{ ...AMSTERDAM, tag: "region" },
				],
			})
		)

		expect(
			hits.map(({ collectionID, placeID, placetype, score, scoreUnmeasured }) => ({
				collectionID,
				placeID,
				placetype,
				score,
				scoreUnmeasured,
			}))
		).toEqual([
			{
				collectionID: "places",
				placeID: "wof:85975673",
				placetype: "locality",
				score: CAMDEN_NJ.score,
				scoreUnmeasured: undefined,
			},
			{
				collectionID: "places",
				placeID: "wof:404477989",
				placetype: "localadmin",
				score: CAMDEN_NJ.score,
				scoreUnmeasured: undefined,
			},
			{
				collectionID: "postcodes",
				placeID: "wof:1",
				placetype: "postalcode",
				score: null,
				scoreUnmeasured: "population_unrecorded",
			},
		])
	})

	test("two places sharing a name and country are labeled with the regions the gazetteer records", () => {
		const camdenAR = {
			...CAMDEN_NJ,
			placeID: "wof:85921237",
			lat: 33.567931,
			lon: -92.839659,
			score: 4.0071501053666845,
		}

		// The lineages `candidate_ancestor` records for each place in the 2026-11-19 candidate gazetteer.
		// Camden, New Jersey sits in a localadmin and a county whose gazetteer name is also Camden.
		const ancestries: Record<number, Ancestor[]> = {
			85_975_673: [
				{ id: 1, placetype: "localadmin", name: "Camden" },
				{ id: 2, placetype: "county", name: "Camden" },
				{ id: 3, placetype: "region", name: "New Jersey" },
				{ id: 4, placetype: "country", name: "United States" },
			],
			85_921_237: [
				{ id: 5, placetype: "county", name: "Ouachita" },
				{ id: 6, placetype: "region", name: "Arkansas" },
				{ id: 4, placetype: "country", name: "United States" },
			],
		}

		const hits = geocodeSearchHits(
			geocodeResult({
				input: "Camden",
				lat: CAMDEN_NJ.lat,
				lon: CAMDEN_NJ.lon,
				countryCode: "US",
				hierarchy: [{ ...CAMDEN_NJ, in_winner_lineage: true }],
				candidates: [CAMDEN_NJ, camdenAR],
			}),
			(wofID) => ancestries[wofID] ?? []
		)

		expect(hits.map((hit) => hit.displayName)).toEqual([
			"Camden, New Jersey, United States",
			"Camden, Ouachita, Arkansas, United States",
		])
	})

	test("a place without a WOF place ID, or without a recorded ancestry, keeps its name and country", () => {
		const unidentified = { ...CAMDEN_NJ, placeID: null, lat: 1, lon: 1 }
		const unrecorded = { ...CAMDEN_NJ, placeID: "wof:404475697", lat: 2, lon: 2 }
		const looked: number[] = []

		const hits = geocodeSearchHits(
			geocodeResult({ input: "Camden", candidates: [unidentified, unrecorded] }),
			(wofID) => {
				looked.push(wofID)

				return []
			}
		)

		expect(hits.map(({ displayName, placeID }) => ({ displayName, placeID }))).toEqual([
			{ displayName: "Camden, United States", placeID: undefined },
			{ displayName: "Camden, United States", placeID: "wof:404475697" },
		])

		expect(looked).toEqual([404_475_697])
	})

	test("a postcode without a recorded ancestry is labeled with its own country, whichever code it records (#3164)", () => {
		// `/search?q=75008` on the 2026-11-19 gazetteer: the Estonian postcode was labeled "75008", without its country.
		const postcode = (placeID: string, countryCode: string, lat: number, lon: number) => ({
			name: "75008",
			tag: "postcode",
			value: "75008",
			placetype: "postalcode",
			lat,
			lon,
			countryCode,
			placeID,
			score: null,
			scoreUnmeasured: "population_unrecorded" as const,
		})

		const hits = geocodeSearchHits(
			geocodeResult({
				input: "75008",
				candidates: [
					postcode("wof:9500000088047", "EE", 59.1094, 25.4043),
					postcode("wof:421307191", "FR", 48.872527, 2.312582),
					postcode("wof:9500000042424", "SE", 59.8585, 17.6454),
				],
			}),
			() => []
		)

		expect(hits.map(({ displayName }) => displayName)).toEqual(["75008, Estonia", "75008, France", "75008, Sweden"])
	})

	test("omits secondary ancestors from place labels for multi-county localities (#2128)", () => {
		const whiteHouse = {
			...CAMDEN_NJ,
			name: "White House",
			placeID: "wof:101722987",
			lat: 36.4676,
			lon: -86.6686,
		}

		const hits = geocodeSearchHits(
			geocodeResult({
				input: "White House, TN",
				lat: whiteHouse.lat,
				lon: whiteHouse.lon,
				countryCode: "US",
				hierarchy: [{ ...whiteHouse, in_winner_lineage: true }],
				candidates: [whiteHouse],
			}),
			() => [
				{ id: 102_086_381, placetype: "county", name: "Robertson", isPrimary: true },
				{ id: 102_086_357, placetype: "county", name: "Sumner", isPrimary: false },
				{ id: 85_688_701, placetype: "region", name: "Tennessee" },
				{ id: 85_633_793, placetype: "country", name: "United States" },
			]
		)

		expect(hits.map((hit) => hit.displayName)).toEqual(["White House, Robertson, Tennessee, United States"])
	})

	test("a standalone DIGIPIN answer projects into the digipin collection", () => {
		const hits = geocodeSearchHits(
			geocodeResult({
				input: "39J-49L-L8T4",
				lat: 28.622788,
				lon: 77.213033,
				resolution_tier: "digipin",
				epistemic_status: "derived",
				uncertainty_m: 3,
			})
		)

		expect(hits).toEqual([
			{
				collectionID: OGCCollectionID.DIGIPIN,
				kind: "grid_reference",
				lon: 77.213033,
				lat: 28.622788,
				displayName: "39J-49L-L8T4",
				score: null,
				scoreUnmeasured: "unrecorded",
			},
		])
	})

	test("a standalone Spatial ID answer projects into spatial-id with altitude and vertical bounds", () => {
		const hits = geocodeSearchHits(
			geocodeResult({
				input: "20/118/928360/414053",
				lat: 35.3606,
				lon: 138.7274,
				altitude_m: 3792,
				altitude_bounds_m: [3776, 3808],
				resolution_tier: "spatial_id",
				epistemic_status: "derived",
				uncertainty_m: 23,
			})
		)

		expect(hits).toEqual([
			{
				collectionID: OGCCollectionID.SpatialID,
				kind: "grid_reference",
				lon: 138.7274,
				lat: 35.3606,
				altitudeM: 3792,
				altitudeBoundsM: [3776, 3808],
				displayName: "20/118/928360/414053",
				score: null,
				scoreUnmeasured: "unrecorded",
			},
		])
	})

	test("a result without a coordinate or candidates has no match", () => {
		expect(geocodeSearchHits(geocodeResult({ input: "zzzz" }))).toEqual([])
	})

	test("projects placement, source_snapshot_date, and opt-in positions onto address and street hits when present", () => {
		const positions = [
			{
				lat: 48.85661,
				lon: 2.35221,
				placement: "entrance" as const,
				rawPlacement: "entrée",
				source: "ban:fr",
				authority: "ign.fr",
				unit: null,
				distanceM: 5,
				chosen: true,
			},
			{
				lat: 48.8567,
				lon: 2.3523,
				placement: "rooftop" as const,
				rawPlacement: "bâtiment",
				source: "ban:fr",
				authority: "ign.fr",
				unit: null,
				distanceM: 9,
				chosen: false,
			},
		]

		const addressHits = geocodeSearchHits(
			geocodeResult({
				input: "10 Rue de Rivoli, 75004 Paris",
				lat: 48.85661,
				lon: 2.35221,
				resolution_tier: "address_point",
				house_number: "10",
				street: "Rue de Rivoli",
				postcode: "75004",
				locality: "Paris",
				countryCode: "FR",
				placement: "entrance",
				positions,
				rooftop: { localityNorm: "paris", postcode: "75004", placement: "entrance" },
				coordinate_source: { source: "ban:fr", release: "2026-12-01", source_snapshot_date: "2026-11-15" },
			})
		)

		expect(addressHits[0]).toMatchObject({
			collectionID: OGCCollectionID.Addresses,
			placement: "entrance",
			source: "ban:fr",
			sourceSnapshotDate: "2026-11-15",
			positions,
		})

		const streetHits = geocodeSearchHits(
			geocodeResult({
				input: "Rue de Rivoli, 75004 Paris",
				lat: 48.8566,
				lon: 2.3522,
				resolution_tier: "street",
				street: "Rue de Rivoli",
				postcode: "75004",
				locality: "Paris",
				countryCode: "FR",
				coordinate_source: { source: "ign:bdtopo", release: "2026-12-01", source_snapshot_date: "2026-10-01" },
			})
		)

		expect(streetHits[0]).toMatchObject({
			collectionID: OGCCollectionID.Streets,
			source: "ign:bdtopo",
			sourceSnapshotDate: "2026-10-01",
		})

		expect(streetHits[0]?.placement).toBeUndefined()
		expect(streetHits[0]?.positions).toBeUndefined()

		// Unrecorded placement and source_snapshot_date stay omitted.
		const unrecordedHits = geocodeSearchHits(
			geocodeResult({
				input: "Dam 1, 1012JS Amsterdam",
				lat: 52.3732926,
				lon: 4.8937175,
				resolution_tier: "address_point",
				house_number: "1",
				street: "Dam",
				postcode: "1012JS",
				locality: "Amsterdam",
				countryCode: "NL",
				coordinate_source: { source: "bag:nl", release: "2026-11-01" },
			})
		)

		expect(unrecordedHits[0]?.placement).toBeUndefined()
		expect(unrecordedHits[0]?.sourceSnapshotDate).toBeUndefined()
		expect(unrecordedHits[0]?.positions).toBeUndefined()
	})

	test("projects venue-tier results into the venues collection with structured components and provenance", () => {
		const hits = geocodeSearchHits(
			geocodeResult({
				input: "Tate Modern, London",
				lat: 51.5076,
				lon: -0.0994,
				resolution_tier: "venue",
				venue: "Tate Modern",
				locality: "London",
				countryCode: "GB",
				entity: {
					name: "Tate Modern",
					categoryID: "museum",
					confidence: 0.98,
					country: "GB",
				},
				coordinate_source: {
					source: "overture:places",
					release: "2026-11-18",
					source_snapshot_date: "2026-11-18",
				},
				hierarchy: [
					{
						tag: "locality",
						value: "London",
						name: "London",
						lat: 51.5072,
						lon: -0.1276,
						placeID: "wof:101750367",
						in_winner_lineage: true,
					},
				],
			})
		)

		expect(hits).toEqual([
			{
				collectionID: OGCCollectionID.Venues,
				kind: "address",
				lon: -0.0994,
				lat: 51.5076,
				displayName: "Tate Modern, London, United Kingdom",
				score: null,
				scoreUnmeasured: "unrecorded",
				source: "overture:places",
				sourceSnapshotDate: "2026-11-18",
				components: {
					venue: "Tate Modern",
					locality: "London",
					country_code: "GB",
				},
			},
		])
	})

	test("projects ISO 19160-1 structured components without fabricating absent fields", () => {
		const rich = geocodeSearchHits(
			geocodeResult({
				input: "Blue Heron Clinic, Building A, Flat 2, 42 Fictional Way, Soho, Westminster, London, SW1A 9ZZ",
				lat: 51.50122,
				lon: -0.14122,
				resolution_tier: "address_point",
				house_number: "42",
				street: "Fictional Way",
				unit: "Flat 2",
				venue: "Blue Heron Clinic",
				dependent_locality: "Soho",
				locality: "London",
				region: "England",
				postcode: "SW1A 9ZZ",
				countryCode: "GB",
				components: {
					building_name: "Building A",
					subregion: "Westminster",
				},
			})
		)

		expect(rich[0]?.components).toEqual({
			house_number: "42",
			street: "Fictional Way",
			unit: "Flat 2",
			building_name: "Building A",
			venue: "Blue Heron Clinic",
			dependent_locality: "Soho",
			locality: "London",
			subregion: "Westminster",
			region: "England",
			postcode: "SW1A 9ZZ",
			country_code: "GB",
		})

		// Hybrid Plus Code retains local suffixes on structured components.
		// Bare DIGIPIN omits components.
		const hybridPlusCode = geocodeSearchHits(
			geocodeResult({
				input: "89XJ+8MM House 2B, Many Farms, AZ",
				lat: 36.3483125,
				lon: -109.6183125,
				resolution_tier: "plus_code",
				unit: "House 2B",
				locality: "Many Farms",
				region: "Arizona",
				countryCode: "US",
			})
		)

		expect(hybridPlusCode[0]?.components).toEqual({
			unit: "House 2B",
			locality: "Many Farms",
			region: "Arizona",
			country_code: "US",
		})

		const barePlusCode = geocodeSearchHits(
			geocodeResult({
				input: "8FVC9G8F+6X",
				lat: 47.3655625,
				lon: 8.5249375,
				resolution_tier: "plus_code",
			})
		)

		expect(barePlusCode[0]?.components).toBeUndefined()
	})

	test("emits optional ISO 19160-4 / UPU S42 U40.* elements only when includeISO19160Part4 is true", () => {
		const ukResult = geocodeResult({
			input: "Flat 2, 42 Fictional Way, Testminster, SW1A 9ZZ",
			lat: 51.50122,
			lon: -0.14122,
			resolution_tier: "address_point",
			house_number: "42",
			street: "Fictional Way",
			unit: "Flat 2",
			postcode: "SW1A 9ZZ",
			locality: "Testminster",
			countryCode: "GB",
		})

		const defaultHits = geocodeSearchHits(ukResult)

		expect(defaultHits[0]?.iso19160Part4).toBeUndefined()

		const s42Hits = geocodeSearchHits(ukResult, undefined, { includeISO19160Part4: true })

		expect(s42Hits[0]?.iso19160Part4).toEqual({
			"U40.24.00.00": "42",
			"U40.21.00.00": "Fictional Way",
			"U40.32.00.00": "Flat 2",
			"U40.16.00.00": "Testminster",
			"U40.13.00.00": "SW1A 9ZZ",
			"U40.41.00.00": "GB",
		})

		// Applies per-country semantic overrides.
		// UG swaps locality -> U40.15.00.00 and dependent_locality -> U40.16.00.00.
		const ugHits = geocodeSearchHits(
			geocodeResult({
				input: "22 Kampala Road, Nabbingo Village, Kampala 10000",
				lat: 0.3136,
				lon: 32.5811,
				resolution_tier: "address_point",
				house_number: "22",
				street: "Kampala Road",
				dependent_locality: "Nabbingo Village",
				locality: "Kampala",
				postcode: "10000",
				countryCode: "UG",
			}),
			undefined,
			{ includeISO19160Part4: true }
		)

		expect(ugHits[0]?.iso19160Part4).toEqual({
			"U40.24.00.00": "22",
			"U40.21.00.00": "Kampala Road",
			"U40.15.00.00": "Kampala",
			"U40.16.00.00": "Nabbingo Village",
			"U40.13.00.00": "10000",
			"U40.41.00.00": "UG",
		})

		// Bare grid references have no components, so iso19160Part4 stays undefined.
		const bareGrid = geocodeSearchHits(
			geocodeResult({
				input: "39J-49L-L8T4",
				lat: 28.622788,
				lon: 77.213033,
				resolution_tier: "digipin",
			}),
			undefined,
			{ includeISO19160Part4: true }
		)

		expect(bareGrid[0]?.iso19160Part4).toBeUndefined()
	})
})

describe("toISO19160Part4Elements", () => {
	test("maps OGCSearchComponents to UPU S42 U40.* codes with country overrides and returns undefined when empty", () => {
		expect(toISO19160Part4Elements({})).toBeUndefined()

		expect(
			toISO19160Part4Elements({
				house_number: "4211",
				street: "Stavbařů",
				locality: "PRAHA 916",
				dependent_locality: "Roprachtice",
				postcode: "190 16",
				country_code: "CZ",
			})
		).toEqual({
			"U40.24.00.00": "4211",
			"U40.21.00.00": "Stavbařů",
			"U40.35.00.00": "PRAHA 916",
			"U40.16.00.00": "Roprachtice",
			"U40.13.00.00": "190 16",
			"U40.41.00.00": "CZ",
		})

		expect(
			toISO19160Part4Elements(
				{
					region: "Grand Cayman",
					postcode: "KY1-1104",
				},
				{ country: "KY" }
			)
		).toEqual({
			"U40.16.00.00": "Grand Cayman",
			"U40.13.00.00": "KY1-1104",
		})
	})
})
