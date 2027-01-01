// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OUTCOME_KINDS } from "@mailwoman/gazetteer/whosonfirst/outcomes/kinds"
import { gzip } from "@mailwoman/platform-node/fs/compression"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalBuffer, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import {
	buildGeonamesFeatureMasks,
	computeSoftTargets,
	readCandidateWOFEntities,
	readLandmarkSitelinkEntities,
	readQRankMap,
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

interface TestCandidateWOFDatabase {
	candidate: {
		name_key: string
		placetype_id: number
		spr_id: number
		name_role: string | null
	}
	placetype_codes: {
		id: number
		placetype: string
	}
	concordances: {
		id: number
		other_source: string
		other_id: string
	}
	outcome_default: {
		placetype: string
		outcome_id: number
	}
	candidate_sitelinks: {
		spr_id: number
		sitelinks: number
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

	it("weights deduplicated QIDs by sqrt(qrank), preserves headcount stability, and masks missing QRank (#3543)", () => {
		const qrank = new Map<string, number>([
			// Alhambra: palace (Q47476) vs California city (Q752681) + Spanish town
			// (Q1614490) + tiny village (Q1760418).
			// Under sqrt(qrank), the palace dominates rather than losing to settlement headcount.
			["Q47476", 1_000_000], // sqrt = 1000
			["Q752681", 40_000], // sqrt = 200
			["Q1614490", 2500], // sqrt = 50
			["Q1760418", 2500], // sqrt = 50
			// Mount Tabor: mountain in Israel (Q193785) vs Portland neighborhood (Q6923978) + NJ community (Q6923976).
			["Q193785", 160_000], // sqrt = 400
			["Q6923978", 10_000], // sqrt = 100
			["Q6923976", 10_000], // sqrt = 100
			// Missing-QRank test: only Q_PLACE has QRank while Q_VENUE is absent from QRank -> masked.
			["Q_PLACE", 90_000],
		])

		const corpusReadings = new Map<string, ReadonlySet<string>>([
			["alhambra", new Set(["place", "venue"])],
			["mount tabor", new Set(["natural", "place"])],
			["missing qrank", new Set(["place", "venue"])],
		])

		const result = computeSoftTargets(
			["alhambra", "mount tabor", "missing qrank"],
			[
				// Q47476 appears in both landmarks.db (venue) and WOF candidate.db (place): deduplicates to venue.
				{ surface: "Alhambra", qid: "Q47476", reading: "venue", sitelinks: 96 },
				{ surface: "alhambra", qid: "Q47476", reading: "place", sitelinks: 0 },
				{ surface: "alhambra", qid: "Q752681", reading: "place", sitelinks: 0 },
				{ surface: "alhambra", qid: "Q1614490", reading: "place", sitelinks: 0 },
				{ surface: "alhambra", qid: "Q1760418", reading: "place", sitelinks: 0 },
				{ surface: "Mount Tabor", qid: "Q193785", reading: "natural", sitelinks: 58 },
				{ surface: "mount tabor", qid: "Q6923978", reading: "place", sitelinks: 0 },
				{ surface: "mount tabor", qid: "Q6923976", reading: "place", sitelinks: 0 },
				// Q_VENUE has sitelinks = 50 but is absent from qrank.
				// It must not fall back to sitelinks or zero share.
				{ surface: "Missing QRank", qid: "Q_PLACE", reading: "place", sitelinks: 0 },
				{ surface: "Missing QRank", qid: "Q_VENUE", reading: "venue", sitelinks: 50 },
			],
			HEAD_CLASSES,
			corpusReadings,
			qrank
		)

		expect(Object.keys(result.softTargets)).toEqual(["alhambra", "mount tabor"])
		// Alhambra: venue = 1000 / 1300, place = 300 / 1300.
		expect(result.softTargets["alhambra"]![4]).toBeCloseTo(1000 / 1300, 12)
		expect(result.softTargets["alhambra"]![1]).toBeCloseTo(300 / 1300, 12)
		// Mount Tabor: natural = 400 / 600, place = 200 / 600.
		expect(result.softTargets["mount tabor"]![3]).toBeCloseTo(400 / 600, 12)
		expect(result.softTargets["mount tabor"]![1]).toBeCloseTo(200 / 600, 12)
		// The surface without QRank stays masked.
		expect(result.remainingSharedSurfaces).toEqual(["missing qrank"])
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

	it("reads WOF candidate.db concordances excluding postalcode and gloss while keeping abbr (#3543)", () => {
		const dbPath = scratch.path("candidate.db").toString()

		{
			using db = new DatabaseClient<TestCandidateWOFDatabase>(dbPath)

			db.exec(`
				CREATE TABLE placetype_codes (
					id INTEGER PRIMARY KEY,
					placetype TEXT UNIQUE
				);
				CREATE TABLE candidate (
					name_key TEXT NOT NULL,
					placetype_id INTEGER NOT NULL,
					spr_id INTEGER NOT NULL,
					name_role TEXT
				);
				CREATE TABLE concordances (
					id INTEGER NOT NULL,
					other_source TEXT NOT NULL,
					other_id TEXT NOT NULL
				);
				CREATE TABLE outcome_default (
					placetype TEXT NOT NULL,
					outcome_id INTEGER NOT NULL
				);
				CREATE TABLE candidate_sitelinks (
					spr_id INTEGER PRIMARY KEY,
					sitelinks INTEGER NOT NULL
				);
			`)

			db.prepare("INSERT INTO placetype_codes VALUES (?, ?)").run(3, "neighbourhood")
			db.prepare("INSERT INTO placetype_codes VALUES (?, ?)").run(4, "locality")
			db.prepare("INSERT INTO placetype_codes VALUES (?, ?)").run(11, "postalcode")

			db.prepare("INSERT INTO outcome_default VALUES (?, ?)").run(
				"neighbourhood",
				OUTCOME_KINDS["place.neighbourhood"].id
			)

			db.prepare("INSERT INTO outcome_default VALUES (?, ?)").run("locality", OUTCOME_KINDS["place.locality"].id)
			db.prepare("INSERT INTO outcome_default VALUES (?, ?)").run("postalcode", OUTCOME_KINDS.postal.id)

			const insertCandidate = db.prepare("INSERT INTO candidate VALUES (?, ?, ?, ?)")
			const insertConcordance = db.prepare("INSERT INTO concordances VALUES (?, ?, ?)")

			// Mt.
			// Tabor neighborhood stored under normalized name_key "mount tabor" with name_role "abbr".
			insertCandidate.run("mount tabor", 3, 85_893_211, "abbr")
			insertConcordance.run(85_893_211, "wd:id", "Q6923978")
			// Non-Wikidata concordance should be ignored.
			insertConcordance.run(85_893_211, "gn:id", "5742000")
			// Postalcode row under the same name_key should be excluded.
			insertCandidate.run("mount tabor", 11, 999_001, null)
			insertConcordance.run(999_001, "wd:id", "Q999001")
			// Foreign gloss alias should be excluded.
			insertCandidate.run("carrer", 4, 888_001, "gloss")
			insertConcordance.run(888_001, "wd:id", "Q888001")
			// Punctuated surface "mt. tabor" normalizes to "mt tabor".
			insertCandidate.run("mt tabor", 3, 85_893_212, null)
			insertConcordance.run(85_893_212, "wd:id", "Q6923978")
			db.prepare("INSERT INTO candidate_sitelinks VALUES (?, ?)").run(85_893_212, 12)
		}

		const entities = readCandidateWOFEntities(dbPath, new Set(["mount tabor", "mt. tabor", "carrer"]), HEAD_CLASSES)

		expect(entities).toEqual([
			{ surface: "mount tabor", qid: "Q6923978", reading: "place", sitelinks: 0 },
			{ surface: "mt. tabor", qid: "Q6923978", reading: "place", sitelinks: 12 },
		])
	})

	it("streams target QIDs from both plain .csv and compressed .csv.gz QRank files (#3543)", async () => {
		const csvContent = ["Entity,QRank", "Q1490,15000000", "Q47476,2500000", "Q0,0", "Q999999,42"].join("\n")

		const plainPath = scratch.path("qrank.csv").toString()
		const gzPath = scratch.path("qrank.csv.gz").toString()

		await writeLocalTextFile(csvContent, plainPath)
		await writeLocalBuffer(await gzip(csvContent), gzPath)

		const targetQIDs = new Set(["Q47476", "Q0", "Q999999", "Q_MISSING"])
		const fromPlain = await readQRankMap(plainPath, targetQIDs)
		const fromGz = await readQRankMap(gzPath, targetQIDs)

		for (const map of [fromPlain, fromGz]) {
			expect(map.get("Q47476")).toBe(2_500_000)
			expect(map.get("Q999999")).toBe(42)
			expect(map.has("Q1490")).toBe(false)
			expect(map.has("Q0")).toBe(false)
			expect(map.has("Q_MISSING")).toBe(false)
			expect(map.size).toBe(2)
		}
	})
})
