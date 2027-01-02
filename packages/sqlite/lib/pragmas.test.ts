// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { DatabaseClient } from "#client"
import { applyBulkWritePragmas, applyWALPragmas, quoteSQLIdentifier } from "#pragmas"

type EmptyDatabase = Record<string, never>

describe("SQLite pragma and quoting helpers", () => {
	it("applies bulk-write PRAGMAs cleanly", () => {
		using db = new DatabaseClient<EmptyDatabase>(":memory:")

		applyBulkWritePragmas(db, { pageSize: 8192, memoryTempStore: true, cacheSize: -16_000 })

		const sync = db.prepare("PRAGMA synchronous").get() as { synchronous: number }
		const tempStore = db.prepare("PRAGMA temp_store").get() as { temp_store: number }
		const cacheSize = db.prepare("PRAGMA cache_size").get() as { cache_size: number }

		expect(sync.synchronous).toBe(0)
		expect(tempStore.temp_store).toBe(2)
		expect(cacheSize.cache_size).toBe(-16_000)
	})

	it("applies WAL PRAGMAs with optional tuning", () => {
		using db = new DatabaseClient<EmptyDatabase>(":memory:")

		applyWALPragmas(db, { synchronous: "NORMAL", busyTimeoutMs: 5000, memoryTempStore: true })

		const sync = db.prepare("PRAGMA synchronous").get() as { synchronous: number }
		const busy = db.prepare("PRAGMA busy_timeout").get() as { timeout: number }

		expect(sync.synchronous).toBe(1)
		expect(busy.timeout).toBe(5000)
	})

	it("escapes embedded double quotes in SQL identifiers", () => {
		expect(quoteSQLIdentifier("plain_col")).toBe('"plain_col"')
		expect(quoteSQLIdentifier('weird"name')).toBe('"weird""name"')
	})
})
