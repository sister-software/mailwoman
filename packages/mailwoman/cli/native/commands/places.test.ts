// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { PLACE_BBOX_TABLE } from "@mailwoman/resolver-wof-sqlite"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { createPolygonsTable, type PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test, vi } from "vitest"

import { parseBBoxFlag, run } from "#cli/native/commands/places"

describe("mailwoman places CLI", () => {
	test("parseBBoxFlag validates coordinates and accepts antimeridian boxes", () => {
		expect(parseBBoxFlag("-0.6,51.0,0.4,52.0")).toEqual({
			minLon: -0.6,
			minLat: 51,
			maxLon: 0.4,
			maxLat: 52,
		})

		expect(parseBBoxFlag("177,-19,-178,-16")).toEqual({
			minLon: 177,
			minLat: -19,
			maxLon: -178,
			maxLat: -16,
		})

		expect(() => parseBBoxFlag("bad")).toThrow(/Invalid --bbox/)
		expect(() => parseBBoxFlag("-1,52,1,51")).toThrow(/minLat/)
	})

	test("runs end to end against fixture admin and polygon databases in JSON and text formats", async () => {
		await using dir = await temporaryDirectory("places-cli-")
		const adminPath = dir.path("admin.db")
		const polyPath = dir.path("polygons.db")

		{
			using admin = new DatabaseClient<WOFDatabase>(adminPath)

			admin.exec(`
				CREATE TABLE spr (
					id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
					latitude REAL, longitude REAL,
					min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
					is_current INTEGER, is_deprecated INTEGER
				);
				CREATE VIRTUAL TABLE ${PLACE_BBOX_TABLE} USING rtree(id, min_lat, max_lat, min_lon, max_lon);
				CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
				INSERT INTO spr VALUES (101750367, 85633159, 'London', 'locality', 'GB', 51.5, -0.1, 51.28, 51.69, -0.51, 0.33, 1, 0);
				INSERT INTO ${PLACE_BBOX_TABLE} VALUES (101750367, 51.28, 51.69, -0.51, 0.33);
			`)
		}

		{
			using poly = new DatabaseClient<PolygonDatabase>(polyPath)

			await createPolygonsTable(poly)

			poly.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)").run(
				101_750_367,
				stringifyJSON({
					type: "Polygon",
					coordinates: [
						[
							[-0.51, 51.28],
							[0.33, 51.28],
							[0.33, 51.69],
							[-0.51, 51.69],
							[-0.51, 51.28],
						],
					],
				})
			)
		}

		const chunks: string[] = []

		const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
			chunks.push(String(chunk))

			return true
		})

		try {
			const code = await run([
				"--bbox=-0.6,51.0,0.4,52.0",
				"--depth",
				"locality",
				"--admin-db",
				adminPath.toString(),
				"--polygons-db",
				polyPath.toString(),
			])

			expect(code).toBe(0)

			const parsed = parseJSONStrict<{
				count: number
				places: Array<{ id: number; name: string; containment: string }>
			}>(chunks.join(""))

			expect(parsed.count).toBe(1)
			expect(parsed.places[0]?.id).toBe(101_750_367)
			expect(parsed.places[0]?.name).toBe("London")
			expect(parsed.places[0]?.containment).toBe("polygon")

			chunks.length = 0

			const textCode = await run([
				"--bbox=-0.6,51.0,0.4,52.0",
				"--format",
				"text",
				"--admin-db",
				adminPath.toString(),
				"--polygons-db",
				polyPath.toString(),
			])

			expect(textCode).toBe(0)
			expect(chunks.join("")).toContain("London [wof:101750367]")
		} finally {
			spy.mockRestore()
		}
	})
})
