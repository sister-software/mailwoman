// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { workspacePath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import {
	mineFilingTypoRepairs,
	runFilingTypoMinerPipeline,
} from "#tools/eval-harness/correction/adjudicate/filing/miner"
import { FilingRepairType, FilingSourceFormat } from "#tools/eval-harness/correction/adjudicate/filing/types"
import {
	isGermanicNordicDigraphVariant,
	isNumericOnlySingleEdit,
	isWhitespaceOnlyDifference,
} from "#tools/eval-harness/correction/adjudicate/register/queries"
import { canonicalCorrectionAddressKey } from "#tools/eval-harness/correction/schema"

async function buildSyntheticMinerFixture(dataRoot: PathBuilder): Promise<void> {
	await makeDirectories(dataRoot("db", "addresses", "us", "2026-12-21"))
	await makeDirectories(dataRoot("db", "addresses", "us-wa", "2026-12-21"))

	const lookupPath = dataRoot("db", "addresses", "us-wa", "2026-12-21", "lookup.db")
	const detailPath = dataRoot("db", "addresses", "us-wa", "2026-12-21", "detail.db")

	using lookupDB = new DatabaseClient<Record<string, never>>(lookupPath)

	lookupDB.exec(`
		CREATE TABLE source (source_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, license TEXT, authority TEXT, records INTEGER NOT NULL, has_external_ids INTEGER);
		CREATE TABLE key_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
		CREATE TABLE key_locality (scope TEXT NOT NULL, street TEXT NOT NULL, number TEXT NOT NULL, address_id INTEGER NOT NULL, lat REAL, lon REAL, source_id INTEGER, PRIMARY KEY (scope, street, number, address_id));
		CREATE TABLE street_postcode (scope TEXT NOT NULL, street TEXT NOT NULL, lat REAL, lon REAL, min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL, points INTEGER, PRIMARY KEY (scope, street));
		CREATE TABLE street_alias_postcode (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street));
		CREATE TABLE street_alias_locality (scope TEXT NOT NULL, street_canon TEXT NOT NULL, street TEXT NOT NULL, status TEXT, superseded_by TEXT, PRIMARY KEY (scope, street_canon, street));

		INSERT INTO source VALUES (1, 'usgov-nad', 'public-domain', 'DOT', 20, 0);

		-- Unique edit-1 street typo & locality typo & invalid postcode typo target: 100 Redmond Way, Redmond WA 98052
		INSERT INTO key_postcode VALUES ('98052', 'redmond way', '100', 1, 47.674, -122.121, 1);
		INSERT INTO key_locality VALUES ('redmond', 'redmond way', '100', 1, 47.674, -122.121, 1);
		INSERT INTO street_postcode VALUES ('98052', 'redmond way', 47.674, -122.121, 47.674, 47.674, -122.121, -122.121, 1);
		INSERT INTO street_alias_postcode VALUES ('98052', 'way redmond', 'redmond way', NULL, NULL);
		INSERT INTO street_alias_locality VALUES ('redmond', 'way redmond', 'redmond way', NULL, NULL);

		-- Second unique street for locality typo & confirm quarantine test: 250 Kirkland Avenue, Kirkland WA 98033
		INSERT INTO key_postcode VALUES ('98033', 'kirkland avenue', '250', 2, 47.681, -122.208, 1);
		INSERT INTO key_locality VALUES ('kirkland', 'kirkland avenue', '250', 2, 47.681, -122.208, 1);
		INSERT INTO street_postcode VALUES ('98033', 'kirkland avenue', 47.681, -122.208, 47.681, 47.681, -122.208, -122.208, 1);
		INSERT INTO street_alias_postcode VALUES ('98033', 'avenue kirkland', 'kirkland avenue', NULL, NULL);
		INSERT INTO street_alias_locality VALUES ('kirkland', 'avenue kirkland', 'kirkland avenue', NULL, NULL);

		-- Third unique street for invalid-postcode edit-1 typo: 400 Bellevue Way, Bellevue WA 98004 (98009 does NOT exist!)
		INSERT INTO key_postcode VALUES ('98004', 'bellevue way', '400', 3, 47.610, -122.201, 1);
		INSERT INTO key_locality VALUES ('bellevue', 'bellevue way', '400', 3, 47.610, -122.201, 1);
		INSERT INTO street_postcode VALUES ('98004', 'bellevue way', 47.610, -122.201, 47.610, 47.610, -122.201, -122.201, 1);
		INSERT INTO street_alias_postcode VALUES ('98004', 'way bellevue', 'bellevue way', NULL, NULL);
		INSERT INTO street_alias_locality VALUES ('bellevue', 'way bellevue', 'bellevue way', NULL, NULL);

		-- Omitted thoroughfare class competing streets: 100 Main St + 100 Main Ave in 98052
		INSERT INTO key_postcode VALUES ('98052', 'main street', '100', 4, 47.675, -122.122, 1);
		INSERT INTO key_postcode VALUES ('98052', 'main avenue', '100', 5, 47.676, -122.123, 1);
		INSERT INTO street_postcode VALUES ('98052', 'main street', 47.675, -122.122, 47.675, 47.675, -122.122, -122.122, 1);
		INSERT INTO street_postcode VALUES ('98052', 'main avenue', 47.676, -122.123, 47.676, 47.676, -122.123, -122.123, 1);

		-- Ambiguous 2-candidate edit-1 scope: 200 Linden Street + 200 Lindon Street in 98053
		INSERT INTO key_postcode VALUES ('98053', 'linden street', '200', 6, 47.680, -122.050, 1);
		INSERT INTO key_postcode VALUES ('98053', 'lindon street', '200', 7, 47.681, -122.051, 1);
		INSERT INTO street_postcode VALUES ('98053', 'linden street', 47.680, -122.050, 47.680, 47.680, -122.050, -122.050, 1);
		INSERT INTO street_postcode VALUES ('98053', 'lindon street', 47.681, -122.051, 47.681, 47.681, -122.051, -122.051, 1);

		-- Valid written postcode conflict: 05827 exists in register, 50 Birch Street lives in 05826
		INSERT INTO key_postcode VALUES ('05826', 'birch street', '50', 8, 44.50, -72.10, 1);
		INSERT INTO key_locality VALUES ('barton', 'birch street', '50', 8, 44.50, -72.10, 1);
		INSERT INTO street_postcode VALUES ('05826', 'birch street', 44.50, -72.10, 44.50, 44.50, -72.10, -72.10, 1);
		INSERT INTO key_postcode VALUES ('05827', 'cedar lane', '10', 9, 44.52, -72.12, 1);
		INSERT INTO key_locality VALUES ('concord', 'cedar lane', '10', 9, 44.52, -72.12, 1);
		INSERT INTO street_postcode VALUES ('05827', 'cedar lane', 44.52, -72.12, 44.52, 44.52, -72.12, -72.12, 1);

		-- Confirm quarantine target: 300 Bothell Way, Bothell WA 98011
		INSERT INTO key_postcode VALUES ('98011', 'bothell way', '300', 10, 47.760, -122.205, 1);
		INSERT INTO key_locality VALUES ('bothell', 'bothell way', '300', 10, 47.760, -122.205, 1);
		INSERT INTO street_postcode VALUES ('98011', 'bothell way', 47.760, -122.205, 47.760, 47.760, -122.205, -122.205, 1);
	`)

	using detailDB = new DatabaseClient<Record<string, never>>(detailPath)

	detailDB.exec(`
		CREATE TABLE address (
			address_id INTEGER PRIMARY KEY,
			source_id INTEGER NOT NULL,
			source_record_id TEXT NOT NULL,
			country TEXT NOT NULL,
			number TEXT NOT NULL,
			unit TEXT,
			street_raw TEXT NOT NULL,
			postcode TEXT,
			names TEXT NOT NULL,
			lat REAL NOT NULL,
			lon REAL NOT NULL
		);
	`)

	const namesFor = (city: string) =>
		stringifyJSON([
			{ level: "locality", form: "postal", value: city },
			{ level: "region", form: "written", value: "WA" },
		])

	const insert = detailDB.prepare("INSERT INTO address VALUES (?, 1, ?, 'US', ?, NULL, ?, ?, ?, 47.674, -122.121)")

	insert.run(1, "NAD-1", "100", "Redmond Way", "98052", namesFor("Redmond"))
	insert.run(2, "NAD-2", "250", "Kirkland Avenue", "98033", namesFor("Kirkland"))
	insert.run(3, "NAD-3", "400", "Bellevue Way", "98004", namesFor("Bellevue"))
	insert.run(4, "NAD-4", "100", "Main Street", "98052", namesFor("Redmond"))
	insert.run(5, "NAD-5", "100", "Main Avenue", "98052", namesFor("Redmond"))
	insert.run(6, "NAD-6", "200", "Linden Street", "98053", namesFor("Redmond"))
	insert.run(7, "NAD-7", "200", "Lindon Street", "98053", namesFor("Redmond"))
	insert.run(8, "NAD-8", "50", "Birch Street", "05826", namesFor("Barton"))
	insert.run(9, "NAD-9", "10", "Cedar Lane", "05827", namesFor("Concord"))
	insert.run(10, "NAD-10", "300", "Bothell Way", "98011", namesFor("Bothell"))

	await writeLocalJSONFileAtomically(
		{
			country: "US",
			version: "2026-12-21",
			regions: [
				{
					region: "us-wa",
					subdivision: "US-WA",
					lookup: { path: "addresses/us-wa/2026-12-21/lookup.db" },
					detail: { path: "addresses/us-wa/2026-12-21/detail.db" },
				},
			],
		},
		dataRoot("db", "addresses", "us", "2026-12-21", "manifest.json")
	)

	await writeLocalJSONFileAtomically(
		{
			schemaVersion: 1,
			countries: {
				US: { version: "2026-12-21", manifest: "addresses/us/2026-12-21/manifest.json" },
			},
		},
		dataRoot("db", "addresses", "index.json")
	)
}

