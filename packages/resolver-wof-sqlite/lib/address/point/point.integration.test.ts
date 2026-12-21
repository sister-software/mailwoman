// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { createLayerManifestTable, LayerFreshnessPolicy, LayerTier, writeLayerManifest } from "@mailwoman/core/layers"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
	AddressPointSqliteLookup,
	ADDRESS_POINT_COLUMNS,
	type AddressPointDatabase,
	createAddressPointTable,
} from "#address"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	normalizeStreetForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "#labels/street"

/**
 * The street locales of the two registers the fixtures stand for.
 */
const US = streetLocaleForCountry("US")
const FR = streetLocaleForCountry("FR")
const TW = streetLocaleForCountry("TW")
const JP = streetLocaleForCountry("JP")

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

let lookup: AddressPointSqliteLookup

let fullKeys: AddressPointSqliteLookup

let finestKeys: AddressPointSqliteLookup

beforeAll(async () => {
	const dir = fixtures.use(await temporaryDirectory("ap-lookup-")).path
	const path = dir("fixture.db")
	using kdb = new DatabaseClient<AddressPointDatabase>(path)

	await createAddressPointTable(kdb)
	kdb.exec("CREATE INDEX idx_ap_street ON address_point (street_norm, number)")

	const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)

	insert.run(
		"osborne drive",
		"osborne drive",
		"32",
		null,
		"4505",
		"burpengary",
		"Osborne Drive",
		-27.1836,
		152.9567,
		"t",
		"r",
		null,
		null
	)

	insert.run(
		"osborne drive",
		"osborne drive",
		"32-36",
		null,
		"4505",
		"burpengary",
		"Osborne Drive",
		-27.9999,
		152.9999,
		"t",
		"r",
		null,
		null
	)

	insert.run("forest road", "forest road", "19", null, "7250", "trevallyn", "Forest Road", -41.4316, 147.1185, "t", "r")

	const egliseKey = normalizeStreetForKey("Rue de l'Église")

	insert.run(egliseKey, egliseKey, "3 a", null, "67530", "boersch", "Rue de l'Église", 48.4771, 7.4433, "t", "r")

	const republiqueKey = normalizeStreetForKey("Rue de la République")

	insert.run(
		republiqueKey,
		republiqueKey,
		"10",
		null,
		"77170",
		"servon",
		"Rue de la République",
		48.718479,
		2.587971,
		"ban:fr",
		"r",
		null,
		null
	)

	const teichKey = normalizeStreetForKey("Teichstraße")
	insert.run(teichKey, teichKey, "3", null, "04509", "werlitzsch", "Teichstraße", 51.4367, 12.1958, "osm", "r")
	insert.run(teichKey, teichKey, "3", null, "04509", "krensitz", "Teichstraße", 51.52, 12.45, "osm", "r")

	insert.run("mill lane", "mill lane", "7", null, null, null, "Mill Lane", 51.5, -0.1, "osm", "r")

	// OSM rows whose `locality_norm` is an Ortsteil or the short form of a disambiguated place name.
	const teschenerKey = normalizeStreetForKey("Teschener Weg")

	insert.run(
		teschenerKey,
		teschenerKey,
		"5",
		null,
		"14163",
		"zehlendorf",
		"Teschener Weg",
		52.4467,
		13.2432,
		"osm",
		"r"
	)

	const krankenhausKey = normalizeStreetForKey("Krankenhausstraße")

	insert.run(
		krankenhausKey,
		krankenhausKey,
		"9",
		null,
		"02991",
		"lauta",
		"Krankenhausstraße",
		51.4467,
		14.1067,
		"osm",
		"r"
	)

	// A neighboring place holds one postcode key, and the queried place's own row has no postcode.
	const dorfKey = normalizeStreetForKey("Dorfstraße")
	insert.run(dorfKey, dorfKey, "2", null, "04509", "werlitzsch", "Dorfstraße", 51.4367, 12.1958, "osm", "r")
	insert.run(dorfKey, dorfKey, "2", null, null, "schonwolkau", "Dorfstraße", 51.4835, 12.4999, "osm", "r")

	const airportKey = normalizeStreetForKey("Airport Pkwy")

	insert.run(
		airportKey,
		airportKey,
		"4900",
		null,
		"75001",
		"addi",
		"AIRPORT Parkway",
		32.965477444,
		-96.82785054,
		"overture:NAD",
		"r",
		null,
		null
	)

	insert.run(
		"sunny slope avenue",
		"sunny slope avenue",
		"n 3971",
		null,
		"53011",
		"cascade",
		"Sunny Slope Avenue",
		43.684,
		-88.163,
		"t",
		"r",
		null,
		null
	)

	insert.run(
		"sunny slope avenue",
		"sunny slope avenue",
		"w145",
		null,
		"53011",
		"cascade",
		"Sunny Slope Avenue",
		43.685,
		-88.164,
		"t",
		"r",
		null,
		null
	)

	insert.run(
		"old volcano road",
		"old volcano road",
		"194074",
		null,
		"96785",
		"volcano",
		"OLD VOLCANO RD",
		19.4257922,
		-155.238827,
		"t",
		"r",
		null,
		null
	)

	insert.run(
		"old volcano road",
		"old volcano road",
		"89",
		null,
		"96785",
		"volcano",
		"OLD VOLCANO RD",
		19.5,
		-155.3,
		"t",
		"r",
		null,
		null
	)

	insert.run(
		"north state road 245",
		"north state road 245",
		"69",
		null,
		"47579",
		"mariah hill",
		"North State Road 245",
		38.11519,
		-86.909451,
		"t",
		"r",
		null,
		null
	)

	lookup = new AddressPointSqliteLookup(path, { streetLocale: US })
	fullKeys = new AddressPointSqliteLookup(path, { streetLocale: US, localityKeys: "full" })
	finestKeys = new AddressPointSqliteLookup(path, { streetLocale: US, localityKeys: "full", localityLevel: "finest" })
})

