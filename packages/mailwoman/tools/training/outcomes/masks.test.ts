// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/core/fs/temporary"
import { repoRootPath } from "@mailwoman/core/paths"
import { OUTCOME_KINDS } from "@mailwoman/gazetteer/whosonfirst/outcomes/kinds"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
	buildGeonamesFeatureMasks,
	computeSoftTargets,
	readLandmarkSitelinkEntities,
	readWikidataQIDReadings,
	SINGLE_SPAN_PLACE_TAGS,
	type OutcomeReadingTable,
} from "./masks.ts"

interface TestLandmarkSitelinkDatabase {
	landmark_name: {
		name_key: string
		qid: string
		name: string
		kind: string
		sitelinks: number | null
	}
	outcome_default: {
		placetype: string
		outcome_id: number
	}
	record_outcome: {
		qid: string
		outcome_id: number
	}
}

const HEAD_CLASSES = ["address", "place", "postal", "natural", "venue", "transit"] as const

const ROUTING_TABLE = {
	geonames_natural_classes: ["H", "T", "U", "V"],
	geonames_venue_classes: ["L"],
	geonames_transit_codes: ["AIRP", "AIRF", "AIRH", "RSTN", "RSTP", "MTRO", "BUSTN", "BUSTP", "PRT", "FY"],
}

describe("outcome_readings.json", () => {
	it("declares geonames_venue_classes and geonames_transit_codes beside existing keys", async () => {
		const table = await readLocalJSONFile<OutcomeReadingTable>(
			repoRootPath("packages", "trainer", "data", "outcome_readings.json")
		)

		expect(table.head_classes).toEqual([...HEAD_CLASSES])
		expect(table.geonames_natural_classes).toEqual(["H", "T", "U", "V"])
		expect(table.geonames_venue_classes).toEqual(["L"])

		expect(table.geonames_transit_codes).toEqual([
			"AIRP",
			"AIRF",
			"AIRH",
			"RSTN",
			"RSTP",
			"MTRO",
			"BUSTN",
			"BUSTP",
			"PRT",
			"FY",
		])

		expect(table.sources["overture-jp"]).toBe("address")
		expect(table.sources["houjin-jp"]).toBe("address")
		expect(table.sources["juso-kr"]).toBe("address")
		expect(table.sources["localdata-kr"]).toBe("address")
		expect(table.sources["overture-tw"]).toBe("address")
		expect(table.sources["gcis-tw"]).toBe("address")
		expect(table.sources["coarse-placer-cn-units"]).toBe("place")
	})
})

describe("buildGeonamesFeatureMasks", () => {
	it("routes natural classes, venue class L, transit S/L codes, and unknown IDs in sorted order", () => {
		const masks = buildGeonamesFeatureMasks(
			[
				{ id: 100, featureClass: "H", featureCode: "STM" },
				{ id: 101, featureClass: "T", featureCode: "MT" },
				{ id: 102, featureClass: "U", featureCode: "VAL" },
				{ id: 103, featureClass: "V", featureCode: "HEATH" },
				{ id: 300, featureClass: "L", featureCode: "PRK" },
				{ id: 301, featureClass: "L", featureCode: "AREA" },
				{ id: 200, featureClass: "S", featureCode: "AIRP" },
				{ id: 201, featureClass: "S", featureCode: "RSTN" },
				{ id: 202, featureClass: "S", featureCode: "MTRO" },
				{ id: 203, featureClass: "S", featureCode: "BUSTN" },
				{ id: 204, featureClass: "S", featureCode: "FY" },
				{ id: 205, featureClass: "L", featureCode: "PRT" },
				{ id: 400, featureClass: "S", featureCode: "HTL" },
				{ id: 401, featureClass: "S", featureCode: null },
				{ id: 402, featureClass: "P", featureCode: "PPL" },
				{ id: 150, featureClass: null, featureCode: null },
			],
			ROUTING_TABLE
		)

		expect(masks.unknownClassIDs).toEqual([150, 400, 401, 402])

		expect(masks.featureReadings).toEqual({
			"200": "transit",
			"201": "transit",
			"202": "transit",
			"203": "transit",
			"204": "transit",
			"205": "transit",
			"300": "venue",
			"301": "venue",
		})
	})
})

describe("SINGLE_SPAN_PLACE_TAGS", () => {
	it("covers Latin and CJK admin tags without including street or postcode", () => {
		for (const tag of [
			"locality",
			"region",
			"subregion",
			"country",
			"dependent_locality",
			"neighbourhood",
			"prefecture",
			"municipality",
			"district",
			"locality_unit",
		]) {
			expect(SINGLE_SPAN_PLACE_TAGS).toContain(tag)
		}

		expect(SINGLE_SPAN_PLACE_TAGS).not.toContain("street")
		expect(SINGLE_SPAN_PLACE_TAGS).not.toContain("postcode")
		expect(SINGLE_SPAN_PLACE_TAGS).not.toContain("venue")
	})
})

