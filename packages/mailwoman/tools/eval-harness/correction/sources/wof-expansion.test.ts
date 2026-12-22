// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONLFile } from "@mailwoman/core/fs/writers"
import { OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { AtlasSearchableStatus, CorrectionCategory } from "#tools/eval-harness/correction/schema"
import { loadWOFScriptExpansionCases } from "#tools/eval-harness/correction/sources/wof-expansion"

describe("correction/sources/wof-expansion", () => {
	it("extracts zero-ODbL native-script WOF places while excluding Overture IDs, span-embed-v1, and v1/train", async () => {
		await using temp = await temporaryDirectory("correction-wof-exp-")
		const dataRoot = temp.path("data-root")

		await makeDirectories(dataRoot("db", "wof"))
		const candidateDBPath = dataRoot("db", "wof", "candidate.db")

		using db = new DatabaseClient<Record<string, never>>(candidateDBPath)

		db.exec(`
			CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE);
			CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT UNIQUE);
			CREATE TABLE candidate_interval (spr_id INTEGER PRIMARY KEY, pre INTEGER NOT NULL, post INTEGER NOT NULL);
			CREATE TABLE candidate_ancestor (spr_id INTEGER NOT NULL, depth INTEGER NOT NULL, parent_spr_id INTEGER NOT NULL, parent_placetype_id INTEGER NOT NULL, parent_name TEXT NOT NULL, parent_name_key TEXT NOT NULL, is_primary INTEGER NOT NULL);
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
				importance REAL,
				name_role TEXT,
				name_script TEXT,
				name_kind TEXT,
				name_attestation TEXT
			);
		`)

		db.exec(`
			INSERT INTO country_codes VALUES (1, 'JP'), (2, 'SA'), (3, 'KR'), (4, 'US');
			INSERT INTO placetype_codes VALUES (1, 'region'), (4, 'locality');
		`)

		const insertPlace = (
			sprID: number,
			countryID: number,
			nameKey: string,
			name: string,
			script: string,
			kind = "preferred"
		) => {
			db.prepare("INSERT INTO candidate_interval VALUES (?, 1, 2)").run(sprID)

			db.prepare(
				"INSERT INTO candidate VALUES (?, ?, 0, 4, -1.0, ?, ?, 35.0, 139.0, 35.0, 139.0, 35.0, 139.0, 1000, 0, 0.5, NULL, ?, ?, 'designated')"
			).run(nameKey, countryID, sprID, name, script, kind)
		}

		// Valid Japanese WOF locality
		insertPlace(100_001, 1, "あいおい", "Aioi", "Hira")
		// Excluded because present in span-embed-v1/pairs.jsonl
		insertPlace(100_002, 1, "あしかが", "Ashikaga", "Hira")
		// Excluded because present in v1/train.jsonl
		insertPlace(100_003, 1, "あつぎ", "Atsugi", "Hira")
		// Excluded because Overture ODbL synthetic ID >= 8e12
		insertPlace(OVERTURE_ID_BASE + 99, 1, "おおさか", "Osaka", "Hira")
		// Excluded because foreign script for US
		insertPlace(100_004, 4, "とうきょう", "Tokyo", "Hira")
		// Valid Arabic WOF locality in SA
		insertPlace(200_001, 2, "الرياض", "الرياض", "Arab")
		// Valid NFD Hangul WOF locality in KR (normalizes to NFC syllables).
		insertPlace(300_001, 3, "부산".normalize("NFD"), "Busan", "Hang")

		await writeLocalJSONLFile(
			[{ pairID: "p1", groupID: "wof:100002", query: "あしかが", positive: "Ashikaga" }],
			dataRoot("training", "span-embed-v1", "pairs.jsonl")
		)

		await writeLocalJSONLFile(
			[{ entityGroupID: "wof:100003", input: "あつぎ" }],
			dataRoot("eval", "correction-splits", "v1", "train.jsonl")
		)

		const result = await loadWOFScriptExpansionCases({
			dataRoot,
			specs: [
				{ script: "Japanese", targetNewClusters: 10, keyRanges: [[0x30_40, 0x31_00]], regionFirst: true },
				{ script: "Arabic", targetNewClusters: 10, keyRanges: [[0x06_00, 0x07_00]], regionFirst: false },
				{ script: "Hangul", targetNewClusters: 10, keyRanges: [[0x11_00, 0x12_00]], regionFirst: true },
			],
		})

		expect(result.summary.loaded).toBe(true)
		expect(result.cases).toHaveLength(3)

		const byID = new Map(result.cases.map((c) => [c.entityGroupID, c] as const))

		expect(byID.has("wof:100001")).toBe(true)
		expect(byID.get("wof:100001")?.script).toBe("Japanese")
		expect(byID.get("wof:100001")?.category).toBe(CorrectionCategory.Clean)
		expect(byID.get("wof:100001")?.atlas_searchable).toBe(AtlasSearchableStatus.Searchable)

		expect(byID.has("wof:200001")).toBe(true)
		expect(byID.get("wof:200001")?.script).toBe("Arabic")

		expect(byID.has("wof:300001")).toBe(true)
		expect(byID.get("wof:300001")?.script).toBe("Hangul")
		expect(byID.get("wof:300001")?.input).toBe("부산")

		// Excluded records never appear.
		expect(byID.has("wof:100002")).toBe(false)
		expect(byID.has("wof:100003")).toBe(false)
		expect(byID.has("wof:100004")).toBe(false)
		expect(byID.has(`wof:${OVERTURE_ID_BASE + 99}`)).toBe(false)
	})
})
