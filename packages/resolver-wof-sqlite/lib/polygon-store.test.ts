// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { WOFPolygonStore } from "#polygon-store"
import { createPolygonsTable, type PolygonDatabase } from "#schema/polygon"

async function buildPolygonFixture(): Promise<DatabaseClient<PolygonDatabase>> {
	const db = DatabaseClient.temp<PolygonDatabase>()

	await createPolygonsTable(db)

	const insert = db.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)")

	insert.run(
		101,
		stringifyJSON({
			type: "Polygon",
			coordinates: [
				[
					[-1, 51],
					[1, 51],
					[1, 52],
					[-1, 52],
					[-1, 51],
				],
			],
		})
	)

	insert.run(102, "{not valid json")

	return db
}

describe("WOFPolygonStore", () => {
	test("parses polygons, caches areas, evaluates point containment, and treats malformed rows as absent", async () => {
		using db = await buildPolygonFixture()
		using store = new WOFPolygonStore({ database: db, cacheCap: 2 })

		expect(store.hasPolygon(101)).toBe(true)
		expect(store.hasPolygon(999)).toBe(false)
		expect(store.containsPoint(101, 0, 51.5)).toBe(true)
		expect(store.containsPoint(101, 2, 51.5)).toBe(false)
		expect(store.getAreaM2(101)).toBeGreaterThan(10_000_000_000)

		// Malformed JSON and missing IDs read as null rather than throwing.
		expect(store.getGeometry(102)).toBeNull()
		expect(store.containsPoint(102, 0, 51.5)).toBeNull()
		expect(store.containsPoint(999, 0, 51.5)).toBeNull()
		expect(await store.readManifest()).toBeNull()

		// Cache clears when exceeding cacheCap.
		expect(store.cacheSize).toBeLessThanOrEqual(2)
	})

	test("throws loudly when the polygons table is absent", () => {
		using empty = DatabaseClient.temp<PolygonDatabase>()

		expect(() => new WOFPolygonStore({ database: empty })).toThrow(/no `polygons` table/)
	})
})
