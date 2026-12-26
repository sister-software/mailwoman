// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { writeAdminH3Database } from "@mailwoman/resolver-wof-sqlite/reverse/admin-h3/build"
import { indexPolygonForAdminH3 } from "@mailwoman/resolver-wof-sqlite/reverse/admin-h3/schema"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import type { RangeDatabase } from "#httpvfs/database"
import { RangeReverseGeocoder } from "#httpvfs/reverse"

function wrapSQLiteAsRangeDatabase(db: DatabaseClient<Record<string, unknown>>): RangeDatabase {
	return {
		bytesRead: async () => 0,
		async query<T = Record<string, unknown>>(sql: string, parameters: readonly unknown[] = []): Promise<T[]> {
			const stmt = db.prepare(sql)

			return stmt.all(...(parameters as Array<string | number | bigint | Uint8Array | null>)) as T[]
		},
	}
}

function boxPolygon(minLon: number, minLat: number, maxLon: number, maxLat: number): AreaGeometry {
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

describe("RangeReverseGeocoder and admin-h3.db", () => {
	test("confirms polygon containment smallest-area-first and assembles full hierarchy", async () => {
		using adminH3DB = new DatabaseClient<Record<string, unknown>>(":memory:")

		const countryGeom = boxPolygon(-76, 39, -72, 42)
		const regionGeom = boxPolygon(-75, 40, -73, 41.5)
		const localityGeom = boxPolygon(-74.05, 40.68, -73.95, 40.78)
		// Tiny microhood (~200 m square) that must always emit >= 1 H3 cell at res 6.
		const microhoodGeom = boxPolygon(-74.008, 40.711, -74.005, 40.714)

		const stats = writeAdminH3Database(adminH3DB, [
			{
				sprID: 1,
				name: "United States",
				placetype: "country",
				country: "US",
				parentID: null,
				lat: 40.5,
				lon: -74,
				geometry: countryGeom,
			},
			{
				sprID: 2,
				name: "New York",
				placetype: "region",
				country: "US",
				parentID: 1,
				lat: 40.7,
				lon: -74,
				geometry: regionGeom,
			},
			{
				sprID: 3,
				name: "New York City",
				placetype: "locality",
				country: "US",
				parentID: 2,
				lat: 40.7128,
				lon: -74.006,
				geometry: localityGeom,
			},
			{
				sprID: 4,
				name: "Civic Center",
				placetype: "microhood",
				country: "US",
				parentID: 3,
				lat: 40.7125,
				lon: -74.0065,
				geometry: microhoodGeom,
			},
		])

		expect(stats.places).toBe(4)
		expect(stats.polygonPlaces).toBe(4)
		expect(stats.h3Cells).toBeGreaterThanOrEqual(4)

		const tinyIndex = indexPolygonForAdminH3(microhoodGeom, 40.7125, -74.0065)
		expect(tinyIndex?.cells.length).toBeGreaterThanOrEqual(1)
		expect(tinyIndex?.resolution).toBe(6)

		const polygons = new Map<number, AreaGeometry>([
			[1, countryGeom],
			[2, regionGeom],
			[3, localityGeom],
			[4, microhoodGeom],
		])

		const geocoder = new RangeReverseGeocoder({
			database: wrapSQLiteAsRangeDatabase(adminH3DB),
			polygons: { get: async (id) => polygons.get(id) ?? null },
		})

		const insideMicrohood = await geocoder.reverseGeocode(40.7125, -74.0065)
		expect(insideMicrohood.containment).toBe("polygon")
		expect(insideMicrohood.hierarchy.map((p) => p.placetype)).toEqual(["microhood", "locality", "region", "country"])
		expect(insideMicrohood.hierarchy[0]?.name).toBe("Civic Center")
		expect(insideMicrohood.hierarchy[0]?.distanceKm).toBeNull()

		const filtered = await geocoder.reverseGeocode(40.7125, -74.0065, { placetypes: ["locality", "country"] })
		expect(filtered.hierarchy.map((p) => p.placetype)).toEqual(["locality", "country"])
	})

	test("handles antimeridian-crossing polygons on both sides of ±180°", async () => {
		using adminH3DB = new DatabaseClient<Record<string, unknown>>(":memory:")

		const fijiAntimeridianGeom: AreaGeometry = {
			type: "Polygon",
			coordinates: [
				[
					[179.5, -17.2],
					[-179.5, -17.2],
					[-179.5, -16.4],
					[179.5, -16.4],
					[179.5, -17.2],
				],
			],
		}

		writeAdminH3Database(adminH3DB, [
			{
				sprID: 100,
				name: "Fiji",
				placetype: "country",
				country: "FJ",
				parentID: null,
				lat: -16.8,
				lon: 179.9,
				geometry: fijiAntimeridianGeom,
			},
		])

		const geocoder = new RangeReverseGeocoder({
			database: wrapSQLiteAsRangeDatabase(adminH3DB),
			polygons: { get: async (id) => (id === 100 ? fijiAntimeridianGeom : null) },
		})

		const eastSide = await geocoder.reverseGeocode(-16.8, 179.7)
		expect(eastSide.containment).toBe("polygon")
		expect(eastSide.hierarchy.map((p) => p.name)).toEqual(["Fiji"])

		const westSide = await geocoder.reverseGeocode(-16.8, -179.7)
		expect(westSide.containment).toBe("polygon")
		expect(westSide.hierarchy.map((p) => p.name)).toEqual(["Fiji"])
	})

	test("refines into a polygon-less child locality within 25 km via admin_centroid_h3", async () => {
		using adminH3DB = new DatabaseClient<Record<string, unknown>>(":memory:")

		const regionGeom = boxPolygon(-106, 39, -104, 41)

		writeAdminH3Database(adminH3DB, [
			{
				sprID: 10,
				name: "United States",
				placetype: "country",
				country: "US",
				parentID: null,
				lat: 40,
				lon: -105,
				geometry: boxPolygon(-110, 35, -100, 45),
			},
			{
				sprID: 11,
				name: "Colorado",
				placetype: "region",
				country: "US",
				parentID: 10,
				lat: 40,
				lon: -105,
				geometry: regionGeom,
			},
			{
				sprID: 12,
				name: "Boulder",
				placetype: "locality",
				country: "US",
				parentID: 11,
				lat: 40.015,
				lon: -105.27,
				geometry: null,
			},
		])

		const polygons = new Map<number, AreaGeometry>([
			[10, boxPolygon(-110, 35, -100, 45)],
			[11, regionGeom],
		])

		const geocoder = new RangeReverseGeocoder({
			database: wrapSQLiteAsRangeDatabase(adminH3DB),
			polygons: { get: async (id) => polygons.get(id) ?? null },
		})

		const refined = await geocoder.reverseGeocode(40.02, -105.275)
		expect(refined.containment).toBe("approximate")
		expect(refined.hierarchy.map((p) => p.name)).toEqual(["Boulder", "Colorado", "United States"])
		expect(refined.hierarchy[0]?.distanceKm).toBeGreaterThan(0)
		expect(refined.hierarchy[0]?.distanceKm).toBeLessThan(2)
	})
})
