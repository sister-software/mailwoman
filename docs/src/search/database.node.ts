// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Node-side `SearchDatabase` over the repository's SQLite client, for the acceptance test.
 *   Imported by no browser module.
 */

import type { SearchDatabase, SQLValue } from "@mailwoman/kb-worker/search/database"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

export function nodeSearchDatabase(db: Pick<DatabaseClient, "prepare">): SearchDatabase {
	return {
		async query<Row>(sql: string, parameters: readonly SQLValue[] = []): Promise<Row[]> {
			return db.prepare(sql).all(...parameters) as Row[]
		},
	}
}
