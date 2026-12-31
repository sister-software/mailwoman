// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import type { MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, test } from "vitest"

import { mercatorWorld } from "#scene/mercator-world"
import { buildRoadCarriagewayIndex } from "#scene/road-carriageways"

type RoadStub = Pick<MapGeoJSONFeature, "geometry" | "properties">

const Z = 15
const EXTENT = 8192

function tileFor(lon: number, lat: number): [number, number] {
	const [mx, my] = mercatorWorld(lon, lat)
	const scale = 2 ** Z

	return [Math.floor(mx * scale), Math.floor(my * scale)]
}

function toTilePoint(lon: number, lat: number, tx: number, ty: number): [number, number] {
	const [mx, my] = mercatorWorld(lon, lat)
	const scale = 2 ** Z

	return [(mx * scale - tx) * EXTENT, (my * scale - ty) * EXTENT]
}

describe("buildRoadCarriagewayIndex", () => {
	test("clips points inside road asphalt and excludes adjacent sidewalk or grass points", () => {
		const lon = -122.5095
		const lat = 37.77985
		const [tx, ty] = tileFor(lon, lat)
		const unitMeters = tileUnitMeters(Z, ty, EXTENT)

		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[lon - 0.0005, lat],
						[lon + 0.0005, lat],
					],
				},
				properties: { kind: "major_road", kind_detail: "primary", lanes: 4 },
			},
		]

		const index = buildRoadCarriagewayIndex(features, { z: Z, tx, ty, extent: EXTENT, unitMeters, pass: "surface" })
		const [cx, cy] = toTilePoint(lon, lat, tx, ty)

		// Centerline and points inside the ~6.7 m half-width stay on asphalt.
		// An 8 m offset sits outside the curb.
		expect(index.containsPointOnAsphalt(cx, cy, 0.25)).toBe(true)
		expect(index.containsPointOnAsphalt(cx, cy + 5 / unitMeters, 0.25)).toBe(true)
		expect(index.containsPointOnAsphalt(cx, cy + 8 / unitMeters, 0.25)).toBe(false)
	})

	test("trims endpoints meeting cross streets while keeping collinear mid-block splits untrimmed", () => {
		const lon = -122.509462
		const lat = 37.779865
		const [tx, ty] = tileFor(lon, lat)
		const unitMeters = tileUnitMeters(Z, ty, EXTENT)

		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[lon - 0.0005, lat],
						[lon, lat],
					],
				},
				properties: { kind: "major_road", kind_detail: "primary", lanes: 4 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[lon, lat],
						[lon + 0.0005, lat],
					],
				},
				properties: { kind: "major_road", kind_detail: "primary", lanes: 4 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[lon, lat],
						[lon, lat - 0.0005],
					],
				},
				properties: { kind: "major_road", kind_detail: "tertiary", lanes: 2 },
			},
		]

		const index = buildRoadCarriagewayIndex(features, { z: Z, tx, ty, extent: EXTENT, unitMeters, pass: "surface" })
		const crossLeg = [toTilePoint(lon, lat, tx, ty), toTilePoint(lon, lat - 0.0005, tx, ty)] as const
		const [startTrim, endTrim] = index.endpointTrimMeters(crossLeg)

		// North end meets 4-lane Point Lobos (~6.7 m half-width + 3 m clearance).
		// The south dead-end stays untrimmed.
		expect(startTrim).toBeGreaterThan(9)
		expect(endTrim).toBe(0)

		// Collinear mid-block split without a cross street stays untrimmed.
		const midBlockIndex = buildRoadCarriagewayIndex(features.slice(0, 2), {
			z: Z,
			tx,
			ty,
			extent: EXTENT,
			unitMeters,
			pass: "surface",
		})

		const westHalf = [toTilePoint(lon - 0.0005, lat, tx, ty), toTilePoint(lon, lat, tx, ty)] as const
		expect(midBlockIndex.endpointTrimMeters(westHalf)).toEqual([0, 0])
	})
})
