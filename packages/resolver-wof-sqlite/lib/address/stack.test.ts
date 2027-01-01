// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql } from "kysely"
import { describe, expect, it } from "vitest"

import { addressPointStacksSQL } from "#address/stack"

interface NullableAddressTable {
	address_id: number
	source_id: number
	street_raw: string
	number: string
	lat: number | null
	lon: number | null
}

interface NullableAddressDatabase {
	address: NullableAddressTable
}

describe("addressPointStacksSQL", () => {
	it("excludes NULL latitude and longitude rows from stacked-point clusters", async () => {
		await using dir = await temporaryDirectory("stack-sql-")
		const dbPath = dir.path("detail.db").toString()

		using db = new DatabaseClient<NullableAddressDatabase>(dbPath)

		await db.schema
			.createTable("address")
			.addColumn("address_id", "integer", (c) => c.primaryKey())
			.addColumn("source_id", "integer", (c) => c.notNull())
			.addColumn("street_raw", "text", (c) => c.notNull())
			.addColumn("number", "text", (c) => c.notNull())
			.addColumn("lat", "real")
			.addColumn("lon", "real")
			.execute()

		const rows: NullableAddressTable[] = [
			// Eight distinct addresses with NULL coordinates must never form a stack.
			...Array.from({ length: 8 }, (_, index) => ({
				address_id: index + 1,
				source_id: 1,
				street_raw: "Missing Coord Rd",
				number: String(100 + index),
				lat: null,
				lon: null,
			})),
			// Six addresses with one NULL coordinate must also stay excluded.
			...Array.from({ length: 6 }, (_, index) => ({
				address_id: 20 + index,
				source_id: 1,
				street_raw: "Half Null Rd",
				number: String(200 + index),
				lat: index % 2 === 0 ? 43 : null,
				lon: index % 2 === 0 ? null : -89.4,
			})),
			// Six distinct addresses at one real coordinate exceed minimum 5.
			...Array.from({ length: 6 }, (_, index) => ({
				address_id: 40 + index,
				source_id: 1,
				street_raw: "Stacked Ave",
				number: String(300 + index),
				lat: 43.1,
				lon: -89.35,
			})),
			// Three addresses at one real coordinate stay below minimum 5.
			...Array.from({ length: 3 }, (_, index) => ({
				address_id: 60 + index,
				source_id: 1,
				street_raw: "Unstacked St",
				number: String(400 + index),
				lat: 43.2,
				lon: -89.36,
			})),
		]

		await db.insertInto("address").values(rows).execute()

		const result = await sql<{ source_id: number; la: number | null; lo: number | null; n: number }>`
			${sql.raw(addressPointStacksSQL(5))}
			ORDER BY n DESC, source_id ASC, la ASC, lo ASC
		`.execute(db)

		expect(result.rows).toEqual([
			{
				source_id: 1,
				la: 43.1,
				lo: -89.35,
				n: 6,
			},
		])
	})
})
