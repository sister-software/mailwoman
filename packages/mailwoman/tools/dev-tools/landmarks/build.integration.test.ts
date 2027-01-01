// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { VitalPlace } from "@mailwoman/corpus/sdk/fetch/wikidata/vital-places/inventory"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { LandmarkSqliteLookup } from "@mailwoman/resolver-wof-sqlite/landmark"
import { landmarkNameKey } from "@mailwoman/resolver-wof-sqlite/landmark/rows"
import { afterAll, describe, expect, it } from "vitest"

import { airportRows, readAirportCodes } from "./airport-codes.ts"
import { buildLandmarkDatabase, landmarkRows } from "./build.ts"
import { derivedNationalParkAlias, readGeoNamesLandmarks } from "./geonames.ts"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const SITE = "Q-site"
const TOWN = "Q-town"
const ROAD = "Q-road"

const roots = { [SITE]: ["Q570116"], [TOWN]: ["Q486972"], [ROAD]: ["Q34442"] }

function place(overrides: Partial<VitalPlace> & Pick<VitalPlace, "qid" | "classes">): VitalPlace {
	return {
		qrank: 1,
		countries: [],
		countryCodes: ["US"],
		coordinate: { lat: 42.21, lon: -83.35 },
		population: null,
		sitelinks: 39,
		labels: { en: "Detroit Metropolitan Wayne County Airport", fr: "Aéroport de Détroit" },
		aliases: { en: ["DTW", "Detroit Metro Airport"] },
		...overrides,
	}
}

describe("landmarkRows", () => {
	it("marks the English name primary and a translation or alias secondary", () => {
		const rows = landmarkRows(place({ qid: "Q1", classes: [SITE] }), roots)
		const primaryOf = (key: string) => rows.find((row) => row.name_key === key)?.is_primary

		expect(primaryOf("detroit metropolitan wayne county airport")).toBe(1)
		expect(primaryOf("detroit metro airport")).toBe(0)
		expect(rows.find((row) => row.name_key === "dtw")?.code).toBe("DTW")
	})

	it("writes a settlement as a settlement and leaves out a road", () => {
		expect(landmarkRows(place({ qid: "Q2", classes: [TOWN] }), roots)[0]?.kind).toBe("settlement")
		expect(landmarkRows(place({ qid: "Q3", classes: [ROAD] }), roots)).toEqual([])
	})

	it("omits aliases on settlements so foreign aliases do not block adjacent natural venues", () => {
		const ironbridgeVillage = place({
			qid: "Q1673096",
			classes: [TOWN],
			countryCodes: ["GB"],
			population: 2582,
			labels: { en: "Ironbridge", de: "Ironbridge" },
			aliases: { de: ["Ironbridge Gorge", "Severn Gorge"] },
		})

		const rows = landmarkRows(ironbridgeVillage, roots)

		expect(rows.map((row) => row.name_key)).toEqual(["ironbridge"])
		expect(rows[0]!.kind).toBe("settlement")
	})

	it("leaves out a place with no coordinate", () => {
		expect(landmarkRows(place({ qid: "Q4", classes: [SITE], coordinate: null }), roots)).toEqual([])
	})
})

describe("readAirportCodes", () => {
	const literal = (value: string) => ({ type: "literal", value })

	const answer = (iata: string, coord = "Point(-122.375 37.618888888)") => ({
		item: { type: "uri", value: "http://www.wikidata.org/entity/Q8688" },
		itemLabel: literal("San Francisco International Airport"),
		iata: literal(iata),
		coord: literal(coord),
		links: literal("59"),
		cc: literal("US"),
	})

	it("reads an airport once and leaves out an unreadable coordinate", () => {
		const airports = readAirportCodes({
			results: { bindings: [answer("SFO"), answer("SFO"), answer("XXX", "not a point")] },
		})

		expect(airports).toEqual([
			{
				qid: "Q8688",
				name: "San Francisco International Airport",
				iata: "SFO",
				lat: 37.618888888,
				lon: -122.375,
				sitelinks: 59,
				country: "US",
			},
		])
	})

	it("ranks an official code as a primary name", () => {
		const [code] = airportRows({
			qid: "Q1",
			name: "An Airport",
			iata: "SFO",
			lat: 1,
			lon: 2,
			sitelinks: 3,
			country: "US",
		})

		expect(code).toMatchObject({ name_key: "sfo", code: "SFO", is_primary: 1 })
	})
})

describe("landmarkNameKey", () => {
	it("reads one key across Unicode form, apostrophe style and a closing period", () => {
		const key = landmarkNameKey("St George's")

		expect(landmarkNameKey("St George’s")).toBe(key)
		expect(landmarkNameKey("St George's.")).toBe(key)
		expect(landmarkNameKey("Kraków")).toBe(landmarkNameKey("Kraków"))
	})
})

