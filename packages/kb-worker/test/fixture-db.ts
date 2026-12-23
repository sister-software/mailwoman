// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { SearchRecord } from "@mailwoman/react/search/types"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import type { SearchDatabase, SQLValue } from "#search/database"
import { FILL_SQL, schemaSQLForLocale, type SearchIndexDatabase } from "#search/schema"

const N = null

export const FIXTURE_RECORDS: SearchRecord[] = [
	{
		id: "viterbi-top",
		url: "/kb/decoding-and-viterbi",
		anchor: "",
		hierarchy: ["Address intelligence", "Decoding and Viterbi", N, N, N, N, N],
		content: "The decoder reads a grammar.",
		level: 1,
		position: 0,
	},
	{
		id: "viterbi-section",
		url: "/kb/decoding-and-viterbi",
		anchor: "objective",
		hierarchy: ["Address intelligence", "Decoding and Viterbi", "The objective", N, N, N, N],
		content: "The viterbi objective is a sum of span scores over the decoder grammar.",
		level: 2,
		position: 1,
	},
	{
		id: "tiers",
		url: "/reference/locales-and-tiers",
		anchor: "",
		hierarchy: ["Reference", "Locales and tiers", N, N, N, N, N],
		content: "Tier-1 locales ship with a regression bar.",
		level: 1,
		position: 0,
	},
	{
		id: "parsers",
		url: "/how-to/validate",
		anchor: "",
		hierarchy: ["How-to guides", "Validate addresses", N, N, N, N, N],
		content: "Two parsers disagree on a flat number.",
		level: 1,
		position: 0,
	},
	{
		id: "norway-page",
		url: "/locales/norway",
		anchor: "",
		hierarchy: ["Reference", "Norway", N, N, N, N, N],
		content: "Norway's register is elected, and its rows are measured whole against the Kartverket download.",
		level: 1,
		position: 0,
	},
	{
		id: "row",
		url: "/reference/coverage",
		anchor: "rows",
		hierarchy: ["Reference", "Coverage", "Rows", N, N, "Norway", N],
		content: "Elected",
		level: 5,
		position: 3,
	},
]

function slugWords(url: string): string {
	const last = url.split("/").findLast((segment) => segment !== "") ?? ""

	return last.replaceAll(/[-_]+/g, " ")
}

function headingsText(record: Pick<SearchRecord, "hierarchy" | "url" | "position">): string {
	const names = record.hierarchy.filter((entry): entry is string => entry !== null)

	return (record.position === 0 ? [...names, slugWords(record.url)] : names).join("\n")
}

// country-branch: English is the default Docusaurus docs locale for fixture search indexes.
export function fixtureDatabase(records: readonly SearchRecord[], locale = "en"): SearchDatabase {
	const db = new DatabaseClient<SearchIndexDatabase>(":memory:")

	db.exec(schemaSQLForLocale(locale))

	const insert = db.prepare("INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?)")

	db.exec("BEGIN")

	for (const record of records) {
		insert.run(
			record.url,
			record.anchor,
			stringifyJSON(record.hierarchy),
			headingsText(record),
			record.content,
			record.level,
			record.position
		)
	}

	db.prepare("INSERT INTO build VALUES (?, ?, ?)").run("fixture", "2026-12-23T00:00:00Z", records.length)
	db.exec("COMMIT")
	db.exec(FILL_SQL)

	return {
		async query<Row>(sql: string, parameters: readonly SQLValue[] = []): Promise<Row[]> {
			return db.prepare(sql).all(...parameters) as Row[]
		},
	}
}
