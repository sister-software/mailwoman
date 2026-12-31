// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { ExtentRelation, placesIntersecting } from "#extent"
import { PLACE_BBOX_TABLE } from "#fts"
import { WOFPolygonStore } from "#polygon-store"
import type { WOFDatabase } from "#schema"
import { createPolygonsTable, type PolygonDatabase } from "#schema/polygon"

interface PlaceFixture {
	id: number
	parentID: number
	name: string
	placetype: string
	country: string
	minLon: number
	minLat: number
	maxLon: number
	maxLat: number
	polygon?: unknown
}

async function buildExtentFixture(places: readonly PlaceFixture[]): Promise<{
	admin: DatabaseClient<WOFDatabase>
	polygons: DatabaseClient<PolygonDatabase>
}> {
	const admin = DatabaseClient.temp<WOFDatabase>()
	const polygons = DatabaseClient.temp<PolygonDatabase>()

	admin.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY,
			parent_id INTEGER,
			name TEXT,
			placetype TEXT,
			country TEXT,
			latitude REAL DEFAULT 0,
			longitude REAL DEFAULT 0,
			min_latitude REAL,
			max_latitude REAL,
			min_longitude REAL,
			max_longitude REAL,
			is_current INTEGER NOT NULL DEFAULT 1,
			is_deprecated INTEGER NOT NULL DEFAULT 0
		);
		CREATE VIRTUAL TABLE ${PLACE_BBOX_TABLE} USING rtree(id, min_lat, max_lat, min_lon, max_lon);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
	`)

	await createPolygonsTable(polygons)

	const insertSpr = admin.prepare(`
		INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, is_current, is_deprecated)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)
	`)

	const insertBox = admin.prepare(
		`INSERT INTO ${PLACE_BBOX_TABLE} (id, min_lat, max_lat, min_lon, max_lon) VALUES (?, ?, ?, ?, ?)`
	)

	const insertAnc = admin.prepare(`INSERT INTO ancestors (id, ancestor_id, ancestor_placetype) VALUES (?, ?, ?)`)
	const insertPoly = polygons.prepare(`INSERT INTO polygons (id, geom) VALUES (?, ?)`)

	for (const place of places) {
		const lat = (place.minLat + place.maxLat) / 2
		const lon = (place.minLon + place.maxLon) / 2

		insertSpr.run(
			place.id,
			place.parentID,
			place.name,
			place.placetype,
			place.country,
			lat,
			lon,
			place.minLat,
			place.maxLat,
			place.minLon,
			place.maxLon
		)

		insertBox.run(place.id, place.minLat, place.maxLat, place.minLon, place.maxLon)
		insertAnc.run(place.id, place.id, place.placetype)

		if (place.parentID > 0) {
			const parent = places.find((p) => p.id === place.parentID)

			if (parent) {
				insertAnc.run(place.id, parent.id, parent.placetype)
			}
		}

		if (place.polygon) {
			insertPoly.run(place.id, stringifyJSON(place.polygon))
		}
	}

	return { admin, polygons }
}

function rectPoly(minLon: number, minLat: number, maxLon: number, maxLat: number) {
	return {
		type: "Polygon",
		coordinates: [
			[
				[minLon, minLat],
				[maxLon, minLat],
				[maxLon, maxLat],
				[minLon, maxLat],
				[minLon, minLat],
			],
		],
	}
}

describe("placesIntersecting", () => {
	test("classifies contains, within, overlaps, polygon false positives, and bbox fallbacks", async () => {
		const { admin, polygons } = await buildExtentFixture([
			{
				id: 1,
				parentID: -1,
				name: "Country Alpha",
				placetype: "country",
				country: "AA",
				minLon: -5,
				minLat: 49,
				maxLon: 5,
				maxLat: 55,
				polygon: rectPoly(-5, 49, 5, 55),
			},
			{
				id: 2,
				parentID: 1,
				name: "Inner City",
				placetype: "locality",
				country: "AA",
				minLon: -0.2,
				minLat: 51.3,
				maxLon: 0.2,
				maxLat: 51.7,
				polygon: rectPoly(-0.2, 51.3, 0.2, 51.7),
			},
			{
				id: 3,
				parentID: 1,
				name: "Border Town",
				placetype: "locality",
				country: "AA",
				minLon: 0.5,
				minLat: 51,
				maxLon: 1.5,
				maxLat: 52,
				polygon: rectPoly(0.5, 51, 1.5, 52),
			},
			{
				// L-shaped false positive: bbox overlaps [0, 51, 1, 52], but polygon is
				// only in bottom-left triangle outside query box
				id: 4,
				parentID: 1,
				name: "BBox False Positive",
				placetype: "locality",
				country: "AA",
				minLon: -2,
				minLat: 50,
				maxLon: 0.2,
				maxLat: 51.2,
				polygon: {
					type: "Polygon",
					coordinates: [
						[
							[-2, 50],
							[-1.5, 50],
							[-1.5, 50.5],
							[-2, 50.5],
							[-2, 50],
						],
					],
				},
			},
			{
				// No polygon row: must fall back to bbox containment
				id: 5,
				parentID: 1,
				name: "Polygonless Village",
				placetype: "locality",
				country: "AA",
				minLon: -0.1,
				minLat: 51.4,
				maxLon: 0.1,
				maxLat: 51.6,
			},
		])

		using adminHandle = admin
		using polyHandle = polygons
		using store = new WOFPolygonStore({ database: polyHandle })

		const results = placesIntersecting(
			adminHandle,
			{ minLon: -1, minLat: 51, maxLon: 1, maxLat: 52 },
			{ depth: "locality", polygonStore: store }
		)

		const byID = new Map(results.map((r) => [r.id, r]))

		expect(byID.get(1)?.relation).toBe(ExtentRelation.Contains)
		expect(byID.get(1)?.containment).toBe("polygon")
		expect(byID.get(1)?.boxCoverageShare).toBeGreaterThan(0.999)

		expect(byID.get(2)?.relation).toBe(ExtentRelation.Within)
		expect(byID.get(2)?.containment).toBe("polygon")
		expect(byID.get(2)?.placeShareInBox).toBeGreaterThan(0.999)
		expect(byID.get(2)?.ancestors.map((a) => a.id)).toEqual([1])

		expect(byID.get(3)?.relation).toBe(ExtentRelation.Overlaps)
		expect(byID.get(3)?.containment).toBe("polygon")
		expect(byID.get(3)?.placeShareInBox).toBeGreaterThan(0.45)
		expect(byID.get(3)?.placeShareInBox).toBeLessThan(0.55)

		// Polygon false positive is excluded.
		expect(byID.has(4)).toBe(false)

		// A place without a polygon keeps bbox provenance.
		expect(byID.get(5)?.containment).toBe("bbox")
		expect(byID.get(5)?.relation).toBe(ExtentRelation.Within)
	})

	test("handles point queries and antimeridian-crossing boxes", async () => {
		const { admin, polygons } = await buildExtentFixture([
			{
				id: 10,
				parentID: -1,
				name: "Fiji",
				placetype: "country",
				country: "FJ",
				minLon: -180,
				minLat: -19,
				maxLon: 180,
				maxLat: -16,
				polygon: {
					type: "MultiPolygon",
					coordinates: [
						[
							[
								[178, -18],
								[180, -18],
								[180, -17],
								[178, -17],
								[178, -18],
							],
						],
						[
							[
								[-180, -18],
								[-179, -18],
								[-179, -17],
								[-180, -17],
								[-180, -18],
							],
						],
					],
				},
			},
		])

		using adminHandle = admin
		using polyHandle = polygons
		using store = new WOFPolygonStore({ database: polyHandle })

		const wrap = placesIntersecting(
			adminHandle,
			{ minLon: 177, minLat: -19, maxLon: -178, maxLat: -16 },
			{ depth: "country", polygonStore: store }
		)

		expect(wrap).toHaveLength(1)
		expect(wrap[0]?.name).toBe("Fiji")
		expect(wrap[0]?.containment).toBe("polygon")
		expect(wrap[0]?.placeShareInBox).toBeGreaterThan(0.99)

		const pointHit = placesIntersecting(
			adminHandle,
			{ minLon: 179, minLat: -17.5, maxLon: 179, maxLat: -17.5 },
			{ depth: "country", polygonStore: store }
		)

		expect(pointHit).toHaveLength(1)
		expect(pointHit[0]?.relation).toBe(ExtentRelation.Contains)
		expect(pointHit[0]?.boxCoverageShare).toBe(1)
	})

	test("throws loudly when place_bbox is absent or bounds are invalid", () => {
		using empty = DatabaseClient.temp<WOFDatabase>()

		expect(() => placesIntersecting(empty, { minLon: -1, minLat: 51, maxLon: 1, maxLat: 52 })).toThrow(/place_bbox/)

		expect(() => placesIntersecting(empty, { minLon: -1, minLat: 52, maxLon: 1, maxLat: 51 })).toThrow(RangeError)
	})
})
