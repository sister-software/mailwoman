// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { WORK_BUDGET_NODE_DEFAULT, WORK_BUDGET_WORKER_DEFAULT, WorkBudgetTracker } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { sleep } from "@mailwoman/platform-node/utils/sleep"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { buildAddressLayer } from "#address/keys/build"
import { localAddressStatementRunner } from "#address/keys/local-runner"
import {
	AddressKeyLevel,
	AddressKeyLookup,
	type AddressStatementRunner,
	createMeteredStatementRunner,
} from "#address/keys/lookup"
import { probeCorroboratedEdit1Postcode } from "#address/keys/lookup/probes"
import { type AliasScopeTarget, confirmUniqueCandidateInScope } from "#address/keys/lookup/recovery"
import {
	ADDRESS_SCOPED_KEY_TABLES,
	type AddressLookupDatabase,
	createAddressPlaceKeyTable,
	createAddressRegionKeyTable,
	createAddressScopedKeyTable,
} from "#address/keys/schema"
import { AddressNameForm, type AddressRecord } from "#address/record"
import { FUZZY_SCOPE_ROW_LIMIT, PIGEONHOLE_RANGE_ROW_CAP } from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
	normalizeStreetForKeyLocale,
} from "#labels/street/normalize"

function record(
	number: string,
	streetRaw: string,
	postcode: string | null,
	locality: string,
	lat: number
): AddressRecord {
	const streetKey = normalizeStreetForKey(streetRaw)

	const name = (level: "locality" | "subregion", form: AddressNameForm, value: string) => ({
		level,
		form,
		value,
		key: normalizeLocalityForKey(value),
	})

	return {
		source: "usgov-nad",
		sourceRecordID: `nad-${number}-${lat}`,
		country: "US",
		subdivision: "US-WI",
		number,
		unit: null,
		streetRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names: [
			name("subregion", AddressNameForm.Written, "Milwaukee"),
			name("locality", AddressNameForm.Written, locality),
		],
		adminCode: null,
		lat,
		lon: -87.9,
		placement: null,
		authority: null,
	}
}

async function* stream(records: AddressRecord[]) {
	yield* records
}

async function lookupOver(records: AddressRecord[]) {
	const dir = await temporaryDirectory("address-lookup-")

	await buildAddressLayer({
		records: stream(records),
		sources: new Map([["usgov-nad", { license: "public-domain", authority: null }]]),
		manifest: {
			name: "addresses-us-wi",
			version: "test",
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "fixture",
			sourceVintage: "test",
			buildCmd: "vitest",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: "2026-11-07T00:00:00Z",
		},
		lookupPath: dir.path("lookup.db"),
		detailPath: dir.path("detail.db"),
	})

	const db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })

	return { dir, db, lookup: new AddressKeyLookup(localAddressStatementRunner(db), { country: "US" }) }
}

