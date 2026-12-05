// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { rectangleRing, reversedRing } from "@mailwoman/spatial/geometries/polygon"
import { describe, expect, test } from "vitest"

import {
	findExclusivePolygonOverlaps,
	indexMultiPolygon,
	MIN_SECONDARY_COUNTY_SHARE,
} from "#candidate/ancestors/county-overlaps"

function rect(minLon: number, minLat: number, maxLon: number, maxLat: number) {
	return indexMultiPolygon([[rectangleRing(minLon, minLat, maxLon, maxLat)]])!
}

describe("findExclusivePolygonOverlaps", () => {
	test("reports secondary counties that straddle outside the primary county (White House, TN shape)", () => {
		// White House straddles x in [0, 10], y in [0, 10]: 58% in Robertson [0, 5.8], 42% in Sumner [5.8, 12].
		const whiteHouse = rect(0, 0, 10, 10)
		const robertson = rect(-5, -2, 5.8, 12)
		const sumner = rect(5.8, -2, 15, 12)

		const overlaps = findExclusivePolygonOverlaps(whiteHouse, [robertson], [{ id: 102_086_357, geom: sumner }])

		expect(overlaps).toHaveLength(1)
		expect(overlaps[0]!.countyID).toBe(102_086_357)
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.42, 2)
	})

	test("excludes overlapping county-border slivers already covered by the primary county", () => {
		// Locality lies inside county A [0, 10] while county B overlaps county A on [9, 10].
		// Raw overlap is 10%, and exclusive overlap outside county A is 0%.
		const locality = rect(0, 0, 10, 10)
		const countyA = rect(-2, -2, 10, 12)
		const countyB = rect(9, -2, 20, 12)

		const overlaps = findExclusivePolygonOverlaps(locality, [countyA], [{ id: 2, geom: countyB }])

		expect(overlaps).toEqual([])
	})

	test("excludes boundary-only touches and sub-threshold slivers", () => {
		const locality = rect(0, 0, 10, 10)
		const primary = rect(-2, -2, 9.95, 12)
		// Touches only at x = 10 -> 0% overlap.
		const touching = rect(10, -2, 20, 12)
		// Covers [9.95, 10] -> 0.5% exclusive share, below the default 1% floor.
		const sliver = rect(9.95, -2, 20, 12)

		expect(
			findExclusivePolygonOverlaps(
				locality,
				[primary],
				[
					{ id: 10, geom: touching },
					{ id: 11, geom: sliver },
				]
			)
		).toEqual([])

		// A lower minShare admits the 0.5% sliver explicitly.
		const admitted = findExclusivePolygonOverlaps(locality, [primary], [{ id: 11, geom: sliver }], {
			minShare: 0.004,
		})

		expect(admitted).toHaveLength(1)
		expect(admitted[0]!.countyID).toBe(11)
		expect(admitted[0]!.exclusiveShare).toBeCloseTo(0.005, 3)
	})

	test("orders multiple secondary counties by descending exclusive share, then ascending id", () => {
		// Kansas City shape: 49% in Jackson [0, 4.9], 29% in Clay [4.9, 7.8], 22% in Platte [7.8, 10].
		// Platte has a smaller numeric id than Clay to prove area-share ordering precedes id tie-break.
		const kansasCity = rect(0, 0, 10, 10)
		const jackson = rect(-2, -2, 4.9, 12)
		const clay = rect(4.9, -2, 7.8, 12)
		const platte = rect(7.8, -2, 15, 12)

		const overlaps = findExclusivePolygonOverlaps(
			kansasCity,
			[jackson],
			[
				{ id: 100, geom: platte },
				{ id: 200, geom: clay },
			]
		)

		expect(overlaps.map((o) => o.countyID)).toEqual([200, 100])
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.29, 2)
		expect(overlaps[1]!.exclusiveShare).toBeCloseTo(0.22, 2)
	})

	test("handles polygons with holes and MultiPolygon geometries", () => {
		// Locality with a central hole [2, 8] x [2, 8] inside [0, 10] x [0, 10] (area = 100 - 36 = 64).
		const localityWithHole = indexMultiPolygon([[rectangleRing(0, 0, 10, 10), reversedRing(2, 2, 8, 8)]])!
		const primary = rect(0, 0, 5, 10)
		// MultiPolygon secondary county covering [5, 10] x [0, 5] and [5, 10] x [5, 10].
		const secondary = indexMultiPolygon([[rectangleRing(5, 0, 10, 5)], [rectangleRing(5, 5, 10, 10)]])!

		const overlaps = findExclusivePolygonOverlaps(localityWithHole, [primary], [{ id: 55, geom: secondary }])

		expect(overlaps).toHaveLength(1)
		expect(overlaps[0]!.countyID).toBe(55)
		expect(overlaps[0]!.exclusiveShare).toBeCloseTo(0.5, 2)
		expect(MIN_SECONDARY_COUNTY_SHARE).toBe(0.01)
	})
})
