// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import {
	concordPlaceTags,
	extractINSEECode,
	extractWikidataQID,
	loadWOFConcordances,
} from "#tools/pipeline/staging/concordance"

describe("concordance helpers", () => {
	it("normalizes single and semicolon-delimited Wikidata QIDs", () => {
		expect(extractWikidataQID("Q1842")).toBe("Q1842")
		expect(extractWikidataQID(" q90 ; Q123 ")).toBe("Q90")
		expect(extractWikidataQID("invalid;Q42")).toBe("Q42")
		expect(extractWikidataQID("Q0")).toBeNull()
		expect(extractWikidataQID(null)).toBeNull()
	})

	it("extracts French 5-character INSEE codes including Corsica", () => {
		expect(extractINSEECode(stringifyJSON({ "ref:INSEE": "75056" }))).toBe("75056")
		expect(extractINSEECode(stringifyJSON({ "ref:FR:INSEE": "2a004" }))).toBe("2A004")
		expect(extractINSEECode(stringifyJSON({ insee: "2B033" }))).toBe("2B033")
		expect(extractINSEECode(stringifyJSON({ "ref:INSEE": "1234" }))).toBeNull()
		expect(extractINSEECode("{not-json")).toBeNull()
	})

	it("loads wd:id from candidate.db and fra-insee:code from admin.db and prefers wikidata over insee", async () => {
		await using dir = await temporaryDirectory("wof-concord-")
		const candidatePath = dir.path("candidate.db")
		const adminPath = dir.path("admin.db")

		{
			using db = new DatabaseClient<CandidateDatabase>(candidatePath)

			db.exec(
				`CREATE TABLE concordances (id INTEGER, other_source TEXT, other_id TEXT);
				 INSERT INTO concordances VALUES (101751119, 'wd:id', 'Q90'), (101751999, 'wd:id', 'Q1842');`
			)
		}

		{
			using db = new DatabaseClient<CandidateDatabase>(adminPath)

			db.exec(
				`CREATE TABLE concordances (id INTEGER, other_source TEXT, other_id TEXT);
				 INSERT INTO concordances VALUES (101751119, 'fra-insee:code', '75056'), (404376073, 'fra-insee:code', '01001');`
			)
		}

		const maps = loadWOFConcordances({ candidatePath, adminPath })

		expect(maps.byWikidata.get("Q90")).toBe(101_751_119)
		expect(maps.byWikidata.get("Q1842")).toBe(101_751_999)
		expect(maps.byINSEE.get("01001")).toBe(404_376_073)

		expect(concordPlaceTags("Q90", stringifyJSON({ "ref:INSEE": "75056" }), maps)).toEqual({
			wofID: 101_751_119,
			basis: "wikidata",
			hasWikidataTag: true,
			hasINSEETag: true,
		})

		expect(concordPlaceTags(null, stringifyJSON({ "ref:INSEE": "01001" }), maps)).toEqual({
			wofID: 404_376_073,
			basis: "insee",
			hasWikidataTag: false,
			hasINSEETag: true,
		})

		expect(concordPlaceTags("Q99999999", stringifyJSON({ "ref:INSEE": "99999" }), maps)).toEqual({
			wofID: null,
			basis: null,
			hasWikidataTag: true,
			hasINSEETag: true,
		})
	})
})