describe("AddressKeyLookup", () => {
	it("answers at the most precise level the parse states, and falls back level by level", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("3200", "N Downer Ave", "53211", "Milwaukee", 43.07),
			record("6840", "Blanchard St", null, "Wauwatosa", 43.05),
		])

		await using _dir = dir
		using _db = db

		expect(await lookup.find({ street: "North Downer Avenue", number: "3200", postcode: "53211-3333" })).toMatchObject({
			level: "postcode",
			hits: [{ lat: 43.07 }],
			matchedNumber: "3200",
			numberMatch: "written",
		})

		// A wrong postcode falls to the stated locality, and an unknown locality to the county.
		expect(
			await lookup.find({
				street: "Blanchard Street",
				number: "6840",
				postcode: "53213",
				localities: ["Milwaukee", "Wauwatosa"],
			})
		).toMatchObject({ level: "locality", hits: [{ lat: 43.05 }] })

		expect(
			await lookup.find({ street: "Blanchard St", number: "6840", localities: ["Milwaukee"], subregion: "Milwaukee" })
		).toMatchObject({ level: "subregion" })

		expect(await lookup.find({ street: "Blanchard St", number: "6840" })).toMatchObject({ level: "region" })
		expect(await lookup.find({ street: "Blanchard St", number: "9999" })).toBeNull()
		expect(await lookup.find({ street: "", number: "6840" })).toBeNull()
	})

	it("finds a grid number written without its spacing, and a street written with another type spelling", async () => {
		// Adapters store a number lower-cased, as `nadAddressRecord` does.
		const { dir, db, lookup } = await lookupOver([record("n 3971", "Sunny Slope Ave", "53011", "Cascade", 43.6)])

		await using _dir = dir
		using _db = db

		expect(await lookup.find({ street: "Sunny Slope Avenue", number: "N3971", postcode: "53011" })).toMatchObject({
			level: "postcode",
			matchedNumber: "n 3971",
			numberMatch: "respelled",
		})
	})

	it("records base-number provenance when a suffixed query falls back to the stored base number", async () => {
		const { dir, db, lookup } = await lookupOver([record("10", "Main St", "53001", "Adell", 43.6)])

		await using _dir = dir
		using _db = db

		expect(await lookup.find({ street: "Main St", number: "10A", postcode: "53001" })).toMatchObject({
			level: "postcode",
			matchedNumber: "10",
			numberMatch: "base",
		})
	})

	it("folds a United States street that opens with a French type word the way its builder did", async () => {
		// Louisiana's layer holds `PROMENADE BLVD` under `promenade boulevard` and `AVE A` under `ave a`.
		const { dir, db, lookup } = await lookupOver([
			record("10000", "PROMENADE BLVD", "70810", "Baton Rouge", 30.4),
			record("204", "AVE A", "70072", "Marrero", 29.9),
		])

		await using _dir = dir
		using _db = db

		expect(await lookup.find({ street: "Promenade Blvd", number: "10000", postcode: "70810" })).toMatchObject({
			hits: [{ lat: 30.4 }],
		})

		expect(await lookup.find({ street: "Ave A", number: "204", postcode: "70072" })).toMatchObject({
			hits: [{ lat: 29.9 }],
		})
	})

	it("returns every namesake row under one key, up to the row cap", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("10", "Main St", "53001", "Adell", 43.6),
			record("10", "Main St", "53002", "Allenton", 43.4),
			record("10", "Main St", "53003", "Ashippun", 43.2),
		])

		await using _dir = dir
		using _db = db

		const answer = await lookup.find({ street: "Main St", number: "10" })

		expect(answer?.level).toBe("region")
		expect(answer?.hits.map((hit) => hit.lat).toSorted()).toEqual([43.2, 43.4, 43.6])
	})

	it("recovers canonical-alias and scoped 1-edit street typos via street_alias tables and abstains on ties", async () => {
		const esLocale = streetLocaleForCountry("ES")

		const esRecord = (
			number: string,
			streetRaw: string,
			postcode: string | null,
			locality: string,
			lat: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKeyLocale(streetRaw, esLocale)

			return {
				source: "overture:es",
				sourceRecordID: `es-${streetRaw}-${number}-${lat}`,
				country: "ES",
				subdivision: "ES-MD",
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: locality,
						key: normalizeLocalityForKey(locality),
					},
				],
				adminCode: null,
				lat,
				lon: -3.7,
				placement: null,
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("address-lookup-es-")

		await buildAddressLayer({
			records: stream([
				esRecord("130", "CALLE BARCELONA", "08001", "Barcelona", 41.38),
				esRecord("15", "CALLE CABESTREROS", "28012", "Madrid", 40.409),
				esRecord("10", "CALLE MARQUES", "28014", "Madrid", 40.412),
				esRecord("10", "CALLE MARQUED", "28014", "Madrid", 40.413),
			]),
			sources: new Map([["overture:es", { license: "CC-BY-4.0", authority: null }]]),
			manifest: {
				name: "addresses-es",
				version: "test",
				tier: LayerTier.Shipped,
				license: "CC-BY-4.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-01T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "ES" })

		expect(
			await lookup.find({ street: "Carrer de Barcelona", number: "130", postcode: "08001", localities: ["Barcelona"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 41.38 }],
			matchedStreet: "calle barcelona",
			streetMatch: "canonical-alias",
		})

		expect(
			await lookup.find({ street: "Calle de Cabstreros", number: "15", postcode: "28012", localities: ["Madrid"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 40.409 }],
			matchedStreet: "calle cabestreros",
			streetMatch: "fuzzy-edit1",
		})

		// Tie on two edit-1 streets with the same house number abstains.
		expect(
			await lookup.find({ street: "Calle Marquez", number: "10", postcode: "28014", localities: ["Madrid"] })
		).toBeNull()

		// House numbers never fuzzy-match.
		expect(
			await lookup.find({ street: "Calle de Cabstreros", number: "75", postcode: "28012", localities: ["Madrid"] })
		).toBeNull()
	})

	it("probes key_place by Who's On First id after locality forms and before subregion", async () => {
		using db = DatabaseClient.temp<AddressLookupDatabase>()

		for (const table of ADDRESS_SCOPED_KEY_TABLES) {
			await createAddressScopedKeyTable(db, table)
		}

		await createAddressPlaceKeyTable(db)
		await createAddressRegionKeyTable(db)

		db.prepare(
			"INSERT INTO key_place (wof_id, street, number, address_id, lat, lon, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
		).run(101_731_535, "north downer avenue", "50", 99, 43.075, -87.88, 1)

		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "US" })

		expect(
			await lookup.find({
				street: "N Downer Ave",
				number: "50",
				localities: ["Unmatched Neighborhood"],
				placeIDs: [101_731_535],
			})
		).toMatchObject({
			level: "place",
			hits: [{ addressID: 99, lat: 43.075, lon: -87.88 }],
		})
	})

	it("probes street_place by Who's On First id when postcode is absent and stays compatible when street_place is missing", async () => {
		const { dir, db, lookup } = await lookupOver([
			{
				...record("10", "Main St", null, "Unlisted", 43.07),
				names: [],
				placeIDs: [101_731_535],
			},
			{
				...record("20", "Main St", null, "Unlisted", 43.072),
				names: [],
				placeIDs: [101_731_535],
			},
		])

		await using _dir = dir
		using _db = db

		const hit = await lookup.findStreet({ street: "Main Street", placeIDs: [101_731_535] })

		expect(hit).toMatchObject({
			level: "place",
			points: 2,
			matchedStreet: "main street",
		})

		expect(hit?.lat).toBeCloseTo(43.071, 5)

		// A stated postcode that misses street_postcode falls through to street_place with postcodeUnfollowed.
		expect(await lookup.findStreet({ street: "Main St", postcode: "99999", placeIDs: [101_731_535] })).toMatchObject({
			level: "place",
			points: 2,
			matchedStreet: "main street",
			postcodeUnfollowed: true,
		})

		// A legacy database without street_place answers null without throwing.
		using legacy = DatabaseClient.temp<AddressLookupDatabase>()

		for (const table of ADDRESS_SCOPED_KEY_TABLES) {
			await createAddressScopedKeyTable(legacy, table)
		}

		await createAddressPlaceKeyTable(legacy)
		await createAddressRegionKeyTable(legacy)

		const legacyLookup = new AddressKeyLookup(localAddressStatementRunner(legacy), { country: "US" })

		expect(await legacyLookup.findStreet({ street: "Main St", placeIDs: [101_731_535] })).toBeNull()
	})

	it("recovers a displaced single-letter house-number suffix prefixed to the street only when confirmed in scope", async () => {
		const deLocale = streetLocaleForCountry("DE")

		const deRecord = (number: string, streetRaw: string, postcode: string, lat: number): AddressRecord => {
			const streetKey = normalizeStreetForKeyLocale(streetRaw, deLocale)

			return {
				source: "openstreetmap:de",
				sourceRecordID: `${postcode}-${streetRaw}-${number}`,
				country: "DE",
				subdivision: null,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "Berlin",
						key: normalizeLocalityForKey("Berlin"),
					},
				],
				adminCode: null,
				lat,
				lon: 13.5852,
				placement: "rooftop",
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("address-lookup-de-prefix-")

		await buildAddressLayer({
			records: stream([
				deRecord("78", "Finkeldeweg", "12557", 52.4315),
				deRecord("78c", "Finkeldeweg", "12557", 52.43161),
				deRecord("10b", "Westfalenring", "12207", 52.40957),
			]),
			sources: new Map([["openstreetmap:de", { license: "ODbL-1.0", authority: null }]]),
			manifest: {
				name: "addresses-de",
				version: "test",
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-01T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "DE" })

		expect(
			await lookup.find({ street: "C Finkeldeweg", number: "78", postcode: "12557", localities: ["Berlin"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 52.43161 }],
			matchedNumber: "78c",
			numberMatch: "respelled",
			matchedStreet: "finkeldeweg",
			streetMatch: "respelled",
		})

		expect(
			await lookup.find({ street: "B Westfalenring", number: "10", postcode: "12207", localities: ["Berlin"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 52.40957 }],
			matchedNumber: "10b",
		})

		// When the suffixed house number doesn't exist, do not drop the letter to match bare `78`.
		expect(
			await lookup.find({ street: "D Finkeldeweg", number: "78", postcode: "12557", localities: ["Berlin"] })
		).toBeNull()
	})

	it("recovers spaced leading-letter suffixes in key_place and house-prefixed numbers strictly in scope", async () => {
		const enLocale = streetLocaleForCountry("PK")

		const pkRecord = (
			number: string,
			streetRaw: string,
			locality: string | null,
			placeIDs: number[],
			lat: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKeyLocale(streetRaw, enLocale)

			return {
				source: "openstreetmap:pk",
				sourceRecordID: `pk-${streetRaw}-${number}-${lat}`,
				country: "PK",
				subdivision: null,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode: null,
				names: locality
					? [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: locality,
								key: normalizeLocalityForKey(locality),
							},
						]
					: [],
				placeIDs,
				adminCode: null,
				lat,
				lon: 73.06,
				placement: "rooftop",
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("address-lookup-pk-")

		await buildAddressLayer({
			records: stream([
				pkRecord("56 e", "St-5", null, [421_173_213], 33.5628),
				pkRecord("house 14", "Street 17", "F7/2 Islamabad", [421_168_811], 33.7294),
				pkRecord("house 99", "Street 99", null, [], 31.4),
				pkRecord("35", "Street 11", "Islamabad", [421_168_811], 33.7337),
			]),
			sources: new Map([["openstreetmap:pk", { license: "ODbL-1.0", authority: null }]]),
			manifest: {
				name: "addresses-pk",
				version: "test",
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-09T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "PK" })

		// Spaced displaced letter suffix (`56 e St-5`) recovers via `key_place`.
		expect(
			await lookup.find({ street: "e St-5", number: "56", localities: ["Rawalpindi"], placeIDs: [421_173_213] })
		).toMatchObject({
			level: "place",
			hits: [{ lat: 33.5628 }],
			matchedNumber: "56 e",
			numberMatch: "respelled",
			matchedStreet: "st-5",
			streetMatch: "respelled",
		})

		// `house <N>` recovers strictly in scope (locality or place) and never through `key_region`.
		expect(
			await lookup.find({ street: "Street 17", number: "14", localities: ["F7/2 Islamabad"], placeIDs: [421_168_811] })
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 33.7294 }],
			matchedNumber: "house 14",
			numberMatch: "respelled",
		})

		expect(await lookup.find({ street: "Street 99", number: "99", localities: ["Sharqpur"] })).toBeNull()

		// An abbreviated leading numbered street (`St 11` -> `street 11`) matches in scope.
		expect(
			await lookup.find({ street: "St 11", number: "35", localities: ["Islamabad"], placeIDs: [421_168_811] })
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 33.7337 }],
			matchedStreet: "street 11",
			streetMatch: "respelled",
		})

		// `hasScopedRows` distinguishes indexed localities/places from unindexed ones.
		expect(await lookup.hasScopedRows({ localities: ["Islamabad"] })).toBe(true)
		expect(await lookup.hasScopedRows({ placeIDs: [421_173_213] })).toBe(true)
		expect(await lookup.hasScopedRows({ localities: ["Sharqpur"], placeIDs: [421_172_371] })).toBe(false)
	})

	it("recovers plot, shop, building, villa, and office prefixed numbers uniquely in scope and abstains on ambiguity", async () => {
		const enLocale = streetLocaleForCountry("PK")

		const pkRecord = (
			number: string,
			streetRaw: string,
			locality: string | null,
			postcode: string | null,
			placeIDs: number[],
			lat: number
		): AddressRecord => {
			const streetKey = normalizeStreetForKeyLocale(streetRaw, enLocale)

			return {
				source: "openstreetmap:pk",
				sourceRecordID: `pk-designator-${streetRaw}-${number}-${lat}`,
				country: "PK",
				subdivision: null,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: locality
					? [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: locality,
								key: normalizeLocalityForKey(locality),
							},
						]
					: [],
				placeIDs,
				adminCode: null,
				lat,
				lon: 73.06,
				placement: "rooftop",
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("address-lookup-pk-designators-")

		await buildAddressLayer({
			records: stream([
				pkRecord("plot # 13/a", "کالج روڈ", "اسلام آباد", "44000", [421_168_811], 33.7201),
				pkRecord("plot 5h", "Street 100", "Islamabad", null, [421_168_811], 33.6689),
				pkRecord("shop # 6", "Montgomery Road", null, null, [421_204_525], 31.5582),
				pkRecord("building no 69", "Khayaban-e-Iqbal", "Lahore", null, [421_204_525], 31.4712),
				pkRecord("villa 28", "Mirador 1 Emaar Canyon Views", null, null, [8_317_724_580_848], 33.5419),
				pkRecord("office no1", "Wasti Mansoorah Jatoi Road Shahajamal", "Muzaffargarh", null, [], 29.8812),
				pkRecord("house 6", "Ambiguous Street", "Lahore", null, [421_204_525], 31.5001),
				pkRecord("shop 6", "Ambiguous Street", "Lahore", null, [421_204_525], 31.5009),
			]),
			sources: new Map([["openstreetmap:pk", { license: "ODbL-1.0", authority: null }]]),
			manifest: {
				name: "addresses-pk",
				version: "test",
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-09T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "PK" })

		expect(
			await lookup.find({ street: "کالج روڈ", number: "13/a", postcode: "44000", localities: ["اسلام آباد"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 33.7201 }],
			matchedNumber: "plot # 13/a",
			numberMatch: "respelled",
		})

		expect(await lookup.find({ street: "Street 100", number: "5h", localities: ["Islamabad"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 33.6689 }],
			matchedNumber: "plot 5h",
		})

		expect(
			await lookup.find({ street: "Montgomery Rd", number: "6", localities: ["Lahore"], placeIDs: [421_204_525] })
		).toMatchObject({
			level: "place",
			hits: [{ lat: 31.5582 }],
			matchedNumber: "shop # 6",
		})

		expect(await lookup.find({ street: "Khayaban-e-Iqbal", number: "69", localities: ["Lahore"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 31.4712 }],
			matchedNumber: "building no 69",
		})

		expect(
			await lookup.find({
				street: "Mirador 1 Emaar Canyon Views",
				number: "28",
				placeIDs: [8_317_724_580_848],
			})
		).toMatchObject({
			level: "place",
			hits: [{ lat: 33.5419 }],
			matchedNumber: "villa 28",
		})

		expect(
			await lookup.find({
				street: "Wasti Mansoorah Jatoi Road Shahajamal",
				number: "1",
				localities: ["Muzaffargarh"],
			})
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 29.8812 }],
			matchedNumber: "office no1",
		})

		// When two different designator prefixes match the same bare number in one scope, abstain.
		expect(await lookup.find({ street: "Ambiguous Street", number: "6", localities: ["Lahore"] })).toBeNull()
	})

	it("recovers Vietnamese premise-designator prefixed numbers (số, lô, nhà) uniquely in scope", async () => {
		const viLocale = streetLocaleForCountry("VN")

		const vnRecord = (number: string, streetRaw: string, locality: string, lat: number): AddressRecord => {
			const streetKey = normalizeStreetForKeyLocale(streetRaw, viLocale)

			return {
				source: "openstreetmap:vn",
				sourceRecordID: `vn-designator-${streetRaw}-${number}-${lat}`,
				country: "VN",
				subdivision: null,
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode: null,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: locality,
						key: normalizeLocalityForKey(locality),
					},
				],
				placeIDs: [],
				adminCode: null,
				lat,
				lon: 105.8,
				placement: "rooftop",
				authority: null,
			}
		}

		await using dir = await temporaryDirectory("address-lookup-vn-designators-")

		await buildAddressLayer({
			records: stream([
				vnRecord("số 6", "Phố Nguyễn Văn Lộc", "Hà Nội", 20.9801),
				vnRecord("lô 1", "Quốc lộ 38", "Hà Nam", 20.6311),
				vnRecord("nhà 28", "xóm Lác", "Hòa Bình", 20.6512),
			]),
			sources: new Map([["openstreetmap:vn", { license: "ODbL-1.0", authority: null }]]),
			manifest: {
				name: "addresses-vn",
				version: "test",
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-09T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "VN" })

		expect(await lookup.find({ street: "Phố Nguyễn Văn Lộc", number: "6", localities: ["Hà Nội"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 20.9801 }],
			matchedNumber: "số 6",
		})

		expect(await lookup.find({ street: "Quốc lộ 38", number: "1", localities: ["Hà Nam"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 20.6311 }],
			matchedNumber: "lô 1",
		})

		expect(await lookup.find({ street: "xóm Lác", number: "28", localities: ["Hòa Bình"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 20.6512 }],
			matchedNumber: "nhà 28",
		})
	})

	it("resolves historical and retired street aliases with matchedStatus and currentStreet while preferring active streets", async () => {
		const frLocale = streetLocaleForCountry("FR")

		const frRecord = (
			number: string,
			streetRaw: string,
			postcode: string,
			locality: string,
			lat: number,
			aliases?: AddressRecord["streetAliases"]
		): AddressRecord => {
			const streetKey = normalizeStreetForKeyLocale(streetRaw, frLocale)

			return {
				source: "ban:fr",
				sourceRecordID: `ban-${streetRaw}-${number}`,
				country: "FR",
				subdivision: "FR-IDF",
				number,
				unit: null,
				streetRaw,
				streetKey,
				routeKey: canonicalizeRouteKey(streetKey),
				postcode,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Bare,
						value: locality,
						key: normalizeLocalityForKey(locality),
					},
				],
				adminCode: "75101",
				lat,
				lon: 2.34,
				placement: "entrée",
				authority: null,
				status: "current",
				...(aliases ? { streetAliases: aliases } : {}),
			}
		}

		await using dir = await temporaryDirectory("address-lookup-fr-historical-")

		await buildAddressLayer({
			records: stream([
				frRecord("10", "Avenue de la Liberté", "75001", "Paris", 48.861, [
					{ name: "Rue de l'Ancien Moulin", status: "historical", supersededBy: "Avenue de la Liberté" },
					{ name: "Boulevard Retiré", status: "retired", supersededBy: "Avenue de la Liberté" },
				]),
			]),
			sources: new Map([["ban:fr", { license: "etalab-2.0", authority: "IGN" }]]),
			manifest: {
				name: "addresses-fr",
				version: "test",
				tier: LayerTier.Shipped,
				license: "etalab-2.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-10T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(db), { country: "FR" })

		// Postcode-scoped historical alias match.
		expect(
			await lookup.find({ street: "Rue de l'Ancien Moulin", number: "10", postcode: "75001", localities: ["Paris"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 48.861 }],
			matchedStreet: "avenue de la liberte",
			streetMatch: "canonical-alias",
			matchedStatus: "historical",
			currentStreet: "Avenue de la Liberté",
		})

		// Locality-scoped retired alias match (no postcode).
		expect(await lookup.find({ street: "Boulevard Retiré", number: "10", localities: ["Paris"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 48.861 }],
			matchedStreet: "avenue de la liberte",
			streetMatch: "canonical-alias",
			matchedStatus: "retired",
			currentStreet: "Avenue de la Liberté",
		})

		// Street-only lookup through historical alias returns matchedStatus and currentStreet.
		expect(await lookup.findStreet({ street: "Rue de l'Ancien Moulin", postcode: "75001" })).toMatchObject({
			level: "postcode",
			matchedStreet: "avenue de la liberte",
			matchedStatus: "historical",
			currentStreet: "Avenue de la Liberté",
		})

		// Active street lookup omits matchedStatus and currentStreet.
		const active = await lookup.find({ street: "Avenue de la Liberté", number: "10", postcode: "75001" })

		expect(active).toMatchObject({ level: "postcode", matchedStreet: "avenue de la liberte", streetMatch: "written" })
		expect(active?.matchedStatus).toBeUndefined()
		expect(active?.currentStreet).toBeUndefined()
	})

	it("reads legacy sealed lookup.db whose street_alias_* tables lack status and superseded_by columns", async () => {
		await using dir = await temporaryDirectory("address-lookup-legacy-alias-")
		const lookupPath = dir.path("lookup.db")

		{
			using db = new DatabaseClient<AddressLookupDatabase>(lookupPath)

			for (const table of ADDRESS_SCOPED_KEY_TABLES) {
				await createAddressScopedKeyTable(db, table)
			}

			await createAddressPlaceKeyTable(db)
			await createAddressRegionKeyTable(db)

			// Legacy 3-column street_alias_* schema without `status` or `superseded_by`.
			db.exec(
				"CREATE TABLE street_alias_postcode (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, PRIMARY KEY (scope, street_canon, street)) WITHOUT ROWID"
			)

			db.exec(
				"CREATE TABLE street_alias_locality (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, PRIMARY KEY (scope, street_canon, street)) WITHOUT ROWID"
			)

			db.prepare(
				"INSERT INTO key_postcode (scope, street, number, address_id, lat, lon, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
			).run("08001", "calle barcelona", "130", 1, 41.38, 2.17, 1)

			db.prepare("INSERT INTO street_alias_postcode (scope, street_canon, street) VALUES (?, ?, ?)").run(
				"08001",
				"way barcelona",
				"calle barcelona"
			)
		}

		using ro = new DatabaseClient<unknown>(lookupPath, { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(ro), { country: "ES" })

		const hit = await lookup.find({ street: "Carrer de Barcelona", number: "130", postcode: "08001" })

		expect(hit).toMatchObject({
			level: "postcode",
			hits: [{ lat: 41.38, lon: 2.17 }],
			matchedStreet: "calle barcelona",
			streetMatch: "canonical-alias",
		})

		expect(hit?.matchedStatus).toBeUndefined()
		expect(hit?.currentStreet).toBeUndefined()
	})

	it("prefers a respelled street in key_postcode or key_locality over an unscoped key_region hit", async () => {
		await using dir = await temporaryDirectory("address-lookup-level-outer-")
		const lookupPath = dir.path("lookup.db")

		{
			using db = new DatabaseClient<AddressLookupDatabase>(lookupPath)

			for (const table of ADDRESS_SCOPED_KEY_TABLES) {
				await createAddressScopedKeyTable(db, table)
			}

			await createAddressPlaceKeyTable(db)
			await createAddressRegionKeyTable(db)

			// NYC stores numbered avenues as cardinals (`5 avenue`) under postcode `10118` and locality `new york`.
			db.prepare(
				"INSERT INTO key_postcode (scope, street, number, address_id, lat, lon, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
			).run("10118", "5 avenue", "350", 1, 40.7483768, -73.984854, 1)

			db.prepare(
				"INSERT INTO key_locality (scope, street, number, address_id, lat, lon, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
			).run("new york", "5 avenue", "350", 2, 40.7483768, -73.984854, 1)

			// Upstate NY towns store ordinal `5th avenue` in `key_region`.
			db.prepare(
				"INSERT INTO key_region (street, number, address_id, lat, lon, source_id) VALUES (?, ?, ?, ?, ?, ?)"
			).run("5th avenue", "350", 3, 42.7654, -73.6772, 1)
		}

		using ro = new DatabaseClient<unknown>(lookupPath, { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(ro), { country: "US" })

		const byPostcode = await lookup.find({
			street: "5th Ave",
			number: "350",
			postcode: "10118",
			localities: ["New York"],
		})

		expect(byPostcode).toMatchObject({
			level: "postcode",
			hits: [{ addressID: 1, lat: 40.7483768, lon: -73.984854 }],
			matchedStreet: "5 avenue",
			streetMatch: "respelled",
		})

		const byLocality = await lookup.find({
			street: "5th Ave",
			number: "350",
			postcode: null,
			localities: ["Nyc", "New York"],
		})

		expect(byLocality).toMatchObject({
			level: "locality",
			hits: [{ addressID: 2, lat: 40.7483768, lon: -73.984854 }],
			matchedStreet: "5 avenue",
			streetMatch: "respelled",
		})
	})

	it("runs scoped directional and bare-core recovery before falling back to a distant key_region row", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			// Unrelated same-state town storing a bare street key `blanchard` in `key_region`.
			record("6840", "Blanchard", "54901", "Oshkosh", 44.02),
			record("15800", "NE One Microsoft Way", "98052", "Redmond", 47.6409),
			// Unrelated same-state town storing un-directioned `one microsoft way` in `key_region`.
			record("15800", "One Microsoft Way", "99201", "Spokane", 47.658),
		])

		await using _dir = dir
		using _db = db

		expect(
			await lookup.find({ street: "Blanchard", number: "6840", postcode: "53213", localities: ["Wauwatosa"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 43.051 }],
			matchedStreet: "blanchard street",
			streetMatch: "bare-core",
		})

		expect(
			await lookup.find({ street: "One Microsoft Way", number: "15800", postcode: "98052", localities: ["Redmond"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 47.6409 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "directional-relaxed",
		})
	})

	it("recovers omitted directionals in postcode and unique locality scopes, abstains in multi-quadrant DC without postcode, and refuses opposite directionals", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("15800", "NE One Microsoft Way", "98052", "Redmond", 47.6409),
			record("15900", "SE One Microsoft Way", "98052", "Redmond", 47.631),
			record("1600", "Pennsylvania Ave NW", "20500", "Washington", 38.8977),
			record("1600", "Pennsylvania Ave SE", "20003", "Washington", 38.8801),
			record("100", "S Main St", "62701", "Springfield", 39.798),
			record("521", "Main St", "89049", "Tonopah", 38.072),
			record("200", "N Oak St", "53202", "Milwaukee", 43.04),
			record("200", "S Oak St", "53202", "Milwaukee", 43.03),
			record("412", "Broadway East", "98102", "Seattle", 47.622),
		])

		await using _dir = dir
		using _db = db

		// Omitted directional with postcode-only unique house-number confirmation across two directional streets in 98052.
		expect(
			await lookup.find({ street: "One Microsoft Way", number: "15800", postcode: "98052", localities: ["Redmond"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 47.6409 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "directional-relaxed",
		})

		// DC with postcode disambiguates uniquely to NW.
		expect(
			await lookup.find({ street: "Pennsylvania Ave", number: "1600", postcode: "20500", localities: ["Washington"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 38.8977 }],
			matchedStreet: "pennsylvania avenue northwest",
			streetMatch: "directional-relaxed",
		})

		// DC without postcode has both NW and SE in locality scope and must abstain.
		expect(await lookup.find({ street: "Pennsylvania Ave", number: "1600", localities: ["Washington"] })).toBeNull()

		// Explicit opposite directional N must never match S.
		expect(
			await lookup.find({ street: "N Main St", number: "100", postcode: "62701", localities: ["Springfield"] })
		).toBeNull()

		// Explicit directional matches un-directioned sole street in scope.
		expect(
			await lookup.find({ street: "N Main St", number: "521", postcode: "89049", localities: ["Tonopah"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 38.072 }],
			matchedStreet: "main street",
			streetMatch: "directional-relaxed",
		})

		// Explicit same directional swapped between prefix and suffix resolves even in multi-quadrant locality.
		expect(
			await lookup.find({ street: "NW Pennsylvania Ave", number: "1600", localities: ["Washington"] })
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 38.8977 }],
			matchedStreet: "pennsylvania avenue northwest",
			streetMatch: "directional-relaxed",
		})

		// Ambiguous house-number collision across directionals inside one postcode abstains.
		expect(
			await lookup.find({ street: "Oak St", number: "200", postcode: "53202", localities: ["Milwaukee"] })
		).toBeNull()

		// Two-token trailing directional abbreviation matches stored full directional.
		expect(
			await lookup.find({ street: "Broadway E", number: "412", postcode: "98102", localities: ["Seattle"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 47.622 }],
			matchedStreet: "broadway east",
			streetMatch: "respelled",
		})

		// Single-candidate directional recovery in findStreet() obeys the same uniqueness and non-override rules.
		expect(await lookup.findStreet({ street: "Pennsylvania Ave", postcode: "20500" })).toMatchObject({
			level: "postcode",
			matchedStreet: "pennsylvania avenue northwest",
			streetMatch: "directional-relaxed",
		})

		expect(await lookup.findStreet({ street: "Pennsylvania Ave", localities: ["Washington"] })).toBeNull()
		expect(await lookup.findStreet({ street: "N Main St", postcode: "62701" })).toBeNull()
		expect(await lookup.findStreet({ street: "One Microsoft Way", postcode: "98052" })).toBeNull()
	})

	it("recovers omitted suffixes via bare-core matching, abstains on multi-suffix collisions, and supports single-candidate findStreet()", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			record("15860", "NE One Microsoft Way", "98052", "Redmond", 47.6401),
			record("100", "Main St", "53214", "West Allis", 43.01),
			record("100", "Main Ave", "53214", "West Allis", 43.02),
			record("200", "Main St", "53214", "West Allis", 43.015),
		])

		await using _dir = dir
		using _db = db

		// Exact omitted suffix with unique house number in postcode scope.
		expect(
			await lookup.find({ street: "Blanchard", number: "6840", postcode: "53213", localities: ["Wauwatosa"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 43.051 }],
			matchedStreet: "blanchard street",
			streetMatch: "bare-core",
		})

		// Omitted suffix with leading directional in locality scope (`15860 NE ONE MICROSOFT` in Redmond).
		expect(
			await lookup.find({ street: "NE ONE MICROSOFT", number: "15860", localities: ["Redmund", "Redmond"] })
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 47.6401 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "bare-core",
		})

		// Omitted both suffix and directional in postcode scope.
		expect(await lookup.find({ street: "One Microsoft", number: "15860", postcode: "98052" })).toMatchObject({
			level: "postcode",
			hits: [{ lat: 47.6401 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "bare-core",
		})

		// Multi-suffix collision where both Main St and Main Ave hold house number 100 abstains.
		expect(
			await lookup.find({ street: "Main", number: "100", postcode: "53214", localities: ["West Allis"] })
		).toBeNull()

		// Multi-suffix group where only Main St holds house number 200 confirms uniquely.
		expect(
			await lookup.find({ street: "Main", number: "200", postcode: "53214", localities: ["West Allis"] })
		).toMatchObject({
			level: "postcode",
			hits: [{ lat: 43.015 }],
			matchedStreet: "main street",
			streetMatch: "bare-core",
		})

		// Single-candidate bare-core recovery in findStreet() succeeds for Blanchard and abstains for Main.
		expect(await lookup.findStreet({ street: "Blanchard", postcode: "53213" })).toMatchObject({
			level: "postcode",
			matchedStreet: "blanchard street",
			streetMatch: "bare-core",
		})

		expect(await lookup.findStreet({ street: "Main", postcode: "53214" })).toBeNull()
	})

	it("abstains on bare-core recovery when the scoped candidate scan hits the row cap", async () => {
		const records: AddressRecord[] = [
			// Target street sits at the start of the scope scan, while a colliding suffix sits past the row cap.
			record("100", "0000 Main St", "53299", "Megacity", 43.1),
		]

		for (let i = 1; i < FUZZY_SCOPE_ROW_LIMIT; i++) {
			const tag = String(i).padStart(4, "0")

			records.push(record("1", `${tag} Filler St`, "53299", "Megacity", 43.1 + i * 0.00001))
		}

		records.push(record("100", "0000 Main Ave", "53299", "Megacity", 43.2))

		const { dir, db, lookup } = await lookupOver(records)

		await using _dir = dir
		using _db = db

		expect(
			await lookup.find({ street: "0000 Main", number: "100", postcode: "53299", localities: ["Megacity"] })
		).toBeNull()

		expect(await lookup.findStreet({ street: "0000 Main", postcode: "53299" })).toBeNull()
	})

	it("scales Pigeonhole fuzzy recovery past 1,500 streets for position-0, middle, end, and midpoint-transposition typos", async () => {
		const records: AddressRecord[] = [record("12345", "Westheimer Rd", "77057", "Houston", 29.738)]

		for (let i = 0; i < 2000; i++) {
			const slug = `alpha${String(i).padStart(4, "0")}b`

			records.push(record("10", `${slug} Rd`, "77057", "Houston", 29.7 + i * 0.00001))
		}

		const { dir, db, lookup } = await lookupOver(records)

		await using _dir = dir
		using _db = db

		for (const typo of ["Xestheimer Rd", "Westhaimer Rd", "Westheimez Rd", "Westehimer Rd"]) {
			expect(await lookup.find({ street: typo, number: "12345", localities: ["Houston"] }), typo).toMatchObject({
				level: "locality",
				hits: [{ lat: 29.738 }],
				matchedStreet: "westheimer road",
				streetMatch: "fuzzy-edit1",
			})
		}
	})

	it("resolves all four Redmond dev cases past the 1,500-street ceiling via Pigeonhole street_core_locality", async () => {
		const records: AddressRecord[] = [record("15860", "NE One Microsoft Way", "98052", "Redmond", 47.640115)]

		for (let i = 0; i < 1600; i++) {
			const slug = `redway${String(i).padStart(4, "0")}`

			records.push(record("100", `NE ${slug} Ave`, "98052", "Redmond", 47.6 + i * 0.00001))
		}

		const { dir, db, lookup } = await lookupOver(records)

		await using _dir = dir
		using _db = db

		expect(
			await lookup.find({ street: "NE ONE MICROSOFT WAY", number: "15860", localities: ["Redmond"] })
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 47.640115 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "written",
		})

		expect(
			await lookup.find({ street: "NE ONE MICROWSOFT WAY", number: "15860", localities: ["Redmond"] })
		).toMatchObject({
			level: "locality",
			hits: [{ lat: 47.640115 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "fuzzy-edit1",
		})

		expect(await lookup.find({ street: "NE ONE MICROSOFT", number: "15860", localities: ["Redmond"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 47.640115 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "bare-core",
		})

		expect(await lookup.find({ street: "NE ONE MICROWSOFT", number: "15860", localities: ["Redmond"] })).toMatchObject({
			level: "locality",
			hits: [{ lat: 47.640115 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "fuzzy-edit1",
		})
	})

	it("abstains on high-collision prefixes and when an alternative street sits immediately beyond the row cap", async () => {
		const records: AddressRecord[] = [
			// Target edit-1 match sits at the start of the `northfield` prefix range.
			record("500", "Northfield Aaaaa Rd", "77001", "Houston", 29.76),
		]

		// Fill `PIGEONHOLE_RANGE_ROW_CAP` colliding streets sharing the same forward prefix `northfield `.
		for (let i = 1; i <= PIGEONHOLE_RANGE_ROW_CAP; i++) {
			const tag = String(i).padStart(4, "0")

			records.push(record("1", `Northfield B${tag} Rd`, "77001", "Houston", 29.76 + i * 0.00001))
		}

		// Place an alternative edit-1 street with the exact same house number right past the row cap.
		records.push(record("500", "Northfield Aaaab Rd", "77001", "Houston", 29.79))

		const { dir, db, lookup } = await lookupOver(records)

		await using _dir = dir
		using _db = db

		// Forward prefix `northfield ` exceeds `PIGEONHOLE_RANGE_ROW_CAP`, so lookup must abstain
		// rather than falsely claiming uniqueness from a truncated candidate list.
		expect(
			await lookup.find({ street: "Northfield Aaaac Rd", number: "500", postcode: "77001", localities: ["Houston"] })
		).toBeNull()

		// Even with only one matching house number in the scope, a truncated prefix range still abstains.
		expect(
			await lookup.find({ street: "Northfield Aaaaz Rd", number: "500", postcode: "77001", localities: ["Houston"] })
		).toBeNull()
	})

	it("preserves legacy v1/v2 lookup.db compatibility when street_core_* and street_skel_* tables are absent", async () => {
		await using dir = await temporaryDirectory("address-lookup-v2-compat-")
		const lookupPath = dir.path("lookup.db")

		{
			using db = new DatabaseClient<AddressLookupDatabase>(lookupPath)

			for (const table of ADDRESS_SCOPED_KEY_TABLES) {
				await createAddressScopedKeyTable(db, table)
			}

			await createAddressPlaceKeyTable(db)
			await createAddressRegionKeyTable(db)

			db.exec(
				"CREATE TABLE street_alias_postcode (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street)) WITHOUT ROWID"
			)

			db.prepare(
				"INSERT INTO key_postcode (scope, street, number, address_id, lat, lon, source_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
			).run("98052", "northeast one microsoft way", "15860", 1, 47.6401, -122.1289, 1)

			db.prepare("INSERT INTO street_alias_postcode (scope, street_canon, street) VALUES (?, ?, ?)").run(
				"98052",
				"way northeast one microsoft",
				"northeast one microsoft way"
			)
		}

		using ro = new DatabaseClient<unknown>(lookupPath, { readOnly: true })
		const lookup = new AddressKeyLookup(localAddressStatementRunner(ro), { country: "US" })

		expect(await lookup.find({ street: "NE One Microwsoft", number: "15860", postcode: "98052" })).toMatchObject({
			level: "postcode",
			hits: [{ lat: 47.6401 }],
			matchedStreet: "northeast one microsoft way",
			streetMatch: "fuzzy-edit1",
		})
	})

	it("recovers multi-edit multilingual street variants through street_skel_* across DE, FR, ES, PL, NO, IN, JP, KO, and AR", async () => {
		const buildCountry = async (country: string, streetRaw: string, postcode: string, locality: string) => {
			const locale = streetLocaleForCountry(country)
			const streetKey = normalizeStreetForKeyLocale(streetRaw, locale)
			const dir = await temporaryDirectory(`address-lookup-skel-${country.toLowerCase()}-`)

			await buildAddressLayer({
				records: stream([
					{
						source: `fixture:${country.toLowerCase()}`,
						sourceRecordID: `${country}-1`,
						country,
						subdivision: null,
						number: "10",
						unit: null,
						streetRaw,
						streetKey,
						routeKey: canonicalizeRouteKey(streetKey),
						postcode,
						names: [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: locality,
								key: normalizeLocalityForKey(locality),
							},
						],
						adminCode: null,
						lat: 10.5,
						lon: 20.5,
						placement: null,
						authority: null,
					},
				]),
				sources: new Map([[`fixture:${country.toLowerCase()}`, { license: "CC0-1.0", authority: null }]]),
				manifest: {
					name: `addresses-${country.toLowerCase()}`,
					version: "test",
					tier: LayerTier.Shipped,
					license: "CC0-1.0",
					attribution: null,
					source: "fixture",
					sourceVintage: "test",
					buildCmd: "vitest",
					buildSHA: "0000000",
					freshnessPolicy: LayerFreshnessPolicy.Sealed,
					createdAt: "2026-12-21T00:00:00Z",
				},
				lookupPath: dir.path("lookup.db"),
				detailPath: dir.path("detail.db"),
			})

			const db = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })

			return { dir, db, lookup: new AddressKeyLookup(localAddressStatementRunner(db), { country }) }
		}

		const cases: ReadonlyArray<{
			country: string
			stored: string
			query: string
			postcode: string
			locality: string
		}> = [
			{ country: "DE", stored: "Kurfürstendamm", query: "Kurfuerstendamm", postcode: "10719", locality: "Berlin" },
			{ country: "FR", stored: "Rue Saint-Philippe", query: "Rue St Filipe", postcode: "75008", locality: "Paris" },
			{ country: "ES", stored: "Calle de Sevilla", query: "Calle Sebiya", postcode: "28014", locality: "Madrid" },
			{ country: "PL", stored: "ul. Żwirki", query: "ul. Rzwirki", postcode: "02-092", locality: "Warszawa" },
			{ country: "NO", stored: "Abelværvegen", query: "Abelvarvegen", postcode: "7950", locality: "Abelvær" },
			{ country: "IN", stored: "Chandni Chowk Road", query: "Chandni Chauk Rd", postcode: "110006", locality: "Delhi" },
			{ country: "JP", stored: "霞が関一丁目", query: "霞ヶ関一丁目", postcode: "1000013", locality: "千代田区" },
			{ country: "KO", stored: "개포로", query: "게포로", postcode: "06324", locality: "서울" },
			{ country: "SA", stored: "شارع الإسماعيلية", query: "شارع الاسماعيليه", postcode: "11564", locality: "الرياض" },
		]

		for (const item of cases) {
			const { dir, db, lookup } = await buildCountry(item.country, item.stored, item.postcode, item.locality)

			await using _dir = dir
			using _db = db

			const hit = await lookup.find({
				street: item.query,
				number: "10",
				postcode: item.postcode,
				localities: [item.locality],
			})

			expect(hit, `${item.country}: ${item.query} -> ${item.stored}`).toMatchObject({
				level: "postcode",
				hits: [{ lat: 10.5, lon: 20.5 }],
			})
		}
	})

	it("falls back to street_locality in findStreet() on a postcode miss and marks postcodeUnfollowed", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			record("6844", "Blanchard St", "53213", "Wauwatosa", 43.052),
		])

		await using _dir = dir
		using _db = db

		const exactPostcode = await lookup.findStreet({
			street: "Blanchard St",
			postcode: "53213",
			localities: ["Wauwatosa"],
		})

		expect(exactPostcode).toMatchObject({
			level: "postcode",
			matchedStreet: "blanchard street",
		})

		expect(exactPostcode?.postcodeUnfollowed).toBeUndefined()

		const wrongPostcode = await lookup.findStreet({
			street: "Blanchard St",
			postcode: "53299",
			localities: ["Wauwatosa"],
		})

		expect(wrongPostcode).toMatchObject({
			level: "locality",
			matchedStreet: "blanchard street",
			postcodeUnfollowed: true,
		})
	})

	it("recovers corroborated one-edit postcodes (O/0, I/l/1, transposition, single-digit typo) uniquely and abstains on ambiguity", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			record("15800", "NE One Microsoft Way", "98052", "Redmond", 47.6409),
			// Ambiguous across two one-edit neighbor postcodes (`53213` and `53214`).
			record("100", "Main St", "53213", "Wauwatosa", 43.05),
			record("100", "Main St", "53214", "West Allis", 43.01),
		])

		await using _dir = dir
		using _db = db

		// O <-> 0 swap.
		expect(await lookup.find({ street: "NE One Microsoft Way", number: "15800", postcode: "98O52" })).toMatchObject({
			level: "postcode",
			scopeValue: "98052",
			postcodeMatch: "edit1",
			hits: [{ lat: 47.6409 }],
		})

		// I / l <-> 1 swaps.
		expect(await lookup.find({ street: "Blanchard St", number: "6840", postcode: "532I3" })).toMatchObject({
			level: "postcode",
			scopeValue: "53213",
			postcodeMatch: "edit1",
			hits: [{ lat: 43.051 }],
		})

		expect(await lookup.find({ street: "Blanchard St", number: "6840", postcode: "532l3" })).toMatchObject({
			level: "postcode",
			scopeValue: "53213",
			postcodeMatch: "edit1",
			hits: [{ lat: 43.051 }],
		})

		// Adjacent digit transposition (`53231` -> `53213`).
		expect(await lookup.find({ street: "Blanchard St", number: "6840", postcode: "53231" })).toMatchObject({
			level: "postcode",
			scopeValue: "53213",
			postcodeMatch: "edit1",
			hits: [{ lat: 43.051 }],
		})

		// Single-digit typo (`53219` -> `53213`).
		expect(await lookup.find({ street: "Blanchard St", number: "6840", postcode: "53219" })).toMatchObject({
			level: "postcode",
			scopeValue: "53213",
			postcodeMatch: "edit1",
			hits: [{ lat: 43.051 }],
		})

		// Ambiguous one-edit postcode (`53219` matches `100 Main St` in both `53213` and `53214`) abstains.
		expect(await lookup.find({ street: "Main St", number: "100", postcode: "53219" })).toBeNull()

		// Base-number fallback (`6840A` -> `6840`) never combines with one-edit postcode recovery.
		expect(await lookup.find({ street: "Blanchard St", number: "6840A", postcode: "53231" })).toMatchObject({
			level: "region",
		})
	})

	it("downgrades 1-edit neighbor postcode matches to unfollowed when the written postcode already exists in key_postcode", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("1972", "East Craftsbury Road", "05826", "Craftsbury", 44.6365),
			record("459", "Allen Hill Road", "05827", "Craftsbury Common", 44.6512),
		])

		await using _dir = dir
		using _db = db

		// Written postcode `05827` is a valid populated postcode in `key_postcode`,
		// so matching `05826` marks `postcodeMatch: "unfollowed"` rather than automatic `"edit1"`.
		expect(
			await lookup.find({
				street: "E Craftsbury Rd",
				number: "1972",
				postcode: "05827",
				localities: ["Craftsbury Common"],
			})
		).toMatchObject({
			level: "postcode",
			scopeValue: "05826",
			postcodeMatch: "unfollowed",
		})

		// An unpopulated OCR typo (`O5826` -> `05826`) continues to recover with `postcodeMatch: "edit1"`.
		expect(
			await lookup.find({
				street: "E Craftsbury Rd",
				number: "1972",
				postcode: "O5826",
			})
		).toMatchObject({
			level: "postcode",
			scopeValue: "05826",
			postcodeMatch: "edit1",
		})
	})
})