describe("computeSoftTargets", () => {
	it("normalizes log10(sitelinks + 1) prominence and deduplicates by Wikidata QID", () => {
		const result = computeSoftTargets(
			["mt. tabor", "no sitelinks town", "zero links"],
			[
				// Same QID repeated under two aliases that fold to the same surface.
				{ surface: "Mt.  Tabor", qid: "Q100", reading: "natural", sitelinks: 9 },
				{ surface: "  mt. tabor ", qid: "Q100", reading: "natural", sitelinks: 9 },
				// A separate venue QID on the same surface.
				{ surface: "Mt. Tabor", qid: "Q200", reading: "venue", sitelinks: 99 },
				// Zero sitelinks contributes zero weight and falls back to masking.
				{ surface: "Zero Links", qid: "Q300", reading: "place", sitelinks: 0 },
				// Unlisted surface is ignored.
				{ surface: "Unused Surface", qid: "Q400", reading: "place", sitelinks: 500 },
			],
			HEAD_CLASSES
		)

		// log10(9 + 1) = 1.0 (natural, index 3); log10(99 + 1) = 2.0 (venue, index 4) -> [0, 0, 0, 1/3, 2/3, 0].
		expect(Object.keys(result.softTargets)).toEqual(["mt. tabor"])
		const target = result.softTargets["mt. tabor"]!

		expect(target).toHaveLength(HEAD_CLASSES.length)
		expect(target[0]).toBe(0)
		expect(target[1]).toBe(0)
		expect(target[2]).toBe(0)
		expect(target[3]).toBeCloseTo(1 / 3, 12)
		expect(target[4]).toBeCloseTo(2 / 3, 12)
		expect(target[5]).toBe(0)
		expect(target.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 12)

		expect(result.remainingSharedSurfaces).toEqual(["no sitelinks town", "zero links"])
	})

	it("assigns one primary reading per QID without splitting prominence across classes (#3543)", () => {
		// Q47476 has both venue and transit assertions -> gets single primary
		// reading (`transit`, not 50/50 split).
		// Q752681 is a separate `place` settlement on the same surface.
		const result = computeSoftTargets(
			["alhambra", "single-qid-multi-assertion"],
			[
				{ surface: "Alhambra", qid: "Q47476", reading: "venue", sitelinks: 99 },
				{ surface: "Alhambra", qid: "Q47476", reading: "transit", sitelinks: 99 },
				{ surface: "Alhambra", qid: "Q752681", reading: "place", sitelinks: 9 },
				// One QID with two readings never produces a 50/50 soft target by itself.
				{ surface: "Single-QID-Multi-Assertion", qid: "Q11299", reading: "place", sitelinks: 99 },
				{ surface: "Single-QID-Multi-Assertion", qid: "Q11299", reading: "natural", sitelinks: 99 },
			],
			HEAD_CLASSES
		)

		// Alhambra: Q47476 -> transit (weight 2), Q752681 -> place (weight 1); venue stays 0.
		const alhambra = result.softTargets["alhambra"]!

		expect(alhambra[1]).toBeCloseTo(1 / 3, 12)
		expect(alhambra[4]).toBe(0)
		expect(alhambra[5]).toBeCloseTo(2 / 3, 12)

		// Single QID yields only 1 non-zero class, so it falls back to masking instead of 1-hot or 50/50 split.
		expect(result.softTargets["single-qid-multi-assertion"]).toBeUndefined()
		expect(result.remainingSharedSurfaces).toEqual(["single-qid-multi-assertion"])
	})

	it("rejects degenerate 1-hot soft targets and masks surfaces missing any observed corpus reading (#3543)", () => {
		const corpusReadings = new Map<string, ReadonlySet<string>>([
			["mount tabor", new Set(["natural", "venue"])],
			["alhambra", new Set(["place", "venue"])],
			["copacabana", new Set(["place", "natural", "venue"])],
		])

		const result = computeSoftTargets(
			["mount tabor", "alhambra", "copacabana"],
			[
				// Mount Tabor: only `natural` has sitelinks -> 1-hot rejected and corpus `venue` missing.
				{ surface: "Mount Tabor", qid: "Q1", reading: "natural", sitelinks: 19 },
				// Alhambra: both observed corpus readings (`place` and `venue`) have positive prominence -> emitted.
				{ surface: "Alhambra", qid: "Q47476", reading: "venue", sitelinks: 99 },
				{ surface: "Alhambra", qid: "Q752681", reading: "place", sitelinks: 9 },
				// Copacabana: 2 readings have prominence (`place`, `natural`), but corpus also observes `venue` -> masked.
				{ surface: "Copacabana", qid: "Q202730", reading: "natural", sitelinks: 62 },
				{ surface: "Copacabana", qid: "Q202731", reading: "place", sitelinks: 40 },
			],
			HEAD_CLASSES,
			corpusReadings
		)

		expect(Object.keys(result.softTargets)).toEqual(["alhambra"])
		expect(result.softTargets["alhambra"]![4]).toBeCloseTo(2 / 3, 12)
		expect(result.softTargets["alhambra"]![1]).toBeCloseTo(1 / 3, 12)
		expect(result.remainingSharedSurfaces).toEqual(["copacabana", "mount tabor"])
	})
})

