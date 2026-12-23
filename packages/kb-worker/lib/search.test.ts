// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SearchRecord } from "@mailwoman/react/search/types"
import { describe, expect, test } from "vitest"

import { collapseBySection, searchKnowledgeBase, surfaceWord } from "#search"
import type { SearchDatabase, SQLValue } from "#search/database"

import { FIXTURE_RECORDS, fixtureDatabase } from "../test/fixture-db.ts"

const db = fixtureDatabase(FIXTURE_RECORDS)

describe("searchKnowledgeBase", () => {
	test("returns one hit per section, so a page's matching sections each appear", async () => {
		const response = await searchKnowledgeBase(db, "viterbi")
		const anchors = response.hits.filter((hit) => hit.url === "/kb/decoding-and-viterbi").map((hit) => hit.anchor)

		expect(anchors).toEqual(["", "objective"])
		expect(response.hits[0]?.hierarchy[1]).toBe("Decoding and Viterbi")
		expect(response.corrected).toBeNull()
	})

	test("corrects a misspelled token and reports the corrected text as a word from the hits", async () => {
		const response = await searchKnowledgeBase(db, "vitrebi")

		expect(response.corrected).toBe("viterbi")
		expect(response.hits[0]?.url).toBe("/kb/decoding-and-viterbi")
	})

	test("falls back to question stopword stripping and domain aliases on sparse queries", async () => {
		const aliasDB = fixtureDatabase([
			{
				id: "parsing",
				url: "/explanation/parsing",
				anchor: "",
				hierarchy: ["Explanation", "Parsing", null],
				content: "Neural parsing splits an address string into structured fields.",
				level: 1,
				position: 0,
			},
			{
				id: "library",
				url: "/reference/library",
				anchor: "",
				hierarchy: ["Reference", "TypeScript library", null],
				content: "Import mailwoman in TypeScript and Node.js.",
				level: 1,
				position: 0,
			},
		])

		const question = await searchKnowledgeBase(aliasDB, "how does parsing work")
		expect(question.hits[0]?.url).toBe("/explanation/parsing")

		const sdk = await searchKnowledgeBase(aliasDB, "typescript sdk")
		expect(sdk.hits[0]?.url).toBe("/reference/library")
	})

	test("returns zero hits for text without a letter or digit, and runs no query", async () => {
		let queries = 0

		const counting: SearchDatabase = {
			query<Row>(sql: string, parameters?: readonly SQLValue[]) {
				queries++

				return db.query<Row>(sql, parameters)
			},
		}

		expect((await searchKnowledgeBase(counting, "-- ***")).hits).toEqual([])
		expect(queries).toBe(0)
	})

	test("honors the limit", async () => {
		expect((await searchKnowledgeBase(db, "the", 1)).hits).toHaveLength(1)
	})

	test("returns zero hits when nothing matches and no correction is close", async () => {
		await expect(searchKnowledgeBase(db, "zzzzzzz")).resolves.toEqual({ query: "zzzzzzz", corrected: null, hits: [] })
	})
})

function record(url: string, anchor: string): SearchRecord {
	return {
		id: `${url}#${anchor}`,
		url,
		anchor,
		hierarchy: ["Docs", url, null, null, null, null, null],
		content: "",
		level: 1,
		position: 0,
	}
}

describe("collapseBySection", () => {
	test("shows distinct pages before further sections and keeps at most three hits per page", () => {
		const ranked = [
			record("/a", ""),
			record("/a", "one"),
			record("/a", "one"),
			record("/a", "two"),
			record("/a", "three"),
			record("/b", ""),
			record("/c", ""),
		]

		expect(collapseBySection(ranked, 10).map((hit) => `${hit.url}#${hit.anchor}`)).toEqual([
			"/a#",
			"/b#",
			"/c#",
			"/a#one",
			"/a#two",
		])

		expect(collapseBySection(ranked, 3).map((hit) => hit.url)).toEqual(["/a", "/b", "/c"])
	})
})

describe("surfaceWord", () => {
	test("picks the most frequent word in the hits that begins with the stem", () => {
		const rows = [
			{ ...record("/x", ""), content: "Geocoding a geocode. Geocoding again." },
			{ ...record("/y", ""), content: "The geocoder." },
		]

		expect(surfaceWord("geocod", rows)).toBe("geocoding")
	})

	test("returns the stem itself when no hit word begins with it", () => {
		expect(surfaceWord("zzz", [record("/x", "")])).toBe("zzz")
	})
})
