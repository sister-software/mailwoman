// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { buildCandidateTable } from "#build/candidate"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import type { CandidateDatabase } from "#candidate/schema"
import { buildPlaceSearchFTS } from "#fts"
import type { WOFDatabase } from "#schema"
import { classifyWOFName } from "#schema/name-variant"
import { createUnifiedSchema, populateAncestors } from "#schema/unified"

const NEW_YORK_ID = 85_977_539
const TOKYO_ID = 102_030_405

describe("candidate.db administrative name variants", () => {
	test("ニューヨーク resolves to New York with kind, attestation and script, and Tokyo/東京/Tōkyō share one identity", async () => {
		await using scratch = await temporaryDirectory("mailwoman-name-variants-")
		const adminPath = scratch.path("admin.db")
		const candidatePath = scratch.path("candidate.db")

		{
			using db = new DatabaseClient<WOFDatabase>(adminPath)
			await createUnifiedSchema(db)

			db.prepare(
				`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified)
				 VALUES (?, -1, ?, 'locality', ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
			).run(NEW_YORK_ID, "New York", "US", 40.7128, -74.006, 40.47, -74.26, 40.92, -73.7)

			db.prepare(
				`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified)
				 VALUES (?, -1, ?, 'locality', ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
			).run(TOKYO_ID, "東京", "JP", 35.6762, 139.6503, 35.5, 139.5, 35.9, 139.9)

			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(NEW_YORK_ID, 8_804_190)
			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(TOKYO_ID, 14_094_034)
			db.exec("CREATE TABLE place_abbr (id INTEGER NOT NULL, abbr TEXT NOT NULL)")

			const insName = db.prepare(
				`INSERT INTO names (id, name, placetype, country, language, privateuse, official, lastmodified, source, script, kind, attestation)
				 VALUES (?, ?, 'locality', ?, ?, ?, ?, 0, 'wof', ?, ?, ?)`
			)

			const addName = (
				id: number,
				name: string,
				country: string,
				language: string,
				privateuse: string,
				official: number
			) => {
				const meta = classifyWOFName({ name, language, privateuse, official, country })

				insName.run(id, name, country, language, privateuse, official, meta.script, meta.kind, meta.attestation)
			}

			addName(NEW_YORK_ID, "New York", "US", "eng", "preferred", 1)
			addName(NEW_YORK_ID, "ニューヨーク", "US", "jpn", "preferred", 0)
			addName(NEW_YORK_ID, "Big Apple", "US", "eng", "colloquial", 0)

			addName(TOKYO_ID, "東京", "JP", "jpn", "preferred", 1)
			addName(TOKYO_ID, "Tokyo", "JP", "eng", "preferred", 0)
			addName(TOKYO_ID, "Tōkyō", "JP", "jpn", "variant", 0)

			populateAncestors(db)
			buildPlaceSearchFTS(db)
		}

		await buildCandidateTable({ input: adminPath, output: candidatePath })

		using lookup = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const kanaHits = await lookup.findPlace({ text: "ニューヨーク", placetype: "locality" })
		expect(kanaHits[0]?.id).toBe(NEW_YORK_ID)
		expect(kanaHits[0]?.name).toBe("New York")
		expect(kanaHits[0]?.matchedAlias).toBe(true)

		expect(kanaHits[0]?.match).toEqual({
			kind: NameKind.Exonym,
			attestation: EpistemicStatus.Observed,
			script: "Kana",
		})

		// Script filter admits matching script and excludes mismatched script.
		expect(await lookup.findPlace({ text: "ニューヨーク", placetype: "locality", script: "Kana" })).toHaveLength(1)
		expect(await lookup.findPlace({ text: "ニューヨーク", placetype: "locality", script: "Latn" })).toHaveLength(0)

		const nyPrimary = await lookup.findPlace({ text: "New York", placetype: "locality" })

		expect(nyPrimary[0]?.match).toEqual({
			kind: NameKind.Preferred,
			attestation: EpistemicStatus.Designated,
			script: "Latn",
		})

		// Tokyo, 東京, and Tōkyō all resolve to the same identity with their recorded variant provenance.
		const [hanTokyo] = await lookup.findPlace({ text: "東京", placetype: "locality" })
		const [exonymTokyo] = await lookup.findPlace({ text: "Tokyo", placetype: "locality" })
		const [macronTokyo] = await lookup.findPlace({ text: "Tōkyō", placetype: "locality" })

		expect(hanTokyo?.id).toBe(TOKYO_ID)
		expect(exonymTokyo?.id).toBe(TOKYO_ID)
		expect(macronTokyo?.id).toBe(TOKYO_ID)

		expect(hanTokyo?.match).toEqual({
			kind: NameKind.Preferred,
			attestation: EpistemicStatus.Designated,
			script: "Hani",
		})

		expect(exonymTokyo?.match).toEqual({
			kind: NameKind.Exonym,
			attestation: EpistemicStatus.Observed,
			script: "Latn",
		})
	})

	test("reads legacy candidate databases that lack name_script, name_kind and name_attestation without fabricating values", async () => {
		await using scratch = await temporaryDirectory("mailwoman-legacy-candidate-")
		const legacyPath = scratch.path("legacy-candidate.db")

		{
			using db = new DatabaseClient<CandidateDatabase>(legacyPath)

			db.exec(`
				CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE);
				CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT UNIQUE);
				CREATE TABLE candidate (
					name_key TEXT NOT NULL,
					country_id INTEGER NOT NULL,
					region_id INTEGER NOT NULL,
					placetype_id INTEGER NOT NULL,
					neg_rank REAL NOT NULL,
					spr_id INTEGER NOT NULL,
					name TEXT,
					latitude REAL,
					longitude REAL,
					min_lat REAL,
					min_lon REAL,
					max_lat REAL,
					max_lon REAL,
					population INTEGER,
					is_primary INTEGER,
					PRIMARY KEY (name_key, country_id, region_id, placetype_id, neg_rank, spr_id)
				) WITHOUT ROWID;
				INSERT INTO country_codes VALUES (0, 'US');
				INSERT INTO placetype_codes VALUES (0, 'locality');
				INSERT INTO candidate VALUES ('new york', 0, 0, 0, -6.9, ${NEW_YORK_ID}, 'New York', 40.7128, -74.006, 40.47, -74.26, 40.92, -73.7, 8804190, 1);
			`)
		}

		using lookup = new WOFCandidateTableLookup({ databasePath: legacyPath })
		const [hit] = await lookup.findPlace({ text: "New York", placetype: "locality", script: "Latn" })

		expect(hit?.id).toBe(NEW_YORK_ID)
		expect(hit?.match).toBeUndefined()
	})
})