describe("createMeteredStatementRunner and deterministic WorkBudget metering", () => {
	it("stops executing statements at maxQueries without throwing and records scanned rows", async () => {
		const { dir, db } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			record("6844", "Blanchard St", "53213", "Wauwatosa", 43.052),
		])

		await using _dir = dir
		using _db = db

		let rawCalls = 0
		const base = localAddressStatementRunner(db)

		const spyRunner: AddressStatementRunner = {
			async query<Row>(sql: string, params: readonly (string | number)[]): Promise<Row[]> {
				rawCalls += 1

				return base.query<Row>(sql, params)
			},
		}

		const budget = new WorkBudgetTracker({
			maxQueries: 1,
			maxRowsScanned: 100,
			maxRangeFetches: 16,
			maxFallbackPasses: 4,
		})

		const metered = createMeteredStatementRunner(spyRunner, budget)

		const first = await metered.query("SELECT lat, lon FROM key_postcode WHERE scope = ?", ["53213"])

		expect(first).toHaveLength(2)
		expect(budget.truncated).toBe(false)

		const second = await metered.query("SELECT lat, lon FROM key_postcode WHERE scope = ?", ["53213"])

		expect(second).toEqual([])
		expect(rawCalls).toBe(1)

		expect(budget.snapshot()).toEqual({
			queries: 1,
			rowsScanned: 2,
			rangeFetches: 0,
			fallbackPasses: 0,
			truncated: true,
			budgetTruncated: true,
			firstDeniedOperation: "query",
		})
	})

	it("stops fuzzy and coarse fallback passes at maxFallbackPasses while exact Step 1 stays non-truncated", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			record("100", "Elmwood Ave", "53213", "Wauwatosa", 43.055),
		])

		await using _dir = dir
		using _db = db

		// Exact hit in Step 1 consumes zero fallback passes under both Node and Worker presets.
		const exactBudget = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		const exactHit = await lookup.find({
			street: "Blanchard St",
			number: "6840",
			postcode: "53213",
			localities: ["Wauwatosa"],
			budget: exactBudget,
		})

		expect(exactHit).toMatchObject({ level: "postcode", streetMatch: "written" })
		expect(exactBudget.snapshot().fallbackPasses).toBe(0)
		expect(exactBudget.snapshot().budgetTruncated).toBe(false)

		// A 1-edit typo misses Step 1 and needs scoped recovery (fallback pass 1).
		// With maxFallbackPasses = 0, scoped recovery stops before fuzzy/pigeonhole probes run.
		const zeroFallbackBudget = new WorkBudgetTracker({
			maxQueries: 64,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 0,
		})

		const blockedFuzzy = await lookup.find({
			street: "Blanchrd St",
			number: "6840",
			postcode: "53213",
			localities: ["Wauwatosa"],
			budget: zeroFallbackBudget,
		})

		expect(blockedFuzzy).toBeNull()
		expect(zeroFallbackBudget.snapshot().fallbackPasses).toBe(0)
		expect(zeroFallbackBudget.snapshot().budgetTruncated).toBe(true)

		// With maxFallbackPasses = 1, scoped fuzzy recovery succeeds without truncation.
		const oneFallbackBudget = new WorkBudgetTracker({
			maxQueries: 64,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 1,
		})

		const recoveredFuzzy = await lookup.find({
			street: "Blanchrd St",
			number: "6840",
			postcode: "53213",
			localities: ["Wauwatosa"],
			budget: oneFallbackBudget,
		})

		expect(recoveredFuzzy).toMatchObject({ level: "postcode", streetMatch: "fuzzy-edit1" })
		expect(oneFallbackBudget.snapshot().fallbackPasses).toBe(1)
		expect(oneFallbackBudget.snapshot().budgetTruncated).toBe(false)
	})

	it("produces bit-identical answers and identical workBudgetUsage with 25 ms vs 0 ms per-query delay", async () => {
		const { dir, db } = await lookupOver([
			record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051),
			record("100", "Elmwood Ave", "53213", "Wauwatosa", 43.055),
		])

		await using _dir = dir
		using _db = db

		const makeDelayedRunner = (delayMs: number): AddressStatementRunner => {
			const base = localAddressStatementRunner(db)

			return {
				async query<Row>(sql: string, params: readonly (string | number)[]): Promise<Row[]> {
					if (delayMs > 0) {
						await sleep(delayMs)
					}

					return base.query<Row>(sql, params)
				},
			}
		}

		const fastLookup = new AddressKeyLookup(makeDelayedRunner(0), { country: "US" })
		const slowLookup = new AddressKeyLookup(makeDelayedRunner(25), { country: "US" })

		const queries = [
			{ street: "Blanchard St", number: "6840", postcode: "53213", localities: ["Wauwatosa"] },
			{ street: "Blanchrd St", number: "6840", postcode: "53213", localities: ["Wauwatosa"] },
			{ street: "Nonexistent Rd", number: "999", postcode: "53213", localities: ["Wauwatosa"] },
		]

		for (const query of queries) {
			const fastBudget = new WorkBudgetTracker(WORK_BUDGET_NODE_DEFAULT)
			const slowBudget = new WorkBudgetTracker(WORK_BUDGET_NODE_DEFAULT)

			const fastAnswer = await fastLookup.find({ ...query, budget: fastBudget })
			const slowAnswer = await slowLookup.find({ ...query, budget: slowBudget })

			expect(slowAnswer).toEqual(fastAnswer)
			expect(slowBudget.snapshot()).toEqual(fastBudget.snapshot())
		}

		// Verify identical truncation boundary under a tight maxQueries cap despite 25 ms latency.
		const tightBudgetSpec = {
			maxQueries: 2,
			maxRowsScanned: 500,
			maxRangeFetches: 16,
			maxFallbackPasses: 4,
		}

		const fastTight = new WorkBudgetTracker(tightBudgetSpec)
		const slowTight = new WorkBudgetTracker(tightBudgetSpec)

		const fastTruncated = await fastLookup.find({
			street: "Blanchrd St",
			number: "6840",
			postcode: "53213",
			localities: ["Wauwatosa"],
			budget: fastTight,
		})

		const slowTruncated = await slowLookup.find({
			street: "Blanchrd St",
			number: "6840",
			postcode: "53213",
			localities: ["Wauwatosa"],
			budget: slowTight,
		})

		expect(slowTruncated).toEqual(fastTruncated)
		expect(slowTight.snapshot()).toEqual(fastTight.snapshot())
		expect(slowTight.snapshot().queries).toBe(2)
		expect(slowTight.snapshot().budgetTruncated).toBe(true)
	})

	it("never returns false uniqueness on 100 Main vs 100 Main Ave and 100 Main St in either order when a sibling read is denied", async () => {
		const scope: AliasScopeTarget = {
			level: AddressKeyLevel.Postcode,
			keyTable: "key_postcode",
			aliasTable: "street_alias_postcode",
			coreTable: "street_core_postcode",
			skelTable: "street_skel_postcode",
			streetTable: "street_postcode",
			value: "12345",
		}

		const rowsByStreet: Record<string, Array<{ lat: number; lon: number; address_id: number; source_id: number }>> = {
			"main ave": [{ lat: 40.71, lon: -74.01, address_id: 1, source_id: 1 }],
			"main st": [{ lat: 40.72, lon: -74.02, address_id: 2, source_id: 1 }],
		}

		const stubRunner: AddressStatementRunner = {
			async query<Row>(_sql: string, params: readonly (string | number)[]): Promise<Row[]> {
				const street = String(params[1] ?? "")
				const number = String(params[2] ?? "")

				if (String(params[0] ?? "") !== "12345" || number !== "100") return []

				return (rowsByStreet[street] ?? []) as Row[]
			},
		}

		const scopeRows = [
			{ street_canon: "avenue main", street_norm: "main ave" },
			{ street_canon: "street main", street_norm: "main st" },
		]

		for (const candidateOrder of [
			["main ave", "main st"],
			["main st", "main ave"],
		] as const) {
			// Two queries inspect both siblings and report ambiguity.
			const fullBudget = new WorkBudgetTracker({
				maxQueries: 2,
				maxRowsScanned: 100,
				maxRangeFetches: 16,
				maxFallbackPasses: 4,
			})

			const fullMetered = createMeteredStatementRunner(stubRunner, fullBudget)

			const fullOutcome = await confirmUniqueCandidateInScope(
				scope,
				candidateOrder,
				scopeRows,
				"100",
				8,
				"bare-core",
				async (_table, level, scopeValue, street, number) => {
					const rows = await fullMetered.query<{ lat: number; lon: number; address_id: number; source_id: number }>(
						"SELECT lat, lon, address_id, source_id FROM key_postcode WHERE scope = ? AND street = ? AND number = ?",
						[scopeValue, street, number]
					)

					if (!rows.length) return null

					return {
						level,
						scopeValue,
						hits: rows.map((r) => ({
							lat: r.lat,
							lon: r.lon,
							addressID: r.address_id,
							sourceID: r.source_id,
							level,
						})),
						matchedNumber: number,
						numberMatch: "written",
					}
				},
				{ budget: fullBudget }
			)

			expect(fullOutcome, `order ${candidateOrder.join(",")}`).toEqual({ status: "ambiguous" })
			expect(fullBudget.snapshot().budgetTruncated).toBe(false)

			// One query reads only the first candidate and denies the sibling probe.
			// The helper must return truncated rather than claiming the first candidate is unique.
			const tightBudget = new WorkBudgetTracker({
				maxQueries: 1,
				maxRowsScanned: 100,
				maxRangeFetches: 16,
				maxFallbackPasses: 4,
			})

			const tightMetered = createMeteredStatementRunner(stubRunner, tightBudget)

			const truncatedOutcome = await confirmUniqueCandidateInScope(
				scope,
				candidateOrder,
				scopeRows,
				"100",
				8,
				"bare-core",
				async (_table, level, scopeValue, street, number) => {
					const rows = await tightMetered.query<{ lat: number; lon: number; address_id: number; source_id: number }>(
						"SELECT lat, lon, address_id, source_id FROM key_postcode WHERE scope = ? AND street = ? AND number = ?",
						[scopeValue, street, number]
					)

					if (!rows.length) return null

					return {
						level,
						scopeValue,
						hits: rows.map((r) => ({
							lat: r.lat,
							lon: r.lon,
							addressID: r.address_id,
							sourceID: r.source_id,
							level,
						})),
						matchedNumber: number,
						numberMatch: "written",
					}
				},
				{ budget: tightBudget }
			)

			expect(truncatedOutcome, `truncated order ${candidateOrder.join(",")}`).toEqual({ status: "truncated" })
			expect(tightBudget.snapshot().budgetTruncated).toBe(true)
			expect(tightBudget.snapshot().firstDeniedOperation).toBe("query")
			expect(tightBudget.snapshot().queries).toBe(1)
		}

		// Absent street under both tight and full budgets returns truncated or miss, never hit.
		const absentTightBudget = new WorkBudgetTracker({
			maxQueries: 1,
			maxRowsScanned: 100,
			maxRangeFetches: 16,
			maxFallbackPasses: 4,
		})

		const absentTightMetered = createMeteredStatementRunner(stubRunner, absentTightBudget)

		const absentTight = await confirmUniqueCandidateInScope(
			scope,
			["oak ave", "oak st"],
			[
				{ street_canon: "avenue oak", street_norm: "oak ave" },
				{ street_canon: "street oak", street_norm: "oak st" },
			],
			"100",
			8,
			"bare-core",
			async (_table, level, scopeValue, street, number) => {
				const rows = await absentTightMetered.query<{
					lat: number
					lon: number
					address_id: number
					source_id: number
				}>("SELECT lat, lon, address_id, source_id FROM key_postcode WHERE scope = ? AND street = ? AND number = ?", [
					scopeValue,
					street,
					number,
				])

				if (!rows.length) return null

				return {
					level,
					scopeValue,
					hits: rows.map((r) => ({
						lat: r.lat,
						lon: r.lon,
						addressID: r.address_id,
						sourceID: r.source_id,
						level,
					})),
					matchedNumber: number,
					numberMatch: "written",
				}
			},
			{ budget: absentTightBudget }
		)

		expect(absentTight).toEqual({ status: "truncated" })
		expect(absentTightBudget.snapshot().budgetTruncated).toBe(true)

		const absentFullBudget = new WorkBudgetTracker({
			maxQueries: 2,
			maxRowsScanned: 100,
			maxRangeFetches: 16,
			maxFallbackPasses: 4,
		})

		const absentFullMetered = createMeteredStatementRunner(stubRunner, absentFullBudget)

		const absentFull = await confirmUniqueCandidateInScope(
			scope,
			["oak ave", "oak st"],
			[
				{ street_canon: "avenue oak", street_norm: "oak ave" },
				{ street_canon: "street oak", street_norm: "oak st" },
			],
			"100",
			8,
			"bare-core",
			async (_table, level, scopeValue, street, number) => {
				const rows = await absentFullMetered.query<{ lat: number; lon: number; address_id: number; source_id: number }>(
					"SELECT lat, lon, address_id, source_id FROM key_postcode WHERE scope = ? AND street = ? AND number = ?",
					[scopeValue, street, number]
				)

				if (!rows.length) return null

				return {
					level,
					scopeValue,
					hits: rows.map((r) => ({
						lat: r.lat,
						lon: r.lon,
						addressID: r.address_id,
						sourceID: r.source_id,
						level,
					})),
					matchedNumber: number,
					numberMatch: "written",
				}
			},
			{ budget: absentFullBudget }
		)

		expect(absentFull).toEqual({ status: "miss" })
		expect(absentFullBudget.snapshot().budgetTruncated).toBe(false)
	})

	it("enforces exactOnly written-postcode written-street full-number mode with 1 query and 0 fallback passes", async () => {
		const { dir, db, lookup } = await lookupOver([
			record("100", "Saint Charles Ave", "12345", "Testville", 40.71),
			record("200", "Blanchard St", "12345", "Testville", 40.72),
		])

		await using _dir = dir
		using _db = db

		// Exact hit uses 1 query and 0 fallback passes.
		const hitBudget = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		const exactHit = await lookup.find({
			street: "Saint Charles Ave",
			number: "100",
			postcode: "12345",
			exactOnly: true,
			budget: hitBudget,
		})

		expect(exactHit).toMatchObject({ level: "postcode", streetMatch: "written", numberMatch: "written" })

		expect(hitBudget.snapshot()).toEqual({
			queries: 1,
			rowsScanned: 1,
			rangeFetches: 0,
			fallbackPasses: 0,
			truncated: false,
			budgetTruncated: false,
			firstDeniedOperation: null,
		})

		// Respelled street variant ("St Charles Ave" vs stored "Saint Charles Ave") is refused in exactOnly mode.
		const respelledBudget = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		const respelledMiss = await lookup.find({
			street: "St Charles Ave",
			number: "100",
			postcode: "12345",
			exactOnly: true,
			budget: respelledBudget,
		})

		expect(respelledMiss).toBeNull()
		expect(respelledBudget.snapshot().queries).toBe(1)
		expect(respelledBudget.snapshot().fallbackPasses).toBe(0)

		// Base house number fallback ("200A" -> "200") and fuzzy typos ("Blanchrd St") are refused in exactOnly mode.
		const variantBudget = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		expect(
			await lookup.find({
				street: "Blanchard St",
				number: "200A",
				postcode: "12345",
				exactOnly: true,
				budget: variantBudget,
			})
		).toBeNull()

		expect(
			await lookup.find({
				street: "Blanchrd St",
				number: "200",
				postcode: "12345",
				exactOnly: true,
				budget: variantBudget,
			})
		).toBeNull()

		expect(variantBudget.snapshot().queries).toBe(2)
		expect(variantBudget.snapshot().fallbackPasses).toBe(0)
	})

	it("shares caller-owned fallback passes without double-charging and avoids phantom queries when range fetches are spent", async () => {
		const { dir, db, lookup } = await lookupOver([record("6840", "Blanchard St", "53213", "Wauwatosa", 43.051)])

		await using _dir = dir
		using _db = db

		// With fallbackPassOwned: true, recovery runs under the outer pass without charging another fallback pass.
		const sharedBudget = new WorkBudgetTracker({
			maxQueries: 64,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 1,
		})

		expect(sharedBudget.allowFallbackPass()).toBe(true)

		const recovered = await lookup.find({
			street: "Blanchrd St",
			number: "6840",
			postcode: "53213",
			localities: ["Wauwatosa"],
			budget: sharedBudget,
			fallbackPassOwned: true,
		})

		expect(recovered).toMatchObject({ level: "postcode", streetMatch: "fuzzy-edit1" })
		expect(sharedBudget.snapshot().fallbackPasses).toBe(1)
		expect(sharedBudget.snapshot().budgetTruncated).toBe(false)

		// A spent range-fetch ceiling marks range_fetch truncated without incrementing queries.
		const rangeSpentBudget = new WorkBudgetTracker({
			maxQueries: 16,
			maxRowsScanned: 10_000,
			maxRangeFetches: 1,
			maxFallbackPasses: 4,
		})

		expect(rangeSpentBudget.allowRangeFetch()).toBe(true)
		expect(rangeSpentBudget.isSpent()).toBe(true)

		const rangeBlocked = await lookup.find({
			street: "Blanchard St",
			number: "6840",
			postcode: "53213",
			budget: rangeSpentBudget,
		})

		expect(rangeBlocked).toBeNull()

		expect(rangeSpentBudget.snapshot()).toEqual({
			queries: 0,
			rowsScanned: 0,
			rangeFetches: 1,
			fallbackPasses: 0,
			truncated: true,
			budgetTruncated: true,
			firstDeniedOperation: "range_fetch",
		})
	})

	it("returns truncated from probeCorroboratedEdit1Postcode when a second street-variant read is denied", async () => {
		const budget = new WorkBudgetTracker({
			maxQueries: 1,
			maxRowsScanned: 100,
			maxRangeFetches: 16,
			maxFallbackPasses: 4,
		})

		const stubRunner: AddressStatementRunner = {
			async query<Row>(_sql: string, params: readonly (string | number)[]): Promise<Row[]> {
				const street = String(params.at(-2) ?? "")

				if (street === "main st") return [{ scope: "12346" }] as Row[]

				return [{ scope: "12347" }] as Row[]
			},
		}

		const metered = createMeteredStatementRunner(stubRunner, budget)

		const outcome = await probeCorroboratedEdit1Postcode(
			metered,
			"US",
			"12345",
			[
				{ street: "main st", streetMatch: "written" },
				{ street: "main street", streetMatch: "respelled" },
			],
			[{ number: "100", match: "written" }],
			8
		)

		expect(outcome).toEqual({ status: "truncated" })
		expect(budget.snapshot().budgetTruncated).toBe(true)
		expect(budget.snapshot().firstDeniedOperation).toBe("query")
	})
})
