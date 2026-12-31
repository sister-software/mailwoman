// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import {
	PopulationAbsenceReason,
	PopulationStatus,
	type PopulationDatabase,
	resolveCountryPopulation,
	resolveCountryPopulations,
	resolvePlacePopulation,
	resolvePlacePopulations,
	selectCanonicalPopulation,
} from "#population"

function buildFixtureDB(): DatabaseClient<PopulationDatabase> {
	const db = DatabaseClient.temp<PopulationDatabase>()

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY,
			parent_id INTEGER,
			name TEXT,
			placetype TEXT,
			country TEXT,
			latitude REAL DEFAULT 0,
			longitude REAL DEFAULT 0,
			min_latitude REAL DEFAULT 0,
			max_latitude REAL DEFAULT 0,
			min_longitude REAL DEFAULT 0,
			max_longitude REAL DEFAULT 0,
			is_current INTEGER NOT NULL DEFAULT 1,
			is_deprecated INTEGER NOT NULL DEFAULT 0,
			is_ceased INTEGER NOT NULL DEFAULT 0,
			is_superseded INTEGER NOT NULL DEFAULT 0,
			is_superseding INTEGER NOT NULL DEFAULT 0,
			superseded_by TEXT,
			supersedes TEXT,
			lastmodified INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE place_population (
			id INTEGER PRIMARY KEY,
			population INTEGER NOT NULL DEFAULT 0
		);
	`)

	const insertSpr = db.prepare(`
		INSERT INTO spr (id, parent_id, name, placetype, country, is_current, is_deprecated, lastmodified)
		VALUES (?, -1, ?, ?, ?, ?, ?, ?)
	`)

	const insertPop = db.prepare(`INSERT INTO place_population (id, population) VALUES (?, ?)`)

	// Single-row country (GB)
	insertSpr.run(85_633_159, "United Kingdom", "country", "GB", 1, 0, 1_765_390_917)
	insertPop.run(85_633_159, 67_326_569)

	// Duplicate country with disagreeing WOF and Overture populations (BE)
	insertSpr.run(85_632_997, "Belgium", "country", "BE", 1, 0, 1_695_881_341)
	insertPop.run(85_632_997, 11_617_623)
	insertSpr.run(OVERTURE_ID_BASE + 789_009_040_983, "België / Belgique / Belgien", "country", "BE", 1, 0, 0)
	insertPop.run(OVERTURE_ID_BASE + 789_009_040_983, 11_035_948)

	// Duplicate country where WOF and Overture agree on population (AT)
	insertSpr.run(85_632_785, "Austria", "country", "AT", 1, 0, 1_695_881_341)
	insertPop.run(85_632_785, 9_000_000)
	insertSpr.run(OVERTURE_ID_BASE + 1001, "Österreich", "country", "AT", 1, 0, 0)
	insertPop.run(OVERTURE_ID_BASE + 1001, 9_000_000)

	// Country with zero population row (FO)
	insertSpr.run(85_633_153, "Faroe Islands", "country", "FO", 1, 0, 1_695_881_341)
	insertPop.run(85_633_153, 0)

	// Country with no place_population row (AX)
	insertSpr.run(9_000_000_661_882, "Åland", "country", "AX", 1, 0, 0)

	// Deprecated row for GB must be ignored
	insertSpr.run(85_639_999, "United Kingdom (deprecated)", "country", "GB", 0, 1, 1_500_000_000)
	insertPop.run(85_639_999, 50_000_000)

	// Localities
	insertSpr.run(101_750_367, "London", "locality", "GB", 1, 0, 1_765_384_699)
	insertPop.run(101_750_367, 8_799_728)
	insertSpr.run(101_750_999, "Unpopulated Hamlet", "locality", "GB", 1, 0, 1_765_384_699)

	return db
}

describe("population denominator lookup", () => {
	test("resolves a single-row country with provenance and vintage", async () => {
		using db = buildFixtureDB()
		const result = await resolveCountryPopulation(db, "gb")

		expect(result.status).toBe(PopulationStatus.Resolved)
		expect(result.population).toBe(67_326_569)
		expect(result.canonical?.formattedID).toBe("wof:85633159")
		expect(result.canonical?.source).toBe("wof")
		expect(result.canonical?.vintage).toBe("2025-12-10")
		expect(result.conflicts).toEqual([])
		expect(result.absenceReason).toBeNull()
	})

	test("prefers canonical WOF row and reports disagreeing Overture candidate in conflicts", async () => {
		using db = buildFixtureDB()
		const result = await resolveCountryPopulation(db, "BE")

		expect(result.status).toBe(PopulationStatus.ResolvedWithConflicts)
		expect(result.population).toBe(11_617_623)
		expect(result.canonical?.placeID).toBe(85_632_997)
		expect(result.canonical?.source).toBe("wof")
		expect(result.conflicts).toHaveLength(1)
		expect(result.conflicts[0]?.source).toBe("overture")
		expect(result.conflicts[0]?.population).toBe(11_035_948)
		expect(result.conflicts[0]?.vintage).toBeNull()
	})

	test("reports resolved with zero conflicts when duplicate rows agree on population", async () => {
		using db = buildFixtureDB()
		const result = await resolveCountryPopulation(db, "AT")

		expect(result.status).toBe(PopulationStatus.Resolved)
		expect(result.population).toBe(9_000_000)
		expect(result.canonical?.source).toBe("wof")
		expect(result.conflicts).toEqual([])
	})

	test("returns explicit absence with null population when row has missing or zero population", async () => {
		using db = buildFixtureDB()
		const batch = await resolveCountryPopulations(db, ["FO", "AX", "ZZ"])

		expect(batch.get("FO")?.status).toBe(PopulationStatus.Absent)
		expect(batch.get("FO")?.population).toBeNull()
		expect(batch.get("FO")?.absenceReason).toBe(PopulationAbsenceReason.PopulationMissing)
		expect(batch.get("FO")?.canonical?.placeID).toBe(85_633_153)

		expect(batch.get("AX")?.status).toBe(PopulationStatus.Absent)
		expect(batch.get("AX")?.population).toBeNull()
		expect(batch.get("AX")?.absenceReason).toBe(PopulationAbsenceReason.PopulationMissing)

		expect(batch.get("ZZ")?.status).toBe(PopulationStatus.Absent)
		expect(batch.get("ZZ")?.population).toBeNull()
		expect(batch.get("ZZ")?.canonical).toBeNull()
		expect(batch.get("ZZ")?.absenceReason).toBe(PopulationAbsenceReason.PlaceNotFound)
	})

	test("resolves place populations by place ID and distinguishes missing population from unknown place", async () => {
		using db = buildFixtureDB()
		const london = await resolvePlacePopulation(db, 101_750_367)

		expect(london.status).toBe(PopulationStatus.Resolved)
		expect(london.population).toBe(8_799_728)
		expect(london.canonical?.name).toBe("London")
		expect(london.canonical?.placetype).toBe("locality")

		const batch = await resolvePlacePopulations(db, [101_750_367, 101_750_999, 999_999_999])

		expect(batch.get(101_750_999)?.status).toBe(PopulationStatus.Absent)
		expect(batch.get(101_750_999)?.absenceReason).toBe(PopulationAbsenceReason.PopulationMissing)
		expect(batch.get(999_999_999)?.status).toBe(PopulationStatus.Absent)
		expect(batch.get(999_999_999)?.absenceReason).toBe(PopulationAbsenceReason.PlaceNotFound)
	})

	test("selectCanonicalPopulation returns place_not_found on empty candidates", () => {
		const result = selectCanonicalPopulation([])

		expect(result.status).toBe(PopulationStatus.Absent)
		expect(result.absenceReason).toBe(PopulationAbsenceReason.PlaceNotFound)
	})
})
