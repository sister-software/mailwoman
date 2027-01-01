// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Tests for {@link SQLiteStreetNameLookup} against a fixture DB built with the
 * interface fold (`foldStreetSurface`).
 */

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { foldStreetSurface } from "@mailwoman/resolver"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import type { StreetCentroidDatabase } from "#labels/street"
import { SQLiteStreetNameLookup } from "#labels/street"

let dir: TemporaryDirectory
let dbPath: PathBuilder
let emptyPath: PathBuilder

beforeAll(async () => {
	dir = await temporaryDirectory("mw-street-name-")
	dbPath = dir.path("street-centroids-fr.db")
	using seed = new DatabaseClient<StreetCentroidDatabase>(dbPath)

	// The real extract shape includes the geocoding `street_norm` and the interface-fold `name_key`.
	// The reader must prefer `name_key`.
	// Each row has a deliberately wrong street_norm, so a passing lookup proves it read name_key.
	seed.exec(
		"CREATE TABLE street_centroid (street_norm TEXT NOT NULL, postcode TEXT, locality_base TEXT NOT NULL, name_key TEXT NOT NULL)"
	)

	const ins = seed.prepare(
		"INSERT INTO street_centroid (street_norm, postcode, locality_base, name_key) VALUES (?, ?, ?, ?)"
	)

	const rows: Array<[string, string, string]> = [
		["Rue Corsier", "75001", "Paris"],
		["Rue Pillet-Will", "75009", "Paris"],
		["Chemin d'En Galinier", "31000", "Toulouse"],
		["Rue Guarnieri", "13001", "Marseille"],
	]

	for (const [raw, pc, loc] of rows) {
		ins.run("ZZ-wrong-street-norm", pc, foldStreetSurface(loc), foldStreetSurface(raw))
	}

	seed.exec("CREATE TABLE layer_manifest (countries TEXT, source TEXT)")
	seed.prepare("INSERT INTO layer_manifest (countries, source) VALUES (?, ?)").run('["FR"]', "ban:fr")

	emptyPath = dir.path("empty.db")
	using empty = new DatabaseClient<StreetCentroidDatabase>(emptyPath)
	empty.exec("CREATE TABLE unrelated (x)")
})

afterAll(() => dir[Symbol.asyncDispose]())

describe("SQLiteStreetNameLookup", () => {
	test("unscoped hit on an existing street name", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("Rue Corsier")).toBe(true)
		expect(lk.hasStreetName("Rue Guarnieri")).toBe(true)
	})

	test("miss on a street not in the index (positive evidence only)", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("Rue Nonexistent")).toBe(false)
	})

	test("fold interface: a hyphenated/apostrophe'd query matches the folded index entry", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("Rue Pillet-Will")).toBe(true)
		expect(lk.hasStreetName("Chemin d'En Galinier")).toBe(true)
	})

	test("scoped lookup by locality hits when the pair exists", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("Rue Corsier", { locality: "Paris" })).toBe(true)
	})

	test("scoped miss falls back to the unscoped probe (scope incompleteness ≠ absence)", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("Rue Corsier", { locality: "Lyon" })).toBe(true)
	})

	test("scoped lookup by postcode", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("Rue Corsier", { postcode: "75001" })).toBe(true)
	})

	test("empty street surface is a miss", () => {
		using lk = new SQLiteStreetNameLookup(dbPath)
		expect(lk.hasStreetName("")).toBe(false)
		expect(lk.hasStreetName("   ")).toBe(false)
	})

	test("legacy extract (no name_key column) falls back to street_norm", () => {
		const legacyPath = dir.path("legacy.db")
		using legacy = new DatabaseClient<StreetCentroidDatabase>(legacyPath)
		legacy.exec("CREATE TABLE street_centroid (street_norm TEXT NOT NULL, postcode TEXT, locality_base TEXT NOT NULL)")

		legacy
			.prepare("INSERT INTO street_centroid (street_norm, postcode, locality_base) VALUES (?, ?, ?)")
			.run(foldStreetSurface("Rue Corsier"), "75001", foldStreetSurface("Paris"))

		using lk = new SQLiteStreetNameLookup(legacyPath, { countries: ["FR"] })
		expect(lk.hasStreetName("Rue Corsier")).toBe(true)
		expect(lk.hasStreetName("Rue Nonexistent")).toBe(false)
	})

	test("graceful degrade: a tableless db is a no-op miss, not a crash", () => {
		using lk = new SQLiteStreetNameLookup(emptyPath, { countries: ["FR"] })
		expect(lk.hasStreetName("Rue Corsier")).toBe(false)
	})

	test("reads countries from layer_manifest, accepts explicit overrides, and throws when neither is present", () => {
		using manifestBacked = new SQLiteStreetNameLookup(dbPath)
		expect(manifestBacked.countries.has("FR")).toBe(true)

		using us = new SQLiteStreetNameLookup(dbPath, { countries: ["us"] })
		expect(us.countries.has("US")).toBe(true)
		expect(us.countries.has("FR")).toBe(false)

		expect(() => new SQLiteStreetNameLookup(emptyPath)).toThrow(/requires `countries` or a `layer_manifest`/u)
	})
})