describe("AddressPointSqliteLookup", () => {
	it("searches around a locality only where the street index exists", async () => {
		const path = fixtures.use(await temporaryDirectory("ap-bbox-")).path("fixture.db")
		const bbox = { minLat: 36, maxLat: 37, minLon: -116, maxLon: -115 }
		const query = { street: "Duneville St", number: "1985", locality: "Las Vegas", bbox }

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(db)

			db.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`).run(
				"duneville street",
				"duneville street",
				"1985",
				null,
				null,
				null,
				"DUNEVILLE ST",
				36.1501484,
				-115.2215886,
				"t",
				"r",
				null,
				null
			)
		}

		{
			using unindexed = new AddressPointSqliteLookup(path, { streetLocale: US })

			expect(unindexed.find(query)).toBeNull()
		}

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			db.exec("CREATE INDEX idx_ap_street ON address_point (street_norm, number)")
		}

		using indexed = new AddressPointSqliteLookup(path, { streetLocale: US })

		expect(indexed.find(query)?.lat).toBe(36.1501484)
	})

	it("answers an exact (street, number) within the postcode scope", () => {
		expect(lookup.find({ street: "Osborne Drive", number: "32", postcode: "4505", bbox: null })?.lat).toBe(-27.1836)
	})

	it("prefers a verbatim range key over the low-end fallback", () => {
		expect(lookup.find({ street: "Osborne Drive", number: "32-36", postcode: "4505", bbox: null })?.lat).toBe(-27.9999)
	})

	it("matches a hyphenated number against its stored unhyphenated form", () => {
		expect(lookup.find({ street: "Old Volcano Rd", number: "19-4074", postcode: "96785", bbox: null })?.lat).toBe(
			19.4257922
		)
	})

	it("matches a compass-led grid number across both spacings", () => {
		const find = (number: string) =>
			lookup.find({ street: "Sunny Slope Ave", number, postcode: "53011", bbox: null })?.lat

		expect(find("N3971")).toBe(43.684)
		expect(find("N 3971")).toBe(43.684)
		expect(find("W145")).toBe(43.685)
		expect(find("W 145")).toBe(43.685)
	})

	it("reads a short hyphenated step as a range and leaves the joined house alone", () => {
		expect(lookup.find({ street: "Old Volcano Rd", number: "8-9", postcode: "96785", bbox: null })).toBeNull()
	})

	it("matches a written state route against the spelling the source stores", () => {
		expect(lookup.find({ street: "IN-245", number: "69", postcode: "47579", bbox: null })?.lat).toBe(38.11519)
	})

	it("reads a street name that opens with two letters as no route", () => {
		expect(lookup.find({ street: "Elm 245", number: "69", postcode: "47579", bbox: null })).toBeNull()
	})

	it("falls back to the range's low end when the range key misses", () => {
		expect(lookup.find({ street: "Forest Road", number: "19-21", postcode: "7250", bbox: null })?.lat).toBe(-41.4316)

		expect(lookup.find({ street: "Forest Road", number: "19-21", locality: "Trevallyn", bbox: null })?.lat).toBe(
			-41.4316
		)
	})

	it("stays null when neither the range key nor its low end exists", () => {
		expect(lookup.find({ street: "Forest Road", number: "23-25", postcode: "7250", bbox: null })).toBeNull()
	})

	it("never treats a plain number as a range", () => {
		expect(lookup.find({ street: "Forest Road", number: "21", postcode: "7250", bbox: null })).toBeNull()
	})

	it("bridges letter-suffix spacing in both directions, then falls to the base number", () => {
		expect(lookup.find({ street: "Rue de l'Église", number: "3a", postcode: "67530", bbox: null })).toMatchObject({
			lat: 48.4771,
			matchedNumber: "3 a",
			numberMatch: "respelled",
		})

		expect(lookup.find({ street: "Rue de l'Église", number: "3 a", postcode: "67530", bbox: null })).toMatchObject({
			lat: 48.4771,
			matchedNumber: "3 a",
			numberMatch: "written",
		})

		expect(lookup.find({ street: "Forest Road", number: "19a", postcode: "7250", bbox: null })).toMatchObject({
			lat: -41.4316,
			matchedNumber: "19",
			numberMatch: "base",
		})

		expect(lookup.find({ street: "Rue de l'Église", number: "4a", postcode: "67530", bbox: null })).toBeNull()
	})

	it("never range-splits or suffix-folds the unit-containing and box shapes", () => {
		expect(lookup.find({ street: "Osborne Drive", number: "5/32", postcode: "4505", bbox: null })).toBeNull()

		expect(lookup.find({ street: "Osborne Drive", number: "32 1/2", postcode: "4505", bbox: null })).toBeNull()

		expect(lookup.find({ street: "Osborne Drive", number: "unit 32", postcode: "4505", bbox: null })).toBeNull()
		expect(lookup.find({ street: "Osborne Drive", number: "apt 3a", postcode: "4505", bbox: null })).toBeNull()

		expect(lookup.find({ street: "PO Box", number: "123-125", postcode: "4505", bbox: null })).toBeNull()
	})

	it("carries the register row's own locality and postcode on the hit", () => {
		const hit = lookup.find({ street: "Osborne Drive", number: "32", postcode: "4505", bbox: null })

		expect(hit?.localityNorm).toBe("burpengary")
		expect(hit?.postcode).toBe("4505")
	})
})

describe("The bbox fall-through's scope contradiction", () => {
	const parisBox = { minLat: 48.5, maxLat: 49.1, minLon: 2, maxLon: 2.8 }

	it("refuses a row whose own postcode names a different place than the query's", () => {
		expect(
			fullKeys.find({
				street: "Rue de la République",
				number: "10",
				postcode: "75008",
				locality: "Paris",
				bbox: parisBox,
			})
		).toBeNull()
	})

	it("refuses a row whose own locality disagrees when the query names no postcode", () => {
		expect(
			fullKeys.find({ street: "Rue de la République", number: "10", locality: "Paris", bbox: parisBox })
		).toBeNull()
	})

	it("still answers a scope-less point inside the box, and a scoped row through its scoped rung", () => {
		const londonBox = { minLat: 51.4, maxLat: 51.6, minLon: -0.2, maxLon: 0 }

		expect(fullKeys.find({ street: "Mill Lane", number: "7", locality: "London", bbox: londonBox })?.lat).toBe(51.5)

		expect(fullKeys.find({ street: "Rue de la République", number: "10", postcode: "77170", bbox: null })?.lat).toBe(
			48.718479
		)
	})
})

describe("The postcode rung's locality contradiction", () => {
	it("answers the row whose locality agrees, whichever village the query names", () => {
		expect(
			fullKeys.find({ street: "Teichstraße", number: "3", postcode: "04509", locality: "Krensitz", bbox: null })?.lat
		).toBe(51.52)

		expect(
			fullKeys.find({ street: "Teichstraße", number: "3", postcode: "04509", locality: "Werlitzsch", bbox: null })?.lat
		).toBe(51.4367)
	})

	it("answers nothing when the query names a third place under the same postcode — admin is the better answer", () => {
		expect(
			fullKeys.find({ street: "Teichstraße", number: "3", postcode: "04509", locality: "Schönwölkau", bbox: null })
		).toBeNull()
	})

	it("keeps answering by postcode alone when the query names no locality", () => {
		expect(fullKeys.find({ street: "Teichstraße", number: "3", postcode: "04509", bbox: null })).not.toBeNull()
	})

	it("Never refuses on the locality under the US extract, whose keys are abbreviated ( follow-up)", () => {
		const hit = lookup.find({
			street: "Airport Pkwy",
			number: "4900",
			postcode: "75001",
			locality: "Addison",
			bbox: null,
		})

		expect(hit?.lat).toBe(32.965477444)
		expect(hit?.localityNorm).toBe("addi")

		expect(
			lookup.find({ street: "Airport Pkwy", number: "4900", postcode: "75001", locality: "Dallas", bbox: null })?.lat
		).toBe(32.965477444)
	})

	it("holds a full-name extract to the locality it names", () => {
		expect(
			fullKeys.find({ street: "Airport Pkwy", number: "4900", postcode: "75001", locality: "Dallas", bbox: null })
		).toBeNull()
	})
})

describe("A stored locality that names part of the query's place", () => {
	const berlinBox = { minLat: 52.27, maxLat: 52.77, minLon: 13.15, maxLon: 13.65 }

	it("answers an Ortsteil row in a finest-level extract when it is the only place holding the postcode key", () => {
		expect(
			finestKeys.find({ street: "Teschener Weg", number: "5", postcode: "14163", locality: "Berlin", bbox: berlinBox })
				?.lat
		).toBe(52.4467)

		expect(
			finestKeys.find({ street: "Teschener Weg", number: "5", postcode: "14163", locality: "Berlin", bbox: null })?.lat
		).toBe(52.4467)
	})

	it("refuses that row when it lies outside the box around the query's locality", () => {
		const elsewhere = { minLat: 50, maxLat: 50.5, minLon: 8, maxLon: 8.5 }

		expect(
			finestKeys.find({ street: "Teschener Weg", number: "5", postcode: "14163", locality: "Berlin", bbox: elsewhere })
		).toBeNull()
	})

	it("refuses that row in a place-level extract, where a different stored locality is a different place", () => {
		expect(
			fullKeys.find({ street: "Teschener Weg", number: "5", postcode: "14163", locality: "Berlin", bbox: berlinBox })
		).toBeNull()
	})

	it("still refuses a postcode key that two places share", () => {
		expect(
			finestKeys.find({ street: "Teichstraße", number: "3", postcode: "04509", locality: "Schönwölkau", bbox: null })
		).toBeNull()
	})

	it("answers a row whose locality is the leading words of the query's disambiguated place name", () => {
		expect(
			fullKeys.find({
				street: "Krankenhausstraße",
				number: "9",
				postcode: "02991",
				locality: "Lauta b Hoyerswerda",
				bbox: null,
			})?.lat
		).toBe(51.4467)
	})

	it("compares the leading words at a word boundary in the bbox fall-through", () => {
		const lautaBox = { minLat: 51.3, maxLat: 51.6, minLon: 13.9, maxLon: 14.3 }

		expect(
			fullKeys.find({ street: "Krankenhausstraße", number: "9", locality: "Lauta b Hoyerswerda", bbox: lautaBox })?.lat
		).toBe(51.4467)

		expect(
			fullKeys.find({ street: "Krankenhausstraße", number: "9", locality: "Lautabach", bbox: lautaBox })
		).toBeNull()
	})

	it("prefers the queried place's own row over a neighboring place's postcode row", () => {
		expect(
			finestKeys.find({ street: "Dorfstraße", number: "2", postcode: "04509", locality: "Schönwölkau", bbox: null })
				?.lat
		).toBe(51.4835)
	})
})

describe("a zh extract — the Taiwanese register keyed by 縣市 + 鄉鎮市區", () => {
	let zh: AddressPointSqliteLookup

	beforeAll(async () => {
		const dir = fixtures.use(await temporaryDirectory("ap-lookup-zh-")).path
		const path = dir("tw.db")
		using kdb = new DatabaseClient<AddressPointDatabase>(path)

		await createAddressPointTable(kdb)
		kdb.exec("CREATE INDEX idx_ap_street ON address_point (street_norm, number)")

		const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)

		const rows: Array<[string, string, string, string | null, string]> = [
			["臺北市中正區", "重慶南路一段", "１２２號", null, "建國里"],
			["臺北市", "凱達格蘭大道", "１號", null, "建國里"],
			["基隆市中正區", "中正路", "１２２號", null, "正義里"],
			["高雄市旗津區", "旗下巷", "１４", "之１２號", "旗下里"],
		]

		for (const [scope, street, number, unit, village] of rows) {
			const streetNorm = normalizeStreetForKeyLocale(street, TW)

			insert.run(
				streetNorm,
				streetNorm,
				normalizeHouseNumberForKey(number, TW),
				unit,
				null,
				normalizeLocalityForKeyLocale(scope, TW),
				street,
				scope.startsWith("臺北") ? 25.0399658 : scope.startsWith("基隆") ? 25.1283 : 22.6133451,
				scope.startsWith("臺北") ? 121.5124584 : scope.startsWith("基隆") ? 121.7419 : 120.2650804,
				"overture:OpenAddresses/Taipei City Government Civil Affairs Bureau",
				"2026-06-17.0",
				village,
				null
			)
		}

		zh = fixtures.use(new AddressPointSqliteLookup(path, { streetLocale: TW }))
	})

	it("answers the parse's region + subregion as the scope, with the common 台 for the register's 臺", () => {
		const hit = zh.find({ street: "重慶南路一段", number: "122號", region: "台北市", subregion: "中正區", bbox: null })

		expect(hit).toMatchObject({ lat: 25.0399658, lon: 121.5124584, localityNorm: "台北市中正區" })
	})

	it("keeps the two 中正區 apart: Keelung's 中正路 122 is not Taipei's", () => {
		expect(zh.find({ street: "中正路", number: "122號", region: "台北市", subregion: "中正區", bbox: null })).toBeNull()

		expect(zh.find({ street: "中正路", number: "122", region: "基隆市", subregion: "中正區", bbox: null })?.lat).toBe(
			25.1283
		)
	})

	it("answers the parse's locality + subregion as the scope, with bare locality as fallback", () => {
		const composed = zh.find({
			street: "重慶南路一段",
			number: "122號",
			locality: "台北市",
			subregion: "中正區",
			bbox: null,
		})

		expect(composed).toMatchObject({ lat: 25.0399658, lon: 121.5124584, localityNorm: "台北市中正區" })

		// Composed key still keeps Keelung's 中正區 separate from Taipei's.
		expect(
			zh.find({ street: "中正路", number: "122號", locality: "台北市", subregion: "中正區", bbox: null })
		).toBeNull()

		expect(
			zh.find({ street: "中正路", number: "122號", locality: "基隆市", subregion: "中正區", bbox: null })?.lat
		).toBe(25.1283)

		// Bare locality remains an exact fallback when a row stores only the city name.
		expect(
			zh.find({ street: "凱達格蘭大道", number: "1號", locality: "台北市", subregion: "中正區", bbox: null })
		).toMatchObject({ lat: 25.0399658, localityNorm: "台北市" })
	})

	it("accepts spaceless Han prefix agreement in bbox fallback without crossing cities or districts", () => {
		const taipeiBox = { minLat: 24.9, maxLat: 25.2, minLon: 121.4, maxLon: 121.8 }

		// Bare city locality agrees with city+district row under Han morphology.
		expect(zh.find({ street: "重慶南路一段", number: "122號", locality: "台北市", bbox: taipeiBox })).toMatchObject({
			lat: 25.0399658,
			localityNorm: "台北市中正區",
		})

		// Different city is rejected even inside the same bounding box.
		expect(zh.find({ street: "重慶南路一段", number: "122號", locality: "新北市", bbox: taipeiBox })).toBeNull()

		// Different district in the same city is rejected inside the bounding box.
		expect(
			zh.find({ street: "重慶南路一段", number: "122號", locality: "台北市", subregion: "信義區", bbox: taipeiBox })
		).toBeNull()
	})

	it("falls from a sub-number to its base number, in either written order including double-號", () => {
		const scope = { region: "高雄市", subregion: "旗津區" }

		expect(zh.find({ street: "旗下巷", number: "14之12號", ...scope, bbox: null })?.lat).toBe(22.6133451)
		expect(zh.find({ street: "旗下巷", number: "14號之12", ...scope, bbox: null })?.lat).toBe(22.6133451)
		expect(zh.find({ street: "旗下巷", number: "14號之12號", ...scope, bbox: null })?.lat).toBe(22.6133451)
		expect(zh.find({ street: "旗下巷", number: "１４號之１２號", ...scope, bbox: null })?.lat).toBe(22.6133451)
		expect(zh.find({ street: "旗下巷", number: "１４號之１２", ...scope, bbox: null })?.lat).toBe(22.6133451)

		expect(zh.find({ street: "旗下巷", number: "14附3號", ...scope, bbox: null })?.lat).toBe(22.6133451)
		expect(zh.find({ street: "旗下巷", number: "14號附3號", ...scope, bbox: null })?.lat).toBe(22.6133451)
		expect(zh.find({ street: "旗下巷", number: "14之12附1號", ...scope, bbox: null })?.lat).toBe(22.6133451)
	})

	it("matches the stored pair by its tail when the line names only the 鄉鎮市區", () => {
		expect(zh.find({ street: "重慶南路一段", number: "122號", subregion: "中正區", bbox: null })?.lat).toBe(25.0399658)
		expect(zh.find({ street: "中正路", number: "122號", subregion: "中正區", bbox: null })?.lat).toBe(25.1283)
		expect(zh.find({ street: "中正路", number: "122號", subregion: "信義區", bbox: null })).toBeNull()
	})

	it("a scope-less query misses rather than answering the first row of the street", () => {
		expect(zh.find({ street: "重慶南路一段", number: "122號", bbox: null })).toBeNull()
	})
})

describe("an fr extract — French repetition indexes and matched-number provenance (#3511)", () => {
	let fr: AddressPointSqliteLookup

	beforeAll(async () => {
		const dir = fixtures.use(await temporaryDirectory("ap-lookup-fr-")).path
		const path = dir("fr.db")
		using kdb = new DatabaseClient<AddressPointDatabase>(path)

		await createAddressPointTable(kdb)

		const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)
		const lyonnais = normalizeStreetForKeyLocale("Rue des Lyonnais", FR)
		const baseOnly = normalizeStreetForKeyLocale("Rue Berthollet", FR)

		insert.run(
			lyonnais,
			lyonnais,
			"3",
			null,
			"75005",
			"paris",
			"Rue des Lyonnais",
			48.837955,
			2.347238,
			"ban:fr",
			"2026-11-01",
			null,
			null
		)

		insert.run(
			lyonnais,
			lyonnais,
			"3 b",
			null,
			"75005",
			"paris",
			"Rue des Lyonnais",
			48.838023,
			2.347122,
			"ban:fr",
			"2026-11-01",
			null,
			null
		)

		insert.run(
			baseOnly,
			baseOnly,
			"3",
			null,
			"75005",
			"paris",
			"Rue Berthollet",
			48.8391,
			2.3465,
			"ban:fr",
			"2026-11-01",
			null,
			null
		)

		fr = fixtures.use(new AddressPointSqliteLookup(path, { streetLocale: FR }))
	})

	it("records numberMatch: written when the query matches the stored repetition spelling verbatim", () => {
		expect(
			fr.find({ street: "Rue des Lyonnais", number: "3 b", postcode: "75005", locality: "Paris", bbox: null })
		).toMatchObject({
			lat: 48.838023,
			lon: 2.347122,
			matchedNumber: "3 b",
			numberMatch: "written",
		})
	})

	it("answers 3bis from BAN's 3 b row with numberMatch: respelled", () => {
		expect(
			fr.find({ street: "Rue des Lyonnais", number: "3bis", postcode: "75005", locality: "Paris", bbox: null })
		).toMatchObject({
			lat: 48.838023,
			lon: 2.347122,
			matchedNumber: "3 b",
			numberMatch: "respelled",
		})
	})

	it("falls back to the base number when no repetition spelling exists, with numberMatch: base", () => {
		expect(
			fr.find({ street: "Rue Berthollet", number: "3bis", postcode: "75005", locality: "Paris", bbox: null })
		).toMatchObject({
			lat: 48.8391,
			lon: 2.3465,
			matchedNumber: "3",
			numberMatch: "base",
		})
	})
})

describe("AddressPointSqliteLookup.hasStreetNear", () => {
	it("checks H3-indexed street proximity within radiusM and returns false when idx_ap_h3 is absent", async () => {
		const dir = fixtures.use(await temporaryDirectory("mw-ap-h3-"))
		const path = dir.path("points.db")
		const GB = streetLocaleForCountry("GB")

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(db)
			db.exec("ALTER TABLE address_point ADD COLUMN h3_cell INTEGER NOT NULL DEFAULT 0")

			const lat = 53.4801791
			const lon = -2.2396132
			const h3 = shortCellToInt(latLngToCell(lat, lon, 9))
			const streetNorm = normalizeStreetForKeyLocale("New York Street", GB)

			db.prepare(
				`INSERT INTO address_point (${ADDRESS_POINT_COLUMNS.join(", ")}, h3_cell)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			).run(
				streetNorm,
				streetNorm,
				"1",
				null,
				"M1 4HD",
				"manchester",
				"New York Street",
				lat,
				lon,
				"osm",
				"r",
				null,
				null,
				h3
			)
		}

		{
			using unindexed = new AddressPointSqliteLookup(path, { streetLocale: GB })

			expect(unindexed.hasStreetNear({ street: "New York Street", lat: 53.48017058, lon: -2.2395416 })).toBe(false)
		}

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			db.exec("CREATE INDEX idx_ap_h3 ON address_point (h3_cell)")
		}

		using indexed = new AddressPointSqliteLookup(path, { streetLocale: GB })

		expect(indexed.hasStreetNear({ street: "New York Street", lat: 53.48017058, lon: -2.2395416 })).toBe(true)
		expect(indexed.hasStreetNear({ street: "New York St", lat: 53.48017058, lon: -2.2395416 })).toBe(true)
		expect(indexed.hasStreetNear({ street: "Oxford Street", lat: 53.48017058, lon: -2.2395416 })).toBe(false)
		expect(indexed.hasStreetNear({ street: "New York Street", lat: 53.7983948, lon: -1.5485314 })).toBe(false)
	})

	it("aggregates a street centroid within a postcode or locality and refuses postcode misses or >25 km spans", async () => {
		await using dir = await temporaryDirectory("mw-ap-centroid-")
		const path = dir.path("ap.db")

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(db)

			const insert = db.prepare(
				`INSERT INTO address_point (${ADDRESS_POINT_COLUMNS.join(", ")})
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)

			const sandra = normalizeStreetForKeyLocale("Sandra Place", US)
			const wide = normalizeStreetForKeyLocale("Highway One", US)
			const bredager = normalizeStreetForKeyLocale("Bredagervej", US)

			insert.run(
				sandra,
				sandra,
				"2",
				null,
				"6106",
				"welshpool",
				"Sandra Place",
				-31.9835,
				115.929,
				"gnaf:au",
				"r",
				null,
				null
			)

			insert.run(
				sandra,
				sandra,
				"6",
				null,
				"6106",
				"welshpool",
				"Sandra Place",
				-31.9845,
				115.93,
				"gnaf:au",
				"r",
				null,
				null
			)

			insert.run(wide, wide, "1", null, "6000", "perth", "Highway One", -31.9, 115.8, "gnaf:au", "r", null, null)
			insert.run(wide, wide, "999", null, "6000", "perth", "Highway One", -32.3, 115.8, "gnaf:au", "r", null, null)

			insert.run(
				bredager,
				bredager,
				"15",
				null,
				"4050",
				"skibby",
				"Bredagervej",
				55.7766,
				11.983,
				"overture:dk",
				"r",
				null,
				null
			)
		}

		using centroidLookup = new AddressPointSqliteLookup(path, { streetLocale: US, localityLevel: "finest" })

		const byPostcode = centroidLookup.findStreetCentroid({
			street: "Sandra Place",
			postcode: "6106",
			locality: "Welshpool",
		})

		expect(byPostcode).not.toBeNull()
		expect(byPostcode!.lat).toBeCloseTo(-31.984, 5)
		expect(byPostcode!.lon).toBeCloseTo(115.9295, 5)
		expect(byPostcode!.uncertaintyM).toBeGreaterThanOrEqual(50)

		// Falls back to locality only when no postcode is stated.
		const byLocality = centroidLookup.findStreetCentroid({ street: "Sandra Pl", locality: "Welshpool" })

		expect(byLocality?.lat).toBeCloseTo(-31.984, 5)

		// Never ignores a stated postcode that misses.
		expect(
			centroidLookup.findStreetCentroid({ street: "Sandra Place", postcode: "9999", locality: "Welshpool" })
		).toBeNull()

		// Rejects streets spanning more than 25 km.
		expect(centroidLookup.findStreetCentroid({ street: "Highway One", postcode: "6000", locality: "Perth" })).toBeNull()

		// Under localityLevel: "finest", a unique-in-postcode street answers even when the line's village name differs.
		const village = centroidLookup.findStreetCentroid({ street: "Bredagervej", postcode: "4050", locality: "Onsved" })

		expect(village?.lat).toBeCloseTo(55.7766, 5)
	})

	it("keeps blank-scope bbox rows inside query.extent, ranks inside rows by unit and distance, and keeps rural postcode matches outside extent", async () => {
		const path = fixtures.use(await temporaryDirectory("ap-blank-bbox-")).path("fixture.db")

		// Clamart extent (~4.1 km × 4.7 km) and postcode-widened ±0.25° search box (~55 km × 36 km).
		const clamartNear = { lat: 48.799, lon: 2.263 }
		const clamartExtent = { minLat: 48.778, maxLat: 48.815, minLon: 2.23, maxLon: 2.295 }

		const clamartWidenedBbox = {
			minLat: clamartNear.lat - 0.25,
			maxLat: clamartNear.lat + 0.25,
			minLon: clamartNear.lon - 0.25,
			maxLon: clamartNear.lon + 0.25,
		}

		// Paris 16e blank-scope row (~7.0 km north of Clamart, inside widened bbox but outside Clamart extent).
		const paris16 = { lat: 48.862, lon: 2.261 }
		// Two blank-scope rows inside Clamart plus one closer unit row to verify non-unit and distance ranking.
		const clamartFar = { lat: 48.813, lon: 2.29 }
		const clamartClose = { lat: 48.801, lon: 2.264 }
		const clamartCloserUnit = { lat: 48.7991, lon: 2.2631 }

		// Rural US town extent vs widened postcode box.
		const ruralNear = { lat: 44.1, lon: -90.5 }
		const ruralExtent = { minLat: 44.08, maxLat: 44.12, minLon: -90.52, maxLon: -90.48 }
		const ruralWidenedBbox = { minLat: 43.85, maxLat: 44.35, minLon: -90.75, maxLon: -90.25 }
		const ruralOutside = { lat: 44.24, lon: -90.64 }

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(db)
			db.exec("CREATE INDEX idx_ap_street ON address_point (street_norm, number)")

			const insert = db.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)
			const boileau = normalizeStreetForKeyLocale("Rue Boileau", FR)
			const pasteur = normalizeStreetForKeyLocale("Rue Pasteur", FR)
			const countyRd = normalizeStreetForKeyLocale("County Road A", US)

			// Only a Paris 16e blank-scope row exists for 11 Rue Boileau.
			insert.run(
				boileau,
				boileau,
				"11",
				null,
				"",
				"",
				"Rue Boileau",
				paris16.lat,
				paris16.lon,
				"openstreetmap:fr#recovered",
				"r",
				null,
				null
			)

			// For 11 Rue Pasteur: insert farther row first, then closer unit row, then closer non-unit row,
			// plus an outside-extent Paris row, so arbitrary B-tree LIMIT 1 order would pick the wrong row.
			insert.run(
				pasteur,
				pasteur,
				"11",
				null,
				"",
				"",
				"Rue Pasteur",
				paris16.lat,
				paris16.lon,
				"openstreetmap:fr#recovered",
				"r",
				null,
				null
			)

			insert.run(
				pasteur,
				pasteur,
				"11",
				null,
				"",
				"",
				"Rue Pasteur",
				clamartFar.lat,
				clamartFar.lon,
				"openstreetmap:fr#recovered",
				"r",
				null,
				null
			)

			insert.run(
				pasteur,
				pasteur,
				"11",
				"apt 2",
				"",
				"",
				"Rue Pasteur",
				clamartCloserUnit.lat,
				clamartCloserUnit.lon,
				"openstreetmap:fr#recovered",
				"r",
				null,
				null
			)

			insert.run(
				pasteur,
				pasteur,
				"11",
				null,
				"",
				"",
				"Rue Pasteur",
				clamartClose.lat,
				clamartClose.lon,
				"openstreetmap:fr#recovered",
				"r",
				null,
				null
			)

			// Rural US ZIP row outside the town's own extent with a ZIP+4 postcode.
			// Exact `#byPostcode` misses it, and `#byBbox` accepts it because `postcodesAgree`.
			insert.run(
				countyRd,
				countyRd,
				"420",
				null,
				"54615-1234",
				"",
				"County Road A",
				ruralOutside.lat,
				ruralOutside.lon,
				"overture:NAD",
				"r",
				null,
				null
			)
		}

		using frLookup = new AddressPointSqliteLookup(path, { streetLocale: FR, localityKeys: "full" })

		// 11 Rue Boileau, 92140 Clamart must refuse the Paris 16e blank-scope row outside Clamart's extent.
		expect(
			frLookup.find({
				street: "Rue Boileau",
				number: "11",
				postcode: "92140",
				locality: "Clamart",
				near: clamartNear,
				bbox: clamartWidenedBbox,
				extent: clamartExtent,
			})
		).toBeNull()

		// Inside Clamart's extent, the nearest non-unit blank-scope row wins over farther rows and unit siblings.
		const insideHit = frLookup.find({
			street: "Rue Pasteur",
			number: "11",
			postcode: "92140",
			locality: "Clamart",
			near: clamartNear,
			bbox: clamartWidenedBbox,
			extent: clamartExtent,
		})

		expect(insideHit?.lat).toBeCloseTo(clamartClose.lat, 6)
		expect(insideHit?.lon).toBeCloseTo(clamartClose.lon, 6)

		// Without `near`, ranking falls back to the center of `extent`.
		const centerRanked = frLookup.find({
			street: "Rue Pasteur",
			number: "11",
			postcode: "92140",
			locality: "Clamart",
			bbox: clamartWidenedBbox,
			extent: clamartExtent,
		})

		expect(centerRanked?.lat).toBeCloseTo(clamartClose.lat, 6)

		// Rural US ZIP row outside the town's own extent still matches when its postcode agrees.
		using usLookup = new AddressPointSqliteLookup(path, { streetLocale: US })

		const ruralHit = usLookup.find({
			street: "County Road A",
			number: "420",
			postcode: "54615",
			locality: "Black River Falls",
			near: ruralNear,
			bbox: ruralWidenedBbox,
			extent: ruralExtent,
		})

		expect(ruralHit?.lat).toBeCloseTo(ruralOutside.lat, 6)
		expect(ruralHit?.lon).toBeCloseTo(ruralOutside.lon, 6)
	})

	it("composes prefecture and municipality for Japanese block addresses and probes Kanji chōme and centroids", async () => {
		const path = fixtures.use(await temporaryDirectory("ap-jp-block-")).path("address-points-jp.db")

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(db)

			const insert = db.prepare(
				"INSERT INTO address_point (street_norm, street_key, number, unit, postcode, locality_norm, street_raw, lat, lon, source, release, admin_code, certified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
			)

			const rows: Array<[scope: string, street: string, number: string, lat: number, lon: number]> = [
				["愛知県江南市", "東野町河原", "55-7", 35.337069, 136.850966],
				["新潟県新潟市秋葉区", "金津", "1733-8", 37.768123, 139.123456],
				["愛知県半田市", "鴉根町二丁目", "12-7", 34.8921, 136.9352],
				["茨城県つくばみらい市", "小絹", "1363-9", 36.0123, 140.0234],
				["茨城県つくばみらい市", "西楢戸", "10-9", 35.991, 140.011],
				["茨城県つくばみらい市", "西楢戸", "20-9", 35.993, 140.013],
			]

			for (const [scope, street, number, lat, lon] of rows) {
				const streetNorm = normalizeStreetForKeyLocale(street, JP)

				insert.run(
					streetNorm,
					streetNorm,
					normalizeHouseNumberForKey(number, JP),
					null,
					"",
					normalizeLocalityForKeyLocale(scope, JP),
					street,
					lat,
					lon,
					"overture:OpenAddresses/Japanese Ministry of Land, Infrastructure and Transport",
					"2026-06-17.0",
					null,
					null
				)
			}
		}

		using jpLookup = new AddressPointSqliteLookup(path, { streetLocale: JP, localityLevel: "finest" })

		const konan = jpLookup.find({
			street: "東野町河原",
			number: "55-7",
			region: "愛知県",
			subregion: "江南市",
			bbox: null,
		})

		expect(konan?.lat).toBeCloseTo(35.337069, 6)
		expect(konan?.lon).toBeCloseTo(136.850966, 6)
		expect(konan?.streetMatch).toBe("written")

		const wardHit = jpLookup.find({
			street: "金津",
			number: "1733-8",
			region: "新潟県",
			subregion: "新潟市秋葉区",
			bbox: null,
		})

		expect(wardHit?.lat).toBeCloseTo(37.768123, 6)

		const chomeHit = jpLookup.find({
			street: "鴉根町2丁目",
			number: "12-7",
			region: "愛知県",
			subregion: "半田市",
			bbox: null,
		})

		expect(chomeHit?.lat).toBeCloseTo(34.8921, 5)
		expect(chomeHit?.streetMatch).toBe("respelled")

		const voicedKanaHit = jpLookup.find({
			street: "小絹",
			number: "1363-9",
			region: "茨城県",
			subregion: "つくばみらい市",
			bbox: null,
		})

		expect(voicedKanaHit?.lat).toBeCloseTo(36.0123, 5)

		const centroid = jpLookup.findStreetCentroid({
			street: "西楢戸",
			region: "茨城県",
			subregion: "つくばみらい市",
		})

		expect(centroid?.lat).toBeCloseTo(35.992, 5)
		expect(centroid?.lon).toBeCloseTo(140.012, 5)

		const centroidWithPostcode = jpLookup.findStreetCentroid({
			street: "西楢戸",
			postcode: "300-2436",
			region: "茨城県",
			subregion: "つくばみらい市",
		})

		expect(centroidWithPostcode?.lat).toBeCloseTo(35.992, 5)

		// When `locality` holds only the subregion (`つくばみらい市`) alongside `region` + `subregion`,
		// findStreetCentroid must still compose `region + subregion` (`茨城県つくばみらい市`).
		const centroidWithSubregionLocality = jpLookup.findStreetCentroid({
			street: "西楢戸",
			locality: "つくばみらい市",
			region: "茨城県",
			subregion: "つくばみらい市",
		})

		expect(centroidWithSubregionLocality?.lat).toBeCloseTo(35.992, 5)
		expect(centroidWithSubregionLocality?.lon).toBeCloseTo(140.012, 5)
	})

	it("resolves Italian slash sub-numbers, alternate localities, and subregion fallback without overriding a primary locality hit (#3803)", async () => {
		const IT = streetLocaleForCountry("IT")
		const path = fixtures.use(await temporaryDirectory("ap-it-comune-")).path("fixture.db")

		{
			using db = new DatabaseClient<AddressPointDatabase>(path)

			await createAddressPointTable(db)

			const insert = db.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)
			const sanPietro = normalizeStreetForKeyLocale("Via San Pietro", IT)
			const casaFavorita = normalizeStreetForKeyLocale("Vicolo Casa Favorita", IT)
			const pozzillo = normalizeStreetForKeyLocale("Via Pozzillo", IT)
			const chiesa = normalizeStreetForKeyLocale("Via Dietro Alla Chiesa", IT)
			const roma = normalizeStreetForKeyLocale("Via Roma", IT)
			const europa = normalizeStreetForKeyLocale("Via Europa", IT)
			const capStreet = normalizeStreetForKeyLocale("Via Mazzini", IT)

			// Base row and exact unit row in Govone: 29/a must prefer unit = 'a'.
			insert.run(
				sanPietro,
				sanPietro,
				"29",
				null,
				null,
				"govone",
				"Via San Pietro",
				44.791,
				8.09,
				"anncsu:it",
				"r",
				null,
				null
			)

			insert.run(
				sanPietro,
				sanPietro,
				"29",
				"a",
				null,
				"govone",
				"Via San Pietro",
				44.79246,
				8.09098,
				"anncsu:it",
				"r",
				null,
				null
			)

			// Numeric slash sub-number stored as number + unit.
			insert.run(
				casaFavorita,
				casaFavorita,
				"3",
				"4",
				null,
				"san polo di piave",
				"Vicolo Casa Favorita",
				45.79,
				12.39,
				"anncsu:it",
				"r",
				null,
				null
			)

			// Only base number stored: 42/f falls back to base 42 when unit 'f' is absent.
			insert.run(
				pozzillo,
				pozzillo,
				"42",
				null,
				null,
				"castellammare di stabia",
				"Via Pozzillo",
				40.701,
				14.482,
				"anncsu:it",
				"r",
				null,
				null
			)

			// Row under dependent_locality when primary locality is the province.
			insert.run(
				chiesa,
				chiesa,
				"601",
				null,
				null,
				"diano marina",
				"Via Dietro Alla Chiesa",
				43.90913,
				8.08332,
				"anncsu:it",
				"r",
				null,
				null
			)

			// Same street+number exists in both primary locality (Asti) and subregion (Govone).
			insert.run(roma, roma, "10", null, null, "asti", "Via Roma", 44.9008, 8.2064, "anncsu:it", "r", null, null)
			insert.run(roma, roma, "10", null, null, "govone", "Via Roma", 44.793, 8.092, "anncsu:it", "r", null, null)

			// Bilingual slash-joined place name (Bolzano/Bozen) stored under Italian name.
			insert.run(
				europa,
				europa,
				"10",
				null,
				null,
				"bolzano",
				"Via Europa",
				46.493,
				11.335,
				"anncsu:it",
				"r",
				null,
				null
			)

			// Postcoded row in Govone to verify contradicting postcode is still refused on subregion fallback.
			insert.run(
				capStreet,
				capStreet,
				"5",
				null,
				"12040",
				"govone",
				"Via Mazzini",
				44.794,
				8.093,
				"anncsu:it",
				"r",
				null,
				null
			)
		}

		using itLookup = new AddressPointSqliteLookup(path, { streetLocale: IT, localityKeys: "full" })

		// Subregion fallback + exact unit match on slash sub-number 29/a.
		const govoneHit = itLookup.find({
			street: "Via San Pietro",
			number: "29/a",
			locality: "Asti",
			subregion: "Govone",
			bbox: { minLat: 44.85, maxLat: 44.95, minLon: 8.15, maxLon: 8.25 },
		})

		expect(govoneHit?.lat).toBeCloseTo(44.79246, 5)
		expect(govoneHit?.lon).toBeCloseTo(8.09098, 5)
		expect(govoneHit?.matchedNumber).toBe("29")
		expect(govoneHit?.numberMatch).toBe("base")

		// Numeric slash sub-number 3/4 via subregion fallback.
		const trevisoHit = itLookup.find({
			street: "Vicolo Casa Favorita",
			number: "3/4",
			locality: "Treviso",
			subregion: "San Polo di Piave",
			bbox: null,
		})

		expect(trevisoHit?.lat).toBeCloseTo(45.79, 5)
		expect(trevisoHit?.matchedNumber).toBe("3")

		// Slash sub-number 42/f falls back to base row when unit 'f' is absent.
		const stabiaHit = itLookup.find({
			street: "Via Pozzillo",
			number: "42/f",
			locality: "Napoli",
			subregion: "Castellammare di Stabia",
			bbox: null,
		})

		expect(stabiaHit?.lat).toBeCloseTo(40.701, 5)
		expect(stabiaHit?.matchedNumber).toBe("42")

		// Alternate locality from query.localities (dependent_locality) hits when primary locality misses.
		const dianoHit = itLookup.find({
			street: "Via Dietro Alla Chiesa",
			number: "601",
			locality: "Imperia",
			localities: ["Diano Marina", "Imperia"],
			bbox: null,
		})

		expect(dianoHit?.lat).toBeCloseTo(43.90913, 5)

		// Valid primary locality hit is never overridden by subregion or query.localities.
		const primaryHit = itLookup.find({
			street: "Via Roma",
			number: "10",
			locality: "Asti",
			localities: ["Govone", "Asti"],
			subregion: "Govone",
			bbox: null,
		})

		expect(primaryHit?.lat).toBeCloseTo(44.9008, 4)
		expect(primaryHit?.localityNorm).toBe("asti")

		// Bilingual slash-joined place name falls back to its branch.
		const bolzanoHit = itLookup.find({
			street: "Via Europa",
			number: "10",
			locality: "Bolzano/Bozen",
			bbox: null,
		})

		expect(bolzanoHit?.lat).toBeCloseTo(46.493, 4)

		// A contradicting postcode is refused even when subregion matches locality_norm.
		const contradictingPostcode = itLookup.find({
			street: "Via Mazzini",
			number: "5",
			postcode: "14100",
			locality: "Asti",
			subregion: "Govone",
			bbox: null,
		})

		expect(contradictingPostcode).toBeNull()
	})

	it("omits record by default and populates canonical AddressPointHit.record and unitMatched when includeRecord is true", async () => {
		const dir = fixtures.use(await temporaryDirectory("ap-flat-record-")).path
		const dbPath = dir("address-points-nl.db")

		using kdb = new DatabaseClient<AddressPointDatabase>(dbPath)

		await createAddressPointTable(kdb)
		kdb.exec("CREATE INDEX idx_ap_postcode ON address_point (postcode, street_norm, number)")
		kdb.exec("CREATE INDEX idx_ap_locality ON address_point (locality_norm, street_norm, number)")

		const insert = kdb.prepare(`INSERT INTO address_point VALUES (${ADDRESS_POINT_COLUMNS.map(() => "?").join(", ")})`)

		insert.run(
			"waterhoekseweg",
			"waterhoekseweg",
			"3",
			null,
			"4524KV",
			"sluis",
			"Waterhoekseweg",
			51.2958838,
			3.3819966,
			"overture:OpenAddresses/NGR",
			"2026-05-20.0",
			"1714",
			1
		)

		insert.run(
			"waterhoekseweg",
			"waterhoekseweg",
			"3",
			"A",
			"4524KV",
			"sluis",
			"Waterhoekseweg",
			51.29589,
			3.38199,
			"overture:OpenAddresses/NGR",
			"2026-05-20.0",
			"1714",
			1
		)

		await createLayerManifestTable(kdb)

		await writeLayerManifest(kdb, {
			name: "address-points-nl",
			version: "2026-05-20.0",
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: "CC0-1.0",
			attribution: "Overture addresses (OpenAddresses/NGR)",
			source: "overture-addresses",
			sourceVintage: "2026-05-20.0",
			buildCmd: "mailwoman situs address-points",
			buildSHA: "0000000000000000000000000000000000000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { street: { column: "street_norm" } },
			createdAt: "2026-12-21T00:00:00.000Z",
			sourceRecords: null,
		})

		using nlLookup = new AddressPointSqliteLookup(dbPath, { streetLocale: streetLocaleForCountry("NL") })

		// Default lookup omits record and unitMatched.
		const defaultHit = nlLookup.find({
			street: "Waterhoekseweg",
			number: "3",
			postcode: "4524 KV",
			locality: "Sluis",
			bbox: null,
		})

		expect(defaultHit?.source).toBe("overture:OpenAddresses/NGR")
		expect(defaultHit?.record).toBeUndefined()

		// Explicit includeRecord: true populates canonical record and license from layer_manifest.
		const recordHit = nlLookup.find({
			street: "Waterhoekseweg",
			number: "3",
			unit: "A",
			postcode: "4524 KV",
			locality: "Sluis",
			bbox: null,
			includeRecord: true,
		})

		expect(recordHit?.unitMatched).toBe(true)
		expect(recordHit?.certified).toBe(true)

		expect(recordHit?.record).toEqual({
			streetRaw: "Waterhoekseweg",
			number: "3",
			unit: "A",
			postcode: "4524KV",
			locality: null,
			names: [],
			adminCode: "1714",
			authority: null,
			source: "overture:OpenAddresses/NGR",
			license: "CC0-1.0",
			sourceRecordID: "",
			sourceTextDisagreement: false,
		})

		// Missing unit falls back to base row with unitMatched: false.
		const unverifiedUnitHit = nlLookup.find({
			street: "Waterhoekseweg",
			number: "3",
			unit: "Z99",
			postcode: "4524 KV",
			locality: "Sluis",
			bbox: null,
			includeRecord: true,
		})

		expect(unverifiedUnitHit?.unitMatched).toBe(false)
		expect(unverifiedUnitHit?.record?.unit).toBeNull()
	})
})
