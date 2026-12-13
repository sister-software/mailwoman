// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import { metersPerDegreeAt, planarBearingDeg, planarSegmentDistanceSquared, projectPointToSegment } from "#distance"

test("planarSegmentDistanceSquared measures to the edge between the vertices", () => {
	// 30 m north of the midpoint of a 200 m east-west segment, 100 m from either vertex.
	expect(planarSegmentDistanceSquared(100, 30, 0, 0, 200, 0)).toBe(900)
})

test("planarSegmentDistanceSquared measures to the nearer vertex beyond either end", () => {
	expect(planarSegmentDistanceSquared(-30, 40, 0, 0, 200, 0)).toBe(2500)
	expect(planarSegmentDistanceSquared(230, -40, 0, 0, 200, 0)).toBe(2500)
})

test("planarSegmentDistanceSquared treats a repeated vertex as a point", () => {
	expect(planarSegmentDistanceSquared(3, 4, 0, 0, 0, 0)).toBe(25)
})

test("metersPerDegreeAt scales longitude by cos(lat) and clamps polar values", () => {
	const eq = metersPerDegreeAt(0)
	const sixty = metersPerDegreeAt(60)
	const pole = metersPerDegreeAt(90)

	expect(eq.metersPerDegLon).toBeCloseTo(eq.metersPerDegLat, 6)
	expect(sixty.metersPerDegLon).toBeCloseTo(sixty.metersPerDegLat * 0.5, 4)
	expect(pole.cosLat).toBeGreaterThan(0)
})

test("planarBearingDeg maps cardinal vectors to compass azimuths", () => {
	expect(planarBearingDeg(0, 10)).toBeCloseTo(0, 6)
	expect(planarBearingDeg(10, 0)).toBeCloseTo(90, 6)
	expect(planarBearingDeg(0, -10)).toBeCloseTo(180, 6)
	expect(planarBearingDeg(-10, 0)).toBeCloseTo(270, 6)
})

test("projectPointToSegment returns clamped closest point and squared distance", () => {
	const mid = projectPointToSegment(100, 30, 0, 0, 200, 0)
	expect(mid).toEqual({ nearX: 100, nearY: 0, t: 0.5, distSq: 900 })

	const clamped = projectPointToSegment(-30, 40, 0, 0, 200, 0)
	expect(clamped).toEqual({ nearX: 0, nearY: 0, t: 0, distSq: 2500 })
})
