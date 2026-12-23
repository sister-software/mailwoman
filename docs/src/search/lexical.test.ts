// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { queryTokens } from "@mailwoman/react/search/tokens"
import { describe, expect, test } from "vitest"

import { fixtureDatabase } from "./database.node.ts"
import { FIXTURE_RECORDS } from "./fixtures.ts"
import { lexicalRows, matchExpression } from "./lexical.ts"

const db = fixtureDatabase(FIXTURE_RECORDS)

/**
 * The fixture id of each row.
 *
 * The index identifies a record by its rowid.
 * The rowid follows the fixtures' insertion order.
 */
async function fixtureIDs(tokens: readonly string[]): Promise<string[]> {
	return (await lexicalRows(db, tokens)).map((row) => FIXTURE_RECORDS[Number(row.id) - 1]?.id ?? row.id)
}

describe("matchExpression", () => {
	test("quotes every token and marks the last one as a prefix", () => {
		expect(matchExpression(["decoder", "gram"])).toBe('"decoder" "gram"*')
	})

	test("doubles a quote character inside a token", () => {
		expect(matchExpression(['say"hi'])).toBe('"say""hi"*')
	})

	test("returns null for zero tokens", () => {
		expect(matchExpression([])).toBeNull()
	})
})

describe("lexicalRows", () => {
	test("ranks a heading match above a content match", async () => {
		await expect(fixtureIDs(["viterbi"])).resolves.toEqual(["viterbi-top", "viterbi-section"])
	})

	test("ranks a page whose heading matches above a table row whose name matches", async () => {
		await expect(fixtureIDs(["norway"])).resolves.toEqual(["norway-page", "row"])
	})

	test("matches the last token as a prefix", async () => {
		await expect(fixtureIDs(["decoder", "gram"])).resolves.toContain("viterbi-section")
	})

	test("matches a singular query against a plural word", async () => {
		await expect(fixtureIDs(["parser"])).resolves.toEqual(["parsers"])
	})

	test("returns an empty list for zero tokens", async () => {
		await expect(lexicalRows(db, [])).resolves.toEqual([])
	})

	test.each(['"', "a AND", "NEAR(a b)", "col:value", "a* OR", "(", "a - b", "^a", "-"])(
		"returns rows or an empty list for the FTS5 syntax %s",
		async (text) => {
			await expect(lexicalRows(db, queryTokens(text))).resolves.toBeInstanceOf(Array)
		}
	)

	test("matches 2-character and 4-character Japanese queries on a trigram index", async () => {
		const jaDB = fixtureDatabase(
			[
				{
					id: "ja-start",
					url: "/ja/start",
					anchor: "",
					hierarchy: ["最初の住所をパースする", null, null],
					content: "Node.jsでローカルに住所をパースし、ジオコーディングなしで構造化フィールドを抽出します。",
					level: 0,
					position: 0,
				},
			],
			"ja"
		)

		const shortHits = await lexicalRows(jaDB, queryTokens("住所"))
		const longHits = await lexicalRows(jaDB, queryTokens("ジオコーディング"))

		expect(shortHits.map((row) => row.url)).toEqual(["/ja/start"])
		expect(longHits.map((row) => row.url)).toEqual(["/ja/start"])
	})

	test("demotes comparison subsections below core documentation while keeping comparison page roots first for competitor queries", async () => {
		const compareDB = fixtureDatabase([
			{
				id: "compare-root",
				url: "/compare/airmail",
				anchor: "",
				hierarchy: ["Compare", "Airmail geocoder alternative", null],
				content: "Compare Airmail and Mailwoman on remote range reads and neural parsing.",
				level: 1,
				position: 0,
			},
			{
				id: "compare-why",
				url: "/compare/airmail",
				anchor: "why-switch",
				hierarchy: ["Compare", "Airmail geocoder alternative", "Reverse geocoding and batch support"],
				content: "Mailwoman adds reverse geocoding alongside forward search.",
				level: 3,
				position: 1,
			},
			{
				id: "core-doc",
				url: "/explanation/geocoding",
				anchor: "what-a-coordinate-cannot-establish",
				hierarchy: [
					"Explanation",
					"Why a geocode coordinate has a precision tier",
					"What a coordinate cannot establish",
				],
				content: "Reverse geocoding returns the administrative hierarchy containing a coordinate.",
				level: 2,
				position: 0,
			},
		])

		const topicHits = await lexicalRows(compareDB, queryTokens("reverse geocoding"))
		expect(topicHits[0]?.url).toBe("/explanation/geocoding")

		const competitorHits = await lexicalRows(compareDB, queryTokens("airmail"))
		expect(competitorHits[0]?.url).toBe("/compare/airmail")
		expect(competitorHits[0]?.anchor).toBe("")
	})
})
