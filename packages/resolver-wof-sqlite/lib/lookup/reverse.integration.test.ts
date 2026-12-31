// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Tests the reverse geocoder's ray-cast PIP primitives and bbox-to-PIP descent
 * walk over an inline fixture gazetteer.
 *
 * It also runs an environment-restricted integration pass against the production databases.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { pointInPolygon, rectangleRing } from "@mailwoman/spatial/geometries/polygon"
import { rectanglePolygon } from "@mailwoman/spatial/geometries/shapes"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { $public } from "#env"
import { WOFReverseGeocoder } from "#lookup/reverse"
import type { WOFDatabase } from "#schema"

describe("point-in-polygon primitives", () => {
	test("pointInPolygon — a hole excludes, an island within the hole includes again", () => {
		const rings = [rectangleRing(0, 0, 10, 10), rectangleRing(4, 4, 6, 6)]
		expect(pointInPolygon(2, 2, rings)).toBe(true)
		expect(pointInPolygon(5, 5, rings)).toBe(false)
		// Even-odd: an island ring nested inside the hole flips back to inside.
		expect(pointInPolygon(5, 5, [...rings, rectangleRing(4.8, 4.8, 5.2, 5.2)])).toBe(true)
	})
})

/**
 * Fixture gazetteer, a miniature Vermont-like geography around (44.0, -72.0):
 *
 * Country US (1), region (2), county A (3, polygon), county B (6, bbox overlaps A
 * while its polygon rejects the point, since DP-simplified bboxes can lie), localadmin town
 * (4, point geometry, centroid near the query point), and locality village (5, point geometry,
 * degenerate bbox, reachable only through the ancestors-table descent rather than the R*Tree).
 */
