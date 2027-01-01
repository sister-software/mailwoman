// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { DatabaseSync } from "node:sqlite"

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import { DatabaseClient } from "#client"

interface FixtureDatabase {
	fixture: { id: number }
}

async function createFixtureTable(db: DatabaseClient<FixtureDatabase>): Promise<void> {
	await db.schema
		.createTable("fixture")
		.addColumn("id", "integer", (col) => col.primaryKey())
		.execute()
}

describe("DatabaseClient construction", () => {
	it("opens from a path with no options", async () => {
		using db = DatabaseClient.temp<FixtureDatabase>()

		await createFixtureTable(db)
		await db.insertInto("fixture").values({ id: 1 }).execute()

		await expect(db.selectFrom("fixture").selectAll().execute()).resolves.toEqual([{ id: 1 }])
	})

	it("forwards native options from the path form", async () => {
		// A readOnly :memory: database opens and refuses every write.
		// The refusal shows the option arrived.
		using db = new DatabaseClient<FixtureDatabase>(":memory:", { readOnly: true })

		await expect(createFixtureTable(db)).rejects.toThrow(/readonly/)
	})

	it("adopts an existing raw handle", async () => {
		const handle = new DatabaseSync(":memory:")
		using db = new DatabaseClient<FixtureDatabase>(handle)

		await createFixtureTable(db)
		handle.exec("INSERT INTO fixture (id) VALUES (2)")

		await expect(db.selectFrom("fixture").selectAll().execute()).resolves.toEqual([{ id: 2 }])
	})

	it("still accepts a full dialect config", async () => {
		using db = new DatabaseClient<FixtureDatabase>({ database: new DatabaseSync(":memory:") })

		await createFixtureTable(db)

		await expect(db.selectFrom("fixture").selectAll().execute()).resolves.toEqual([])
	})

	it("applies a default busy timeout to file-backed read-only handles while honoring explicit overrides", async () => {
		await using dir = await temporaryDirectory("sqlite-client-timeout-")
		const dbPath = resolvePath(dir.path, "fixture.db")

		{
			using writer = new DatabaseClient<FixtureDatabase>(dbPath)

			writer.exec("PRAGMA journal_mode = WAL")
			await createFixtureTable(writer)
			await writer.insertInto("fixture").values({ id: 7 }).execute()
		}

		{
			using reader = new DatabaseClient<FixtureDatabase>(dbPath, { readOnly: true })
			const row = reader.prepare("PRAGMA busy_timeout").get() as { timeout: number } | undefined

			expect(row?.timeout).toBeGreaterThan(0)
			await expect(reader.selectFrom("fixture").selectAll().execute()).resolves.toEqual([{ id: 7 }])
		}

		{
			using immediateReader = new DatabaseClient<FixtureDatabase>(dbPath, { readOnly: true, timeout: 0 })
			const row = immediateReader.prepare("PRAGMA busy_timeout").get() as { timeout: number } | undefined

			expect(row?.timeout).toBe(0)
		}
	})
})
