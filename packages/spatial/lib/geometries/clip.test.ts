// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { boundsAreaM2, boundsIntersect, MEAN_EARTH_RADIUS_M, splitBoundsAtAntimeridian } from "#bbox"
import { boundsIntersectionAreaM2, clipRingsToBounds, clipRingToBox } from "#geometries/clip"
import type { ParsedGeometry } from "#geometries/polygon"
import { polygonAreaM2 } from "#geometries/ring-blob"

function rectGeom(minLon: number, minLat: number, maxLon: number, maxLat: number): ParsedGeometry {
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

describe("bbox area, intersection, and antimeridian split", () => {
	test("boundsAreaM2 matches hand-computed spherical rectangle area within 0.1%", () => {
		// 1° x 1° box at the equator: R^2 * (pi/180) * (sin(1°) - sin(0°))
		const expectedEquator = MEAN_EARTH_RADIUS_M * MEAN_EARTH_RADIUS_M * (Math.PI / 180) * Math.sin(Math.PI / 180)
		const actualEquator = boundsAreaM2({ minLat: 0, maxLat: 1, minLon: 0, maxLon: 1 })

		expect(Math.abs(actualEquator - expectedEquator) / expectedEquator).toBeLessThan(0.001)

		// 1° x 1° box at London latitude (51°N to 52°N)
		const expectedLondon =
			MEAN_EARTH_RADIUS_M *
			MEAN_EARTH_RADIUS_M *
			(Math.PI / 180) *
			(Math.sin((52 * Math.PI) / 180) - Math.sin((51 * Math.PI) / 180))

		const actualLondon = boundsAreaM2({ minLat: 51, maxLat: 52, minLon: -0.5, maxLon: 0.5 })

		expect(Math.abs(actualLondon - expectedLondon) / expectedLondon).toBeLessThan(0.001)
		expect(boundsAreaM2({ minLat: 51.5, maxLat: 51.5, minLon: -0.1, maxLon: -0.1 })).toBe(0)
	})

	test("splitBoundsAtAntimeridian splits wrapping boxes and preserves non-wrapping boxes", () => {
		const normal = { minLat: 51, maxLat: 52, minLon: -1, maxLon: 1 }

		expect(splitBoundsAtAntimeridian(normal)).toEqual([normal])

		const fiji = { minLat: -19, maxLat: -16, minLon: 177, maxLon: -178 }

		expect(splitBoundsAtAntimeridian(fiji)).toEqual([
			{ minLat: -19, maxLat: -16, minLon: 177, maxLon: 180 },
			{ minLat: -19, maxLat: -16, minLon: -180, maxLon: -178 },
		])

		// 5° longitude span across the antimeridian equals a 5° span at the same latitude
		const fijiArea = boundsAreaM2(fiji)
		const refArea = boundsAreaM2({ minLat: -19, maxLat: -16, minLon: 10, maxLon: 15 })

		expect(Math.abs(fijiArea - refArea) / refArea).toBeLessThan(0.001)
	})

	test("boundsIntersect returns the overlap rectangle or null when disjoint", () => {
		expect(
			boundsIntersect({ minLat: 0, maxLat: 2, minLon: 0, maxLon: 2 }, { minLat: 1, maxLat: 3, minLon: 1, maxLon: 3 })
		).toEqual({ minLat: 1, maxLat: 2, minLon: 1, maxLon: 2 })

		expect(
			boundsIntersect({ minLat: 0, maxLat: 1, minLon: 0, maxLon: 1 }, { minLat: 2, maxLat: 3, minLon: 2, maxLon: 3 })
		).toBeNull()
	})
})

describe("clipRingsToBounds and boundsIntersectionAreaM2", () => {
	test("clips a partial overlap within 0.1% of the exact spherical overlap area", () => {
		const poly = rectGeom(-1, 51, 1, 52)
		const box = { minLat: 51, maxLat: 52, minLon: 0, maxLon: 2 }
		const overlapArea = boundsIntersectionAreaM2(poly, box)
		const expected = boundsAreaM2({ minLat: 51, maxLat: 52, minLon: 0, maxLon: 1 })

		expect(Math.abs(overlapArea - expected) / expected).toBeLessThan(0.001)
	})

	test("returns full polygon area when the polygon lies strictly inside the box", () => {
		const poly = rectGeom(-0.2, 51.4, 0.2, 51.6)
		const box = { minLat: 51, maxLat: 52, minLon: -1, maxLon: 1 }
		const overlapArea = boundsIntersectionAreaM2(poly, box)
		const fullArea = polygonAreaM2(poly)

		expect(Math.abs(overlapArea - fullArea) / fullArea).toBeLessThan(0.001)
	})

	test("returns full box area when the polygon completely contains the box", () => {
		const poly = rectGeom(-2, 50, 2, 53)
		const box = { minLat: 51, maxLat: 52, minLon: -0.5, maxLon: 0.5 }
		const overlapArea = boundsIntersectionAreaM2(poly, box)
		const boxArea = boundsAreaM2(box)

		expect(Math.abs(overlapArea - boxArea) / boxArea).toBeLessThan(0.001)
	})

	test("subtracts an interior hole clipped inside the query box", () => {
		const donut: ParsedGeometry = {
			type: "Polygon",
			coordinates: [
				[
					[0, 0],
					[2, 0],
					[2, 2],
					[0, 2],
					[0, 0],
				],
				[
					[0.5, 0.5],
					[1.5, 0.5],
					[1.5, 1.5],
					[0.5, 1.5],
					[0.5, 0.5],
				],
			],
		}

		const box = { minLat: 0, maxLat: 2, minLon: 0, maxLon: 2 }
		const actual = boundsIntersectionAreaM2(donut, box)

		const expected =
			boundsAreaM2({ minLat: 0, maxLat: 2, minLon: 0, maxLon: 2 }) -
			boundsAreaM2({ minLat: 0.5, maxLat: 1.5, minLon: 0.5, maxLon: 1.5 })

		expect(Math.abs(actual - expected) / expected).toBeLessThan(0.001)
	})

	test("returns 0 and empty rings when geometry and box are disjoint", () => {
		const poly = rectGeom(10, 10, 11, 11)
		const box = { minLat: 51, maxLat: 52, minLon: -1, maxLon: 1 }

		expect(boundsIntersectionAreaM2(poly, box)).toBe(0)
		expect(clipRingsToBounds([poly.coordinates as number[][][]], box)).toEqual([])
	})

	test("sums both halves of a multipolygon crossing an antimeridian query box", () => {
		const fijiPoly: ParsedGeometry = {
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
		}

		const box = { minLat: -19, maxLat: -16, minLon: 177, maxLon: -178 }
		const actual = boundsIntersectionAreaM2(fijiPoly, box)

		const expected =
			boundsAreaM2({ minLat: -18, maxLat: -17, minLon: 178, maxLon: 180 }) +
			boundsAreaM2({ minLat: -18, maxLat: -17, minLon: -180, maxLon: -179 })

		expect(Math.abs(actual - expected) / expected).toBeLessThan(0.001)
	})

	test("clipRingToBox clips open and closed planar rings to a rectangle and drops disjoint shapes", () => {
		const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 }

		const straddling = [
			[-2, 2],
			[4, 2],
			[4, 8],
			[-2, 8],
		]

		expect(clipRingToBox(straddling, box)).toEqual([
			[0, 2],
			[4, 2],
			[4, 8],
			[0, 8],
		])

		expect(
			clipRingToBox(
				[
					[2, 2],
					[6, 2],
					[6, 6],
					[2, 6],
					[2, 2],
				],
				box
			)
		).toEqual([
			[2, 2],
			[6, 2],
			[6, 6],
			[2, 6],
		])

		expect(
			clipRingToBox(
				[
					[20, 20],
					[25, 20],
					[25, 25],
				],
				box
			)
		).toEqual([])
	})
})