function buildFixture(): { admin: DatabaseClient<WOFDatabase>; polygons: DatabaseClient<WOFDatabase> } {
	const admin = DatabaseClient.temp<WOFDatabase>()

	admin.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
		CREATE VIRTUAL TABLE place_bbox USING rtree(id, min_lat, max_lat, min_lon, max_lon);

		INSERT INTO spr VALUES (1, -1, 'United States', 'country', 'US', 39.0, -98.0, 18.0, 72.0, -180.0, -66.0, 1, 0);
		INSERT INTO spr VALUES (2, 1, 'Vermont', 'region', 'US', 44.0, -72.6, 42.7, 45.0, -73.5, -71.4, 1, 0);
		INSERT INTO spr VALUES (3, 2, 'Washington County', 'county', 'US', 44.05, -72.1, 43.8, 44.3, -72.5, -71.8, 1, 0);
		INSERT INTO spr VALUES (4, 3, 'Middlewich', 'localadmin', 'US', 44.01, -72.02, 44.01, 44.01, -72.02, -72.02, 1, 0);
		INSERT INTO spr VALUES (5, 4, 'Middlewich Village', 'locality', 'US', 43.99, -71.98, 43.99, 43.99, -71.98, -71.98, 1, 0);
		-- County B: bbox overlaps the query point but its polygon excludes it (bbox false positive).
		INSERT INTO spr VALUES (6, 2, 'Orange County', 'county', 'US', 43.9, -72.3, 43.85, 44.25, -72.45, -71.85, 1, 0);
		-- A far locality under county A — must NOT be picked (beyond maxApproximateKm).
		INSERT INTO spr VALUES (7, 3, 'Fartown', 'locality', 'US', 44.29, -72.49, 44.29, 44.29, -72.49, -72.49, 1, 0);

		INSERT INTO ancestors VALUES
			(2, 1, 'country'),
			(3, 2, 'region'), (3, 1, 'country'),
			(4, 3, 'county'), (4, 2, 'region'), (4, 1, 'country'),
			(5, 4, 'localadmin'), (5, 3, 'county'), (5, 2, 'region'), (5, 1, 'country'),
			(6, 2, 'region'), (6, 1, 'country'),
			(7, 3, 'county'), (7, 2, 'region'), (7, 1, 'country');

		-- R*Tree mirrors spr min/max for the POLYGONAL places only (the real build skips degenerate
		-- bboxes implicitly: a point bbox can only ever match its exact coordinate).
		INSERT INTO place_bbox VALUES (1, 18.0, 72.0, -180.0, -66.0);
		INSERT INTO place_bbox VALUES (2, 42.7, 45.0, -73.5, -71.4);
		INSERT INTO place_bbox VALUES (3, 43.8, 44.3, -72.5, -71.8);
		INSERT INTO place_bbox VALUES (6, 43.85, 44.25, -72.45, -71.85);
	`)

	const polygons = DatabaseClient.temp<WOFDatabase>()
	polygons.exec(`CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL);`)
	const insert = polygons.prepare(`INSERT INTO polygons (id, geom) VALUES (?, ?)`)
	insert.run(2, stringifyJSON(rectanglePolygon(-73.5, 42.7, -71.4, 45)))
	insert.run(3, stringifyJSON(rectanglePolygon(-72.5, 43.8, -71.8, 44.3)))
	insert.run(6, stringifyJSON(rectanglePolygon(-72.45, 43.85, -71.85, 43.95)))

	return { admin, polygons }
}

describe("WOFReverseGeocoder over the fixture gazetteer", () => {
	test("PIP confirms the deepest polygon, then descends to the nearest point-geometry child", async () => {
		const { admin, polygons } = buildFixture()
		using rg = new WOFReverseGeocoder({ adminDatabase: admin, polygonDatabase: polygons })
		const result = await rg.reverseGeocode(44, -72)

		expect(result.containment).toBe("approximate")

		expect(result.hierarchy.map((p) => p.name)).toEqual([
			"Middlewich Village",
			"Middlewich",
			"Washington County",
			"Vermont",
			"United States",
		])

		expect(result.hierarchy.some((p) => p.id === 6)).toBe(false)
		expect(result.hierarchy[0]?.distanceKm).toBeGreaterThan(0)
	})

	test("polygon containment is reported when the deepest place IS polygon-confirmed", async () => {
		const { admin, polygons } = buildFixture()
		using rg = new WOFReverseGeocoder({ adminDatabase: admin, polygonDatabase: polygons })
		const result = await rg.reverseGeocode(44, -72, { placetypes: ["country", "region", "county"] })
		expect(result.containment).toBe("polygon")
		expect(result.hierarchy[0]).toMatchObject({ id: 3, placetype: "county" })
	})

	test("no polygon DB → centroid-only mode, every result approximate", async () => {
		const { admin } = buildFixture()
		using rg = new WOFReverseGeocoder({ adminDatabase: admin })
		const result = await rg.reverseGeocode(44, -72)
		expect(result.containment).toBe("approximate")
		// Bbox false positives cannot be vetoed without polygons, so the smallest containing bbox,
		// a county, still anchors the walk and the descent reaches the village.
		expect(result.hierarchy[0]?.name).toBe("Middlewich Village")
	})

	test("a point outside every bbox returns an empty hierarchy", async () => {
		const { admin, polygons } = buildFixture()
		using rg = new WOFReverseGeocoder({ adminDatabase: admin, polygonDatabase: polygons })
		const result = await rg.reverseGeocode(-44, 72)
		expect(result.hierarchy).toEqual([])
		expect(result.containment).toBe("approximate")
	})

	test("approximate steps respect maxApproximateKm", async () => {
		const { admin, polygons } = buildFixture()
		using rg = new WOFReverseGeocoder({ adminDatabase: admin, polygonDatabase: polygons })
		const result = await rg.reverseGeocode(44, -72, { maxApproximateKm: 0.5 })
		expect(result.hierarchy[0]).toMatchObject({ id: 3, placetype: "county" })
		expect(result.containment).toBe("polygon")
	})

	test("rejects out-of-range coordinates", async () => {
		const { admin } = buildFixture()
		using rg = new WOFReverseGeocoder({ adminDatabase: admin })
		await expect(rg.reverseGeocode(91, 0)).rejects.toThrow(RangeError)
		await expect(rg.reverseGeocode(0, 181)).rejects.toThrow(RangeError)
	})

	test("replaces a spatially contradicted county ancestor with the containing same-country county", async () => {
		const admin = DatabaseClient.temp<WOFDatabase>()

		admin.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER
			);
			CREATE TABLE ancestors (id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
			CREATE VIRTUAL TABLE place_bbox USING rtree(id, min_lat, max_lat, min_lon, max_lon);

			INSERT INTO spr VALUES (1, -1, 'United Kingdom', 'country', 'GB', 54.0, -2.0, 49.0, 61.0, -8.0, 2.0, 1, 0);
			INSERT INTO spr VALUES (2, 1, 'London', 'locality', 'GB', 51.51, -0.1, 51.28, 51.69, -0.51, 0.33, 1, 0);
			INSERT INTO spr VALUES (10, 2, 'City of London', 'borough', 'GB', 51.515, -0.092, 51.509, 51.522, -0.11, -0.07, 1, 0);
			INSERT INTO spr VALUES (20, 1, 'Lambeth', 'county', 'GB', 51.46, -0.11, 51.41, 51.509, -0.15, -0.078, 1, 0);
			INSERT INTO spr VALUES (21, 1, 'City of London', 'county', 'GB', 51.515, -0.092, 51.509, 51.522, -0.11, -0.07, 1, 0);

			INSERT INTO ancestors VALUES
				(10, 2, 'locality'), (10, 20, 'county'), (10, 1, 'country'),
				(2, 1, 'country'),
				(20, 1, 'country'),
				(21, 1, 'country');

			INSERT INTO place_bbox VALUES (1, 49.0, 61.0, -8.0, 2.0);
			INSERT INTO place_bbox VALUES (2, 51.28, 51.69, -0.51, 0.33);
			INSERT INTO place_bbox VALUES (10, 51.509, 51.522, -0.11, -0.07);
			INSERT INTO place_bbox VALUES (20, 51.41, 51.509, -0.15, -0.078);
			INSERT INTO place_bbox VALUES (21, 51.509, 51.522, -0.11, -0.07);
		`)

		using rg = new WOFReverseGeocoder({ adminDatabase: admin })
		const result = await rg.reverseGeocode(51.512, -0.092)
		const county = result.hierarchy.find((p) => p.placetype === "county")

		expect(county).toMatchObject({ id: 21, name: "City of London", placetype: "county" })
	})
})