describe("correction/adjudicate/filing/miner", () => {
	it("mines unique street, locality, and invalid-postcode edit-1 typos while rejecting omitted classes, ambiguous scopes, valid postcode conflicts, and v2/confirm collisions", async () => {
		await using temp = await temporaryDirectory("adjudicate-filing-miner-")
		const dataRoot = temp.path("data-root")

		await buildSyntheticMinerFixture(dataRoot)

		const v2Dir = temp.path("v2")

		await makeDirectories(v2Dir)

		const confirmTargetAddressKey = canonicalCorrectionAddressKey({
			country: "US",
			components: {
				house_number: "300",
				street: "Bothell Way",
				locality: "Bothell",
				region: "WA",
				postcode: "98011",
			},
		})

		await writeLocalTextFile(
			`${stringifyJSON({
				caseID: "v2-confirm:1",
				entityGroupID: "confirm-entity:bothell",
				linkedAliasGroupIDs: [],
				input: "300 Bothell Way, Bothell, WA 98011",
				addressKey: confirmTargetAddressKey,
			})}\n`,
			v2Dir("confirm.jsonl")
		)

		const filingsPath = temp.path("filings.jsonl")

		const filingRows = [
			// 1. Clean verbatim row -> ignored (no repair needed)
			{
				raw: "100 Redmond Way, Redmond, WA 98052",
				components: {
					house_number: "100",
					street: "Redmond Way",
					locality: "Redmond",
					region: "WA",
					postcode: "98052",
				},
				country: "US",
				source_id: "f-clean",
				license: "CC0-1.0",
			},
			// 2. Unique street edit-1 typo (explicit thoroughfare class "Way") -> MINED
			{
				raw: "100 Redmon Way, Redmond, WA 98052",
				components: { house_number: "100", street: "Redmon Way", locality: "Redmond", region: "WA", postcode: "98052" },
				country: "US",
				source_id: "f-street-typo",
				license: "CC0-1.0",
			},
			// 3. Unique locality edit-1 typo -> MINED
			{
				raw: "250 Kirkland Avenue, Kirklnd, WA 98033",
				components: {
					house_number: "250",
					street: "Kirkland Avenue",
					locality: "Kirklnd",
					region: "WA",
					postcode: "98033",
				},
				country: "US",
				source_id: "f-locality-typo",
				license: "CC0-1.0",
			},
			// 4. Unique invalid-postcode edit-1 typo (98009 absent in register, 98004 unique) -> MINED
			{
				raw: "400 Bellevue Way, Bellevue, WA 98009",
				components: {
					house_number: "400",
					street: "Bellevue Way",
					locality: "Bellevue",
					region: "WA",
					postcode: "98009",
				},
				country: "US",
				source_id: "f-postcode-typo",
				license: "CC0-1.0",
			},
			// 5. Omitted thoroughfare class (100 Main vs 100 Main St + 100 Main Ave) -> REJECTED
			{
				raw: "100 Main, Redmond, WA 98052",
				components: { house_number: "100", street: "Main", locality: "Redmond", region: "WA", postcode: "98052" },
				country: "US",
				source_id: "f-omitted-class",
				license: "CC0-1.0",
			},
			// 6. Ambiguous 2-candidate edit-1 street scope (Lindan -> Linden + Lindon) -> REJECTED
			{
				raw: "200 Lindan Street, Redmond, WA 98053",
				components: {
					house_number: "200",
					street: "Lindan Street",
					locality: "Redmond",
					region: "WA",
					postcode: "98053",
				},
				country: "US",
				source_id: "f-ambiguous-2",
				license: "CC0-1.0",
			},
			// 7. Valid written postcode conflict (05827 exists in register vs 05826) -> REJECTED
			{
				raw: "50 Birch Street, Barton, WA 05827",
				components: { house_number: "50", street: "Birch Street", locality: "Barton", region: "WA", postcode: "05827" },
				country: "US",
				source_id: "f-valid-pc-conflict",
				license: "CC0-1.0",
			},
			// 8. Street edit-1 typo whose repaired address collides with v2/confirm.jsonl -> QUARANTINED
			{
				raw: "300 Bothel Way, Bothell, WA 98011",
				components: { house_number: "300", street: "Bothel Way", locality: "Bothell", region: "WA", postcode: "98011" },
				country: "US",
				source_id: "f-confirm-collision",
				license: "CC0-1.0",
			},
		]

		await writeLocalTextFile(`${filingRows.map((r) => stringifyJSON(r)).join("\n")}\n`, filingsPath)

		const { candidates, summary } = await mineFilingTypoRepairs(
			[
				{
					sourceID: "gleif-lei",
					license: "CC0-1.0",
					path: filingsPath,
					format: FilingSourceFormat.CanonicalJSONL,
				},
			],
			{ dataRoot, v2SplitsDir: v2Dir, spotCheckSampleSize: 10 }
		)

		expect(candidates).toHaveLength(3)

		expect(summary.byRepairType).toEqual({
			street_typo_edit1: 1,
			locality_typo_edit1: 1,
			postcode_typo_edit1: 1,
		})

		expect(summary.quarantinedCollisionsBySplit.confirm).toBe(1)
		expect(summary.totalQuarantinedCollisions).toBe(1)

		const byType = new Map(candidates.map((item) => [item.repairType, item] as const))

		expect(byType.get(FilingRepairType.StreetTypoEdit1)?.acceptableFieldChanges[0]).toMatchObject({
			field: "street",
			from: "Redmon Way",
			to: "Redmond Way",
		})

		expect(byType.get(FilingRepairType.LocalityTypoEdit1)?.acceptableFieldChanges[0]).toMatchObject({
			field: "locality",
			from: "Kirklnd",
			to: "Kirkland",
		})

		expect(byType.get(FilingRepairType.PostcodeTypoEdit1)?.acceptableFieldChanges[0]).toMatchObject({
			field: "postcode",
			from: "98009",
			to: "98004",
		})

		// Verify pipeline emits JSONL, CSV, and appends markdown without duplicating the section.
		const outDir = temp.path("out")
		const reviewMD = temp.path("review.md")

		await writeLocalTextFile("# Existing Review\n", reviewMD)

		const pipe = await runFilingTypoMinerPipeline({
			sources: [
				{
					sourceID: "gleif-lei",
					license: "CC0-1.0",
					path: filingsPath,
					format: FilingSourceFormat.CanonicalJSONL,
				},
			],
			outDir,
			appendReviewMarkdownPath: reviewMD,
			options: { dataRoot, v2SplitsDir: v2Dir, spotCheckSampleSize: 10 },
		})

		const mdText = await readLocalTextFile(reviewMD)
		const csvText = await readLocalTextFile(pipe.spotCheckCSVPath)

		expect(mdText).toContain("# Existing Review")
		expect(mdText).toContain("Zero-ODbL Real-Filing Typo Miner Summary")
		expect(csvText).toContain("street_typo_edit1")
		expect(csvText).toContain("locality_typo_edit1")
		expect(csvText).toContain("postcode_typo_edit1")
	})

	it("refuses ODbL filing sources and detects numeric-only, whitespace-only, and digraph variants", async () => {
		expect(isNumericOnlySingleEdit("east 14th", "east 15th")).toBe(true)
		expect(isNumericOnlySingleEdit("redmon", "redmond")).toBe(false)
		expect(isWhitespaceOnlyDifference("lasalle", "la salle")).toBe(true)
		expect(isGermanicNordicDigraphVariant("hoelzlgasse", "holzlgasse")).toBe(true)
		expect(isGermanicNordicDigraphVariant("bahnhhofstrasse", "bahnhofstrasse")).toBe(false)

		await expect(
			mineFilingTypoRepairs([
				{
					sourceID: "osm-filings",
					license: "ODbL-1.0",
					path: "/nonexistent.jsonl",
					format: FilingSourceFormat.CanonicalJSONL,
				},
			])
		).rejects.toThrow(/zero-ODbL/iu)
	})

	it("never imports Mailwoman parser, geocoder, or ranker modules", async () => {
		const sourcePath = workspacePath(
			"mailwoman",
			"tools",
			"eval-harness",
			"correction",
			"adjudicate",
			"filing",
			"miner.ts"
		)

		const sourceText = await readLocalTextFile(sourcePath)

		expect(sourceText).not.toMatch(/from\s+["']#geocode\//u)
		expect(sourceText).not.toMatch(/from\s+["']#parse\//u)
		expect(sourceText).not.toMatch(/from\s+["']#engine\//u)
		expect(sourceText).not.toMatch(/from\s+["']@mailwoman\/neural/u)
		expect(sourceText).not.toMatch(/from\s+["']@mailwoman\/resolver\/ranking/u)
	})
})
