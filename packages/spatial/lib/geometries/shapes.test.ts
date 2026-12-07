// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { createFeature, createFeatureCollection } from "#feature"
import { haversine } from "#geometries/point/distance"
import { geometryContains, reversedRing } from "#geometries/polygon"
import { polygonAreaM2 } from "#geometries/ring-blob"
import {
	circlePolygon,
	multiPolygon,
	polygonFromRings,
	rectanglePolygon,
	regularPolygon,
	squarePolygon,
	trianglePolygon,
} from "#geometries/shapes"

describe("GeoJSON shape and feature builders", () => {
	it("builds closed rectangles, squares, holes, and triangles", () => {
		const rect = rectanglePolygon(0, 0, 10, 5)

		expect(rect.type).toBe("Polygon")
		expect(rect.coordinates[0]).toHaveLength(5)
		expect(rect.coordinates[0]![0]).toEqual(rect.coordinates[0]!.at(-1))
		expect(geometryContains(rect, 5, 2.5)).toBe(true)
		expect(geometryContains(rect, 11, 2.5)).toBe(false)

		const donut = rectanglePolygon(0, 0, 10, 10, [reversedRing(3, 3, 7, 7)])

		expect(geometryContains(donut, 1, 1)).toBe(true)
		expect(geometryContains(donut, 5, 5)).toBe(false)

		const sq = squarePolygon(2, 3, 4)

		expect(sq.coordinates[0]).toEqual(rectanglePolygon(2, 3, 6, 7).coordinates[0])

		const tri = trianglePolygon([0, 0], [4, 0], [2, 3])

		expect(tri.coordinates[0]).toHaveLength(4)
		expect(tri.coordinates[0]![0]).toEqual([0, 0])
		expect(tri.coordinates[0]!.at(-1)).toEqual([0, 0])
		expect(geometryContains(tri, 2, 1)).toBe(true)
		expect(geometryContains(tri, 0, 3)).toBe(false)

		const mp = multiPolygon([rect.coordinates, tri.coordinates])

		expect(mp.type).toBe("MultiPolygon")
		expect(mp.coordinates).toHaveLength(2)

		const feature = createFeature(sq, { name: "box" })
		const collection = createFeatureCollection([feature])

		expect(feature).toEqual({ type: "Feature", geometry: sq, properties: { name: "box" } })
		expect(collection).toEqual({ type: "FeatureCollection", features: [feature] })
	})

	it("builds regular n-gons and geodesic circles at accurate great-circle distance", () => {
		const hex = regularPolygon(10, 20, 2, 6)

		expect(hex.coordinates[0]).toHaveLength(7)
		expect(hex.coordinates[0]![0]).toEqual(hex.coordinates[0]!.at(-1))
		expect(geometryContains(hex, 10, 20)).toBe(true)

		expect(() => regularPolygon(0, 0, 1, 2)).toThrow(RangeError)
		expect(() => regularPolygon(0, 0, 0, 6)).toThrow(RangeError)

		const centerLon = -122.4194
		const centerLat = 37.7749
		const radiusKM = 10
		const circle = circlePolygon(centerLon, centerLat, radiusKM, 32)
		const ring = circle.coordinates[0]!

		expect(ring).toHaveLength(33)
		expect(ring[0]).toEqual(ring.at(-1))
		expect(geometryContains(circle, centerLon, centerLat)).toBe(true)

		for (const [lon, lat] of ring) {
			const dist = haversine(centerLat, centerLon, lat, lon, "km")

			expect(dist).toBeGreaterThan(radiusKM - 0.05)
			expect(dist).toBeLessThan(radiusKM + 0.05)
		}

		expect(() => circlePolygon(0, 0, 0)).toThrow(RangeError)
		expect(() => circlePolygon(0, 0, 5, 2)).toThrow(RangeError)
	})

	it("computes spherical polygonAreaM2 with latitude scaling and winding-independent hole subtraction", () => {
		const equatorial = polygonAreaM2(squarePolygon(0, 0, 10))
		const polar = polygonAreaM2(squarePolygon(0, 60, 10))

		const sameWoundHole = polygonAreaM2(
			polygonFromRings(squarePolygon(0, 0, 10).coordinates[0]!, squarePolygon(2, 2, 6).coordinates[0]!)
		)

		const oppositeWoundHole = polygonAreaM2(rectanglePolygon(0, 0, 10, 10, [reversedRing(2, 2, 8, 8)]))

		expect(polar).toBeLessThan(equatorial * 0.6)
		expect(sameWoundHole).toBeCloseTo(oppositeWoundHole, 1)
		expect(sameWoundHole).toBeLessThan(equatorial * 0.7)
		expect(polygonAreaM2({ type: "Point", coordinates: [0, 0] })).toBe(0)
		expect(polygonAreaM2(null)).toBe(0)
	})
})
