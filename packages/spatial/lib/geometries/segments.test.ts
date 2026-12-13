// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { linearPolylines } from "#geometries/line-string"
import { extractGeoSegments, findNearestGeoSegment } from "#geometries/segments"

describe("linearPolylines and geo segment queries", () => {
	test("extracts polylines from LineString and MultiLineString geometries only", () => {
		expect(
			linearPolylines({
				type: "LineString",
				coordinates: [
					[0, 0],
					[1, 1],
				],
			})
		).toHaveLength(1)

		expect(
			linearPolylines({
				type: "MultiLineString",
				coordinates: [
					[
						[0, 0],
						[1, 0],
					],
					[
						[2, 0],
						[3, 0],
					],
				],
			})
		).toHaveLength(2)

		expect(linearPolylines({ type: "Point", coordinates: [0, 0] })).toBeNull()
	})

	test("finds the nearest segment with direction and optional penalty multiplier", () => {
		const segments = extractGeoSegments(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-0.1065, 51.528],
							[-0.1065, 51.529],
						],
					},
					properties: { kind: "path" },
				},
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-0.1064, 51.528],
							[-0.1064, 51.529],
						],
					},
					properties: { kind: "major_road" },
				},
			],
			(feature) => String(feature.properties?.["kind"] ?? "") === "path"
		)

		const nearestUnweighted = findNearestGeoSegment(segments, -0.10655, 51.5285, 28)
		expect(nearestUnweighted?.segment.data).toBe(true)
		expect(nearestUnweighted?.segmentBearingDeg).toBeCloseTo(0, 1)
		expect(nearestUnweighted?.towardSegmentDeg).toBeCloseTo(90, 1)

		const nearestPreferRoad = findNearestGeoSegment(segments, -0.10647, 51.5285, 28, (seg) => (seg.data ? 2.5 : 1))
		expect(nearestPreferRoad?.segment.data).toBe(false)
	})
})
