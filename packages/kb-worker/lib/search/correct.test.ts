// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { correctTokens, typoEditDistance } from "#search/correct"

import { FIXTURE_RECORDS, fixtureDatabase } from "../../test/fixture-db.ts"

const db = fixtureDatabase(FIXTURE_RECORDS)

describe("typoEditDistance", () => {
	test.each([
		["viterbi", "viterbi", 0],
		["vitrebi", "viterbi", 1],
		["vitebi", "viterbi", 1],
		["decodr", "decod", 1],
		["grammer", "grammar", 1],
		["abc", "xyz", 3],
	])("%s to %s is %i", (a, b, distance) => {
		expect(typoEditDistance(a, b)).toBe(distance)
	})
})

describe("correctTokens", () => {
	test("replaces a transposed token with the vocabulary term", async () => {
		await expect(correctTokens(db, ["vitrebi"])).resolves.toEqual(["viterbi"])
	})

	test("corrects only the tokens that need it and leaves valid stemmed words untouched", async () => {
		await expect(correctTokens(db, ["viterbi", "grammer"])).resolves.toEqual(["viterbi", "grammar"])
	})

	test("breaks equal edit-distance ties by highest document frequency", async () => {
		const tieDB = fixtureDatabase([
			{
				id: "rev-1",
				url: "/guides/reverse-geocode",
				anchor: "",
				hierarchy: ["Guides", "Reverse geocode", null],
				content: "Reverse geocoding turns coordinates into an address.",
				level: 1,
				position: 0,
			},
			{
				id: "rev-2",
				url: "/reference/api",
				anchor: "reverse",
				hierarchy: ["Reference", "API", "Reverse"],
				content: "Reverse lookup endpoint.",
				level: 2,
				position: 1,
			},
			{
				id: "rev-3",
				url: "/explanation/geocoding",
				anchor: "reverse",
				hierarchy: ["Explanation", "Geocoding", "Reverse"],
				content: "Reverse spatial lookup.",
				level: 2,
				position: 2,
			},
			{
				id: "revis-1",
				url: "/changelog",
				anchor: "",
				hierarchy: ["Changelog", "Revision", null],
				content: "Minor revision note.",
				level: 1,
				position: 0,
			},
		])

		const misspelled = ["rev", "rse"].join("")

		await expect(correctTokens(tieDB, [misspelled, "geocode"])).resolves.toEqual(["reverse", "geocode"])
	})

	test("corrects one-character omissions on inflected words against the unstemmed vocabulary", async () => {
		const surfaceDB = fixtureDatabase([
			{
				id: "norm",
				url: "/guides/normalize-input",
				anchor: "",
				hierarchy: ["Guides", "Normalize input", null],
				content: "Normalize addresses before geocoding them.",
				level: 1,
				position: 0,
			},
		])

		const normTypo = ["norm", "lize"].join("")
		const geoTypo = ["geocod", "ng"].join("")

		await expect(correctTokens(surfaceDB, [normTypo])).resolves.toEqual(["normalize"])
		await expect(correctTokens(surfaceDB, [geoTypo])).resolves.toEqual(["geocoding"])
	})

	test("accepts one edit only for a token under six characters", async () => {
		const proposed = await db.query<{ term: string }>(
			"SELECT t.term FROM terms_trigram JOIN terms t ON t.rowid = terms_trigram.rowid WHERE terms_trigram MATCH '\"tie\"'"
		)

		expect(proposed.map((row) => row.term)).toContain("tier")
		await expect(correctTokens(db, ["tiexx"])).resolves.toBeNull()
		await expect(correctTokens(db, ["tierr"])).resolves.toEqual(["tier"])
		await expect(correctTokens(db, ["tierxx"])).resolves.toEqual(["tier"])
	})

	test("returns null when no token has a close term", async () => {
		await expect(correctTokens(db, ["zzzzzzz"])).resolves.toBeNull()
	})

	test("leaves a token under three characters as typed", async () => {
		await expect(correctTokens(db, ["ab"])).resolves.toBeNull()
	})
})