const ADMIN_DB = $public.MAILWOMAN_WOF_ADMIN_DB
const POLYGONS_DB = $public.MAILWOMAN_WOF_POLYGONS_DB

describe.skipIf(!ADMIN_DB || !POLYGONS_DB)(
	"against the production gazetteer (MAILWOMAN_WOF_ADMIN_DB + MAILWOMAN_WOF_POLYGONS_DB)",
	() => {
		// Construct in beforeAll rather than the describe body.
		// The body runs at collection time even when the suite is skipped.
		// It would try to open databases that are absent in this test environment.
		let rg: WOFReverseGeocoder

		beforeAll(() => {
			rg = new WOFReverseGeocoder({ adminDBPath: ADMIN_DB!, polygonDBPath: POLYGONS_DB! })
		})

		afterAll(() => rg[Symbol.dispose]())

		test("South Side Chicago → full chain down to the neighborhood grain", async () => {
			const result = await rg.reverseGeocode(41.8004427, -87.6031768)
			const names = result.hierarchy.map((p) => p.name)
			expect(names).toContain("Chicago")
			expect(names).toContain("Illinois")
			expect(names).toContain("United States")
			// The deepest node is a point-geometry neighborhood (Hyde Park), so the result is
			// approximate by convention, even though the Chicago locality above it is polygon-confirmed.
			expect(result.hierarchy[0]?.placetype).toBe("neighbourhood")
			expect(result.containment).toBe("approximate")
		})

		test("same point, locality-and-coarser only → polygon-confirmed Chicago", async () => {
			const result = await rg.reverseGeocode(41.8004427, -87.6031768, {
				placetypes: ["country", "region", "county", "localadmin", "locality"],
			})

			expect(result.hierarchy[0]).toMatchObject({ name: "Chicago", placetype: "locality" })
			expect(result.containment).toBe("polygon")
		})

		test("Montpelier VT (point-geometry locality) → approximate, region still polygon-anchored", async () => {
			const result = await rg.reverseGeocode(44.2601, -72.5754)
			const names = result.hierarchy.map((p) => p.name)
			expect(names).toContain("Vermont")
			const deepest = result.hierarchy[0]
			expect(["locality", "localadmin", "neighbourhood"]).toContain(deepest?.placetype)
		})

		test("middle of the North Atlantic → empty hierarchy", async () => {
			const result = await rg.reverseGeocode(40, -40)
			expect(result.hierarchy).toEqual([])
		})
	}
)