describe("readLandmarkSitelinkEntities", () => {
	let scratch: TemporaryDirectory

	beforeAll(async () => {
		scratch = await temporaryDirectory("mailwoman-outcome-masks-")
	})

	afterAll(async () => {
		await scratch[Symbol.asyncDispose]()
	})

	it("reads landmarks.db rows with record_outcome assertions and kind defaults", () => {
		const dbPath = scratch.path("landmarks.db").toString()

		{
			using db = new DatabaseClient<TestLandmarkSitelinkDatabase>(dbPath)

			db.exec(`
				CREATE TABLE landmark_name (
					name_key TEXT NOT NULL,
					qid TEXT NOT NULL,
					name TEXT NOT NULL,
					kind TEXT NOT NULL,
					sitelinks INTEGER NOT NULL
				);
				CREATE TABLE outcome_default (
					placetype TEXT NOT NULL,
					outcome_id INTEGER NOT NULL
				);
				CREATE TABLE record_outcome (
					qid TEXT NOT NULL,
					outcome_id INTEGER NOT NULL,
					contested INTEGER NOT NULL
				);
			`)

			const airportID = OUTCOME_KINDS["transit.airport"].id
			const mountainID = OUTCOME_KINDS["natural.mountain"].id
			const localityID = OUTCOME_KINDS["place.locality"].id

			db.prepare("INSERT INTO outcome_default VALUES (?, ?)").run("settlement", localityID)
			db.prepare("INSERT INTO record_outcome VALUES (?, ?, 0)").run("Q1", airportID)
			db.prepare("INSERT INTO record_outcome VALUES (?, ?, 0)").run("Q2", mountainID)

			const insertLandmark = db.prepare("INSERT INTO landmark_name VALUES (?, ?, ?, ?, ?)")

			insertLandmark.run("heathrow", "Q1", "Heathrow", "venue", 99)
			insertLandmark.run("heathrow", "Q3", "Heathrow", "settlement", 9)
			insertLandmark.run("tabor", "Q2", "Tabor", "venue", 9)
		}

		const entities = readLandmarkSitelinkEntities(dbPath, new Set(["heathrow", "tabor"]), HEAD_CLASSES)
		const computed = computeSoftTargets(["heathrow", "tabor"], entities, HEAD_CLASSES)

		// Heathrow: Q1 transit (log10(100) = 2), Q3 place (log10(10) = 1).
		expect(computed.softTargets["heathrow"]![5]).toBeCloseTo(2 / 3, 12)
		expect(computed.softTargets["heathrow"]![1]).toBeCloseTo(1 / 3, 12)
		// Tabor has only one reading (`natural`) in landmarks.db, so it stays masked rather than 1-hot.
		expect(computed.softTargets["tabor"]).toBeUndefined()
		expect(computed.remainingSharedSurfaces).toEqual(["tabor"])

		// Per-QID Wikidata reading overrides resolve directly from `record_outcome` and `kind` defaults.
		const qidReadings = readWikidataQIDReadings(dbPath, new Set(["Q1", "Q2", "Q3", "Q999"]), HEAD_CLASSES)

		expect(qidReadings).toEqual({
			Q1: "transit",
			Q2: "natural",
			Q3: "place",
		})
	})

	it("folds whitespace identically to DuckDB and Rust fold_surface", () => {
		const computed = computeSoftTargets(
			["  Mt.\t\tTabor  ", "MOUNT  TABOR"],
			[
				{ surface: "mt. tabor", qid: "Q10", reading: "natural", sitelinks: 9 },
				{ surface: "mt. tabor", qid: "Q12", reading: "venue", sitelinks: 9 },
				{ surface: "mount tabor", qid: "Q11", reading: "venue", sitelinks: 9 },
				{ surface: "mount tabor", qid: "Q13", reading: "natural", sitelinks: 9 },
			],
			HEAD_CLASSES
		)

		expect(Object.keys(computed.softTargets).toSorted()).toEqual(["mount tabor", "mt. tabor"])
	})
})
