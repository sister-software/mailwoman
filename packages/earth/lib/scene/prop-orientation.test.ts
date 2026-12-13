// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { StreetProp } from "#scene/meshes"
import { buildRoadSegmentIndex, inferPropHeading } from "#scene/prop-orientation"

describe("inferPropHeading", () => {
	test("orients lamps and benches toward the nearest road segment when direction is absent", () => {
		// North-south street along lon = -0.1065, lat = 51.528..51.529.
		const index = buildRoadSegmentIndex(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-0.1065, 51.528],
							[-0.1065, 51.529],
						],
					},
					properties: { kind: "major_road" },
				},
			],
			51.5285
		)

		// Lamp on the west curb (-0.1066) should extend its arm eastward (~90°) over the road.
		const westLamp = inferPropHeading(StreetProp.Lamp, -0.1066, 51.5285, undefined, index)
		expect(westLamp).toBeCloseTo(90, 0)

		// Lamp on the east curb (-0.1064) should extend its arm westward (~270°) over the road.
		const eastLamp = inferPropHeading(StreetProp.Lamp, -0.1064, 51.5285, undefined, index)
		expect(eastLamp).toBeCloseTo(270, 0)

		// Bench on the west curb faces eastward (~90°) toward the street.
		const westBench = inferPropHeading(StreetProp.Bench, -0.1066, 51.5285, undefined, index)
		expect(westBench).toBeCloseTo(90, 0)
	})

	test("honors explicit numeric and forward/backward OSM direction tags", () => {
		const index = buildRoadSegmentIndex(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-74.01, 40.71],
							[-74.009, 40.71],
						],
					},
					properties: { kind: "minor_road" },
				},
			],
			40.71
		)

		expect(inferPropHeading(StreetProp.Lamp, -74.0095, 40.71005, "215", index)).toBe(215)
		expect(inferPropHeading(StreetProp.Signal, -74.0095, 40.71005, "forward", index)).toBeCloseTo(90, 0)
		expect(inferPropHeading(StreetProp.Signal, -74.0095, 40.71005, "backward", index)).toBeCloseTo(270, 0)
	})
})
