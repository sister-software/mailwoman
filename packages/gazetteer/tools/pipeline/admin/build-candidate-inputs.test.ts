// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A contributing database's own tier decides whether the candidate build takes its rows.
 *
 *   The fixture is the state the lab host's `postalcode-ni-osm.db` has no `layer_manifest`
 *   and records `tier = build-local` in a `meta` table.
 *   Without the opt-in, the build stops before opening the admin gazetteer.
 *   An absent admin database therefore proves the order.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { CANDIDATE_KEY_FOLD_TABLE, CandidateKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { afterAll, beforeAll, expect, test } from "vitest"

import { buildCandidate } from "#tools/pipeline"

let root: TemporaryDirectory
let ni: PathBuilder

beforeAll(async () => {
	root = await temporaryDirectory("candidate-inputs-")
	ni = root.path("postalcode-ni-osm.db")

	using db = new DatabaseClient<WOFDatabase>(ni)

	db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
	db.prepare("INSERT INTO meta VALUES ('license', 'Open Database License (ODbL) 1.0')").run()
	db.prepare("INSERT INTO meta VALUES ('tier', 'build-local')").run()
})

afterAll(() => root[Symbol.asyncDispose]())

test("buildCandidate refuses a build-local database before building, and names it", async () => {
	const out = root.path("candidate.db")

	await expect(
		buildCandidate({
			adminDB: root.path("nope.db"),
			out,
			postcodeDatabases: [ni.toString()],
			localityDatabases: [],
			importanceDB: false,
		})
	).rejects.toThrow(/permits no publication/)

	await expect(
		buildCandidate({
			adminDB: root.path("nope.db"),
			out,
			postcodeDatabases: [ni.toString()],
			localityDatabases: [],
			importanceDB: false,
		})
	).rejects.toThrow(new RegExp(`${ni.toString()} \\(postalcode-ni-osm\\) tier build-local, recorded in meta`))

	// Refused before any output existed.
	await expect(pathExists(out)).resolves.toBe(false)
})

test("buildCandidate adds a build-local database when asked, and says so before the build", async () => {
	const phases: string[] = []

	// The build then fails on the absent admin gazetteer.
	// That failure differs from the refusal above.
	const candidate = await buildCandidate({
		adminDB: root.path("nope.db"),
		out: root.path("candidate-local.db"),
		postcodeDatabases: [ni.toString()],
		localityDatabases: [],
		importanceDB: false,
		includeBuildLocalInputs: true,
		onProgress: (phase, message) => phases.push(`${phase}: ${message}`),
	}).then(
		() => "built",
		(error: unknown) => (error as Error).message
	)

	expect(candidate).not.toMatch(/permits no publication/)

	expect(phases).toContainEqual(
		"input-terms: adding 1 database(s) whose tier permits no publication, as asked: postalcode-ni-osm (build-local)"
	)
})

test("buildCandidate leaves the previous artifact in place when the build fails, and removes its temporary file", async () => {
	const out = root.path("candidate-previous.db")

	await writeLocalTextFile("previous", out)

	// The absent admin gazetteer fails the build inside buildCandidateTable,
	// after the contributing databases are admitted.
	await expect(
		buildCandidate({
			adminDB: root.path("nope.db"),
			out,
			postcodeDatabases: [ni.toString()],
			localityDatabases: [],
			importanceDB: false,
			includeBuildLocalInputs: true,
		})
	).rejects.toThrow(/unable to open database/)

	await expect(readLocalTextFile(out)).resolves.toBe("previous")
	await expect(pathExists(`${out}.tmp-${process.pid}`)).resolves.toBe(false)
})

test("buildCandidate with excludeShareAlikeInputs refuses an ODbL admin database", async () => {
	const odblAdmin = root.path("admin-odbl.db")

	using db = new DatabaseClient<WOFDatabase>(odblAdmin)
	db.exec("CREATE TABLE layer_manifest (name TEXT PRIMARY KEY, version TEXT NOT NULL, tier TEXT, license TEXT)")

	db.prepare("INSERT INTO layer_manifest VALUES (?, ?, ?, ?)").run(
		"admin-global-priority",
		"2026-12-16",
		"build-local",
		"LicenseRef-WhosOnFirst-Mixed AND ODbL-1.0 AND CC-BY-4.0"
	)

	await expect(
		buildCandidate({
			adminDB: odblAdmin,
			out: root.path("candidate-odbl-admin.db"),
			postcodeDatabases: [],
			localityDatabases: [],
			importanceDB: false,
			excludeShareAlikeInputs: true,
		})
	).rejects.toThrow(/--no-overture/)
})

test("buildCandidate with excludeShareAlikeInputs drops ODbL postcode databases before build-local refusal", async () => {
	const permissiveAdmin = root.path("admin-permissive.db")

	using db = new DatabaseClient<WOFDatabase>(permissiveAdmin)
	db.exec("CREATE TABLE layer_manifest (name TEXT PRIMARY KEY, version TEXT NOT NULL, tier TEXT, license TEXT)")

	db.prepare("INSERT INTO layer_manifest VALUES (?, ?, ?, ?)").run(
		"admin-global-priority",
		"2026-12-16",
		"build-local",
		"LicenseRef-WhosOnFirst-Mixed AND CC-BY-4.0"
	)

	const phases: string[] = []

	// `postalcode-ni-osm.db` is dropped by `excludeShareAlikeInputs` before the tier check,
	// so the run proceeds past input admission into `buildCandidateTable`.
	const message = await buildCandidate({
		adminDB: permissiveAdmin,
		out: root.path("candidate-permissive.db"),
		postcodeDatabases: [ni.toString()],
		localityDatabases: [],
		importanceDB: false,
		excludeShareAlikeInputs: true,
		onProgress: (phase, detail) => phases.push(`${phase}: ${detail}`),
	}).then(
		() => "built",
		(error: unknown) => (error as Error).message
	)

	expect(message).not.toMatch(/permits no publication/)
	expect(phases).toContainEqual("input-terms: excluding 1 share-alike database(s): postalcode-ni-osm (ODbL-1.0)")
})

function buildMinimalArabicAdminDB(path: PathBuilder): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, min_longitude REAL, max_latitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE place_search (wof_id INTEGER PRIMARY KEY, alt_names TEXT);
		CREATE TABLE place_abbr (id INTEGER PRIMARY KEY, abbr TEXT);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
		CREATE TABLE layer_manifest (name TEXT PRIMARY KEY, version TEXT NOT NULL, tier TEXT, license TEXT);

		INSERT INTO layer_manifest VALUES ('admin-fixture', '2026-12-21', 'build-local', 'CC0-1.0');
		INSERT INTO spr VALUES (100, 'Egypt', 'country', 'EG', 26.8, 30.8, 22.0, 24.7, 31.7, 36.9, -1, 0);
		INSERT INTO spr VALUES (200, 'القاهرة', 'locality', 'EG', 30.04, 31.24, 29.9, 31.1, 30.2, 31.4, -1, 0);
		INSERT INTO place_population VALUES (100, 109000000);
		INSERT INTO place_population VALUES (200, 9540000);
		INSERT INTO ancestors VALUES (200, 100, 'country');
	`)
}

test("buildCandidate passes ArabicLetterVariants key fold by default and writes candidate_key_fold", async () => {
	const adminDB = root.path("admin-arabic.db")
	const out = root.path("candidate-arabic.db")

	buildMinimalArabicAdminDB(adminDB)

	await buildCandidate({
		adminDB,
		out,
		postcodeDatabases: [],
		localityDatabases: [],
		importanceDB: false,
		outcomesReposRoot: false,
		landmarksDB: false,
		boundariesDB: false,
	})

	using db = new DatabaseClient<CandidateDatabase>(out, { readOnly: true })

	const folds = (db.prepare(`SELECT fold FROM ${CANDIDATE_KEY_FOLD_TABLE}`).all() as { fold: string }[]).map(
		(row) => row.fold
	)

	expect(folds).toEqual([CandidateKeyFold.ArabicLetterVariants])

	const keys = (db.prepare("SELECT name_key FROM candidate WHERE spr_id = 200").all() as { name_key: string }[]).map(
		(row) => row.name_key
	)

	// Arabic letter ة folds to ه under ArabicLetterVariants.
	expect(keys).toContain("القاهره")
	expect(keys).not.toContain("القاهرة")
})
