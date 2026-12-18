// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Node-side `SearchDatabase` over the repository's SQLite client, for the tests.
 *   Imported by no browser module.
 */

import type { SearchRecord } from "@mailwoman/react/search/types"
import { DatabaseClient } from "@mailwoman/sqlite/client"

import { FILL_SQL, schemaSQLForLocale, type SearchIndexDatabase } from "../../plugins/search-index/schema.mts"
import { insertRecords } from "../../plugins/search-index/write-index.mts"
import type { SearchDatabase, SQLValue } from "./database.ts"

export function nodeSearchDatabase(db: Pick<DatabaseClient, "prepare">): SearchDatabase {
	return {
		async query<Row>(sql: string, parameters: readonly SQLValue[] = []): Promise<Row[]> {
			return db.prepare(sql).all(...parameters) as Row[]
		},
	}
}

/**
 * An in-memory index built from the records.
 * Its connection stays open for the process.
 */
// country-branch: English is the default Docusaurus docs locale for fixture search indexes.
export function fixtureDatabase(records: readonly SearchRecord[], locale = "en"): SearchDatabase {
	const db = new DatabaseClient<SearchIndexDatabase>(":memory:")

	db.exec(schemaSQLForLocale(locale))
	insertRecords(db, records, { commit: "fixture", builtAt: "2026-10-03T00:00:00Z" })
	db.exec(FILL_SQL)

	return nodeSearchDatabase(db)
}