describe("LandmarkSqliteLookup", () => {
	it("reads an alias, and reads a code only in its own case", async () => {
		const dir = fixtures.use(await temporaryDirectory("landmarks-")).path
		const out = dir("landmarks.db")

		await buildLandmarkDatabase([place({ qid: "Q1", classes: [SITE] })], roots, out)

		using lookup = new LandmarkSqliteLookup(out)

		expect(lookup.find("Detroit Metro Airport")[0]?.qid).toBe("Q1")
		expect(lookup.find("DTW")[0]).toMatchObject({ primary: false, code: true })
		expect(lookup.find("Detroit Metro Airport")[0]?.code).toBe(false)
		expect(lookup.find("Dtw")).toEqual([])
		expect(lookup.find("Nowhere")).toEqual([])
	})

	it("stores and returns all countries spanned by multi-country border landmarks", async () => {
		const dir = fixtures.use(await temporaryDirectory("landmarks-multi-")).path
		const out = dir("landmarks.db")

		const matterhorn = place({
			qid: "Q1374",
			classes: [SITE],
			countryCodes: ["CH", "IT"],
			labels: { en: "Matterhorn" },
			aliases: {},
		})

		const amazon = place({
			qid: "Q3783",
			classes: [SITE],
			countryCodes: ["PE", "CO", "BR"],
			labels: { en: "Amazon River" },
			aliases: {},
		})

		const counts = await buildLandmarkDatabase([matterhorn, amazon], roots, out)

		expect(counts.countryRows).toBe(5)

		using lookup = new LandmarkSqliteLookup(out)
		const matterhornHit = lookup.find("Matterhorn")[0]!
		const amazonHit = lookup.find("Amazon River")[0]!

		expect(matterhornHit.country).toBe("CH")
		expect(matterhornHit.countries).toEqual(["CH", "IT"])
		expect(amazonHit.country).toBe("PE")
		expect(amazonHit.countries).toEqual(["PE", "BR", "CO"])
	})

	it("ingests GeoNames physical features and Romance national-park aliases", async () => {
		const dir = fixtures.use(await temporaryDirectory("landmarks-gn-")).path
		const gnDir = dir("geonames")
		const out = dir("landmarks.db")

		const tsvRow = (cols: string[]) => cols.join("\t")

		await writeLocalTextFile(
			[
				tsvRow(["5820753", "Castle Geyser", "Castle Geyser", "", "44.46368", "-110.83649", "H", "GYSR", "US"]),
				tsvRow(["5825969", "Giant Geyser", "Giant Geyser", "", "44.47077", "-110.84077", "H", "SPNG", "US"]),
				tsvRow(["1234567", "Plain Spring", "Plain Spring", "", "44.0", "-110.0", "H", "SPNG", "US"]),
			].join("\n"),
			gnDir("US.txt")
		)

		await writeLocalTextFile(
			[
				tsvRow([
					"2286545",
					"Parc National de la Komoé",
					"Parc National de la Komoe",
					"Parc National de la Comoé,Komoe National Park",
					"8.82245",
					"-3.59069",
					"L",
					"PRK",
					"CI",
				]),
			].join("\n"),
			gnDir("CI.txt")
		)

		await writeLocalTextFile(
			tsvRow([
				"8432916",
				"Pârc National de la Salonga",
				"Parc National de la Salonga",
				"",
				"-1.76516",
				"21.49723",
				"L",
				"PRK",
				"CD",
			]),
			gnDir("CD.txt")
		)

		const features = await readGeoNamesLandmarks(gnDir)

		expect(features.map((f) => f.id)).toEqual(["8432916", "2286545", "5820753", "5825969"])
		expect(derivedNationalParkAlias("Pârc National de la Salonga")).toBe("Salonga National Park")

		await buildLandmarkDatabase([], roots, out, [], null, features)

		using lookup = new LandmarkSqliteLookup(out)

		expect(lookup.find("Castle Geyser")[0]).toMatchObject({ qid: "gn:5820753", country: "US", countries: ["US"] })
		expect(lookup.find("Giant Geyser")[0]).toMatchObject({ qid: "gn:5825969", country: "US" })
		expect(lookup.find("Plain Spring")).toEqual([])
		expect(lookup.find("Comoé National Park")[0]).toMatchObject({ qid: "gn:2286545", country: "CI" })
		expect(lookup.find("Salonga National Park")[0]).toMatchObject({ qid: "gn:8432916", country: "CD" })
	})
})
