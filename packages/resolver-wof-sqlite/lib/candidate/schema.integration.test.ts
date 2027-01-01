// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ResolvedPlace } from "@mailwoman/core/resolver"
import { OutcomeLayer } from "@mailwoman/core/resolver/outcome"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { mergeByWikidata, partitionByOutcome } from "@mailwoman/resolver/outcome/ordering"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import { createLandmarkTables, type LandmarkDatabase } from "#landmark"
import { landmarkNameKey } from "#landmark/rows"
import type { WOFDatabase } from "#schema"

const PORTLAND = 101
const MANHATTAN = 102
const SMALL_TOWN = 103
const DEPRECATED_PLACE = 104

function buildAdminFixture(path: PathBuilderLike): void {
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
		CREATE TABLE concordances (id INTEGER NOT NULL, other_id TEXT NOT NULL, other_source TEXT NOT NULL);

		INSERT INTO spr VALUES (${PORTLAND}, 'Portland', 'locality', 'US', 45.52, -122.68, 45.4, -122.8, 45.6, -122.5, 1, 0);
		INSERT INTO spr VALUES (${MANHATTAN}, 'Manhattan', 'borough', 'US', 40.78, -73.97, 40.7, -74.02, 40.88, -73.91, 1, 0);
		INSERT INTO spr VALUES (${SMALL_TOWN}, 'Olympus', 'locality', 'US', 41.0, -80.0, 40.9, -80.1, 41.1, -79.9, 1, 0);
		INSERT INTO spr VALUES (${DEPRECATED_PLACE}, 'OldTown', 'locality', 'US', 40.0, -70.0, 39.9, -70.1, 40.1, -69.9, 0, 1);

		INSERT INTO place_population VALUES (${PORTLAND}, 650000);
		INSERT INTO place_population VALUES (${MANHATTAN}, 1600000);
		INSERT INTO place_population VALUES (${SMALL_TOWN}, 500);

		INSERT INTO concordances VALUES (${PORTLAND}, 'Q6106', 'wd:id');
		INSERT INTO concordances VALUES (${PORTLAND}, '5746545', 'gn:id');
		INSERT INTO concordances VALUES (${MANHATTAN}, 'Q11299', 'wd:id');
		INSERT INTO concordances VALUES (${SMALL_TOWN}, 'Q999001', 'wd:id');
		INSERT INTO concordances VALUES (${DEPRECATED_PLACE}, 'Q999999', 'wd:id');
	`)
}

async function buildLandmarksFixture(path: PathBuilderLike): Promise<void> {
	using db = new DatabaseClient<LandmarkDatabase>(path)

	await createLandmarkTables(db)

	await db
		.insertInto("landmark_name")
		.values([
			{
				name_key: landmarkNameKey("Manhattan"),
				qid: "Q11299",
				name: "Manhattan",
				kind: "venue",
				country: "US",
				latitude: 40.78,
				longitude: -73.97,
				sitelinks: 199,
				code: null,
				is_primary: 1,
				importance: null,
				h3_cell: null,
			},
			{
				name_key: landmarkNameKey("Olympus"),
				qid: "Q80344",
				name: "Mount Olympus",
				kind: "venue",
				country: "GR",
				latitude: 40.085,
				longitude: 22.358,
				sitelinks: 99,
				code: null,
				is_primary: 1,
				importance: null,
				h3_cell: null,
			},
		])
		.execute()
}

describe("candidate.db concordances and candidate_sitelinks", () => {
	let scratch: TemporaryDirectory
	let lookup: WOFCandidateTableLookup
	let builtCounts: { concordances: number | null; sitelinks: number | null }

	beforeAll(async () => {
		scratch = await temporaryDirectory("mailwoman-candidate-sitelinks-")
		const adminPath = scratch.path("admin.db")
		const landmarksPath = scratch.path("landmarks.db")
		const candidatePath = scratch.path("candidate.db")

		buildAdminFixture(adminPath)
		await buildLandmarksFixture(landmarksPath)

		const built = await buildCandidateTable({
			input: adminPath,
			output: candidatePath,
			landmarksDBPath: landmarksPath,
			sitelinksByQID: new Map([
				["Q6106", 120],
				["Q999001", 4],
			]),
		})

		builtCounts = { concordances: built.concordances, sitelinks: built.sitelinks }
		lookup = new WOFCandidateTableLookup({ databasePath: candidatePath })
	})

	afterAll(async () => {
		lookup[Symbol.dispose]()
		await scratch[Symbol.asyncDispose]()
	})

	test("copies only wd:id concordances for included places and exposes wikidata + sitelinkProminence", async () => {
		expect(builtCounts.concordances).toBe(3)
		expect(builtCounts.sitelinks).toBe(3)

		const [portland] = await lookup.findPlace({ text: "Portland" })
		const [manhattan] = await lookup.findPlace({ text: "Manhattan" })
		const [smallTown] = await lookup.findPlace({ text: "Olympus" })

		expect(portland?.wikidata).toBe("Q6106")
		expect(portland?.sitelinkProminence).toBeCloseTo(Math.log10(121), 6)

		expect(manhattan?.wikidata).toBe("Q11299")
		expect(manhattan?.sitelinkProminence).toBeCloseTo(Math.log10(200), 6)

		expect(smallTown?.wikidata).toBe("Q999001")
		expect(smallTown?.sitelinkProminence).toBeCloseTo(Math.log10(5), 6)

		// Direct place() probe also returns wikidata and sitelinkProminence
		const byID = lookup.place(MANHATTAN)
		expect(byID?.wikidata).toBe("Q11299")
		expect(byID?.sitelinkProminence).toBeCloseTo(Math.log10(200), 6)
	})

	test("mergeByWikidata deduplicates candidate + landmark rows and orderGroup interleaves by sitelinkProminence", async () => {
		const [manhattanCandidate] = await lookup.findPlace({ text: "Manhattan" })
		const [olympusTown] = await lookup.findPlace({ text: "Olympus" })

		// 1. Deduplicate across layers when both rows have Q11299.
		const merged = mergeByWikidata([
			{
				...manhattanCandidate!,
				layer: OutcomeLayer.Candidate,
				outcomes: [{ outcome: "place.borough", contested: false, sources: ["candidate:default"] }],
			},
			{
				...manhattanCandidate!,
				id: "Q11299",
				name: "Manhattan",
				placetype: "venue",
				country: "US",
				lat: 40.78,
				lon: -73.97,
				score: 2,
				exactMatch: true,
				layer: OutcomeLayer.Landmarks,
				wikidata: "Q11299",
				sitelinkProminence: Math.log10(200),
				outcomes: [{ outcome: "natural.island", contested: false, sources: ["landmarks:asserted"] }],
			},
		])

		expect(merged).toHaveLength(1)
		expect(merged[0]!.outcomes?.map((m) => m.outcome)).toEqual(["natural.island", "place.borough"])
		expect(merged[0]!.sitelinkProminence).toBeCloseTo(Math.log10(200), 6)

		// 2. Mount Olympus (landmark, 99 sitelinks -> log10(100) = 2.0) beats Olympus small town
		// (candidate, 4 sitelinks -> log10(5) ≈ 0.699) inside the same group.
		// This confirms orderGroup sorts by sitelinkProminence rather than LAYER_ORDER.
		const townRow: ResolvedPlace = {
			...olympusTown!,
			layer: OutcomeLayer.Candidate,
			outcomes: [{ outcome: "place.locality", contested: false, sources: ["candidate:default"] }],
		}

		const mountainRow: ResolvedPlace = {
			...olympusTown!,
			id: "Q80344",
			name: "Mount Olympus",
			placetype: "venue",
			country: "GR",
			lat: 40.085,
			lon: 22.358,
			score: 2,
			exactMatch: true,
			layer: OutcomeLayer.Landmarks,
			wikidata: "Q80344",
			sitelinkProminence: Math.log10(100),
			outcomes: [{ outcome: "place.locality", contested: false, sources: ["landmarks:asserted"] }],
		}

		const ordered = partitionByOutcome([townRow, mountainRow], { hint: "place", headOrder: null }, null)

		expect(ordered.map((r) => r.id)).toEqual(["Q80344", SMALL_TOWN])
	})
})
