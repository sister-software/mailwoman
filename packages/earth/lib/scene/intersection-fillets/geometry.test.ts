// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, test } from "vitest"

import {
	buildIntersectionFilletsForTile,
	FILLET_TILE_ZOOM,
	FILLET_VERTEX_FLOATS,
} from "#scene/intersection-fillets/geometry"
import { mercatorWorld } from "#scene/mercator-world"

type RoadStub = Pick<MapGeoJSONFeature, "geometry" | "properties">

function tileFor(lon: number, lat: number): [number, number] {
	const [mx, my] = mercatorWorld(lon, lat)
	const scale = 2 ** FILLET_TILE_ZOOM

	return [Math.floor(mx * scale), Math.floor(my * scale)]
}

describe("buildIntersectionFilletsForTile", () => {
	test("emits four concentric sidewalk and curb corner fillets at a 4-way residential intersection", () => {
		const centerLon = -73.972
		const centerLat = 40.648
		const [tx, ty] = tileFor(centerLon, centerLat)

		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0004, centerLat],
						[centerLon, centerLat],
						[centerLon + 0.0004, centerLat],
					],
				},
				properties: { kind: "minor_road" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.0004],
						[centerLon, centerLat],
						[centerLon, centerLat + 0.0004],
					],
				},
				properties: { kind: "minor_road" },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)

		expect(staged.cornerCount).toBe(4)
		expect(staged.curbIndices).toHaveLength(4 * 6)
		expect(staged.sidewalkIndices).toHaveLength(4 * 6)
		expect(staged.curbVertices).toHaveLength(4 * 4 * FILLET_VERTEX_FLOATS)
		expect(staged.sidewalkVertices).toHaveLength(4 * 4 * FILLET_VERTEX_FLOATS)

		// Each curb arc radius exceeds its paired outer sidewalk arc radius by the sidewalk apron width.
		const curbRadius = staged.curbVertices[4]!
		const sidewalkRadius = staged.sidewalkVertices[4]!
		expect(curbRadius).toBeGreaterThan(sidewalkRadius)
	})

	test("skips tunnels, bridges, links, and straight 180-degree continuations", () => {
		const centerLon = -73.972
		const centerLat = 40.648
		const [tx, ty] = tileFor(centerLon, centerLat)

		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0004, centerLat],
						[centerLon, centerLat],
						[centerLon + 0.0004, centerLat],
					],
				},
				properties: { kind: "major_road" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.0004],
						[centerLon, centerLat],
						[centerLon, centerLat + 0.0004],
					],
				},
				properties: { kind: "major_road", is_bridge: true },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)

		expect(staged.cornerCount).toBe(0)
	})

	test("detects T-junctions and X-crossings where MVT simplified intermediate vertices away", () => {
		const centerLon = -73.972
		const centerLat = 40.648
		const [tx, ty] = tileFor(centerLon, centerLat)

		// Straight through-street with only two endpoints plus a cross street ending in its interior.
		const tJunction: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.0005],
						[centerLon, centerLat + 0.0005],
					],
				},
				properties: { kind: "minor_road" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0004, centerLat],
						[centerLon, centerLat],
					],
				},
				properties: { kind: "minor_road" },
			},
		]

		const tStaged = buildIntersectionFilletsForTile(tJunction, tx, ty)
		expect(tStaged.cornerCount).toBe(2)

		// Two 2-point straight streets crossing without sharing any polyline vertex.
		const xCrossing: RoadStub[] = [
			tJunction[0]!,
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0004, centerLat],
						[centerLon + 0.0004, centerLat],
					],
				},
				properties: { kind: "minor_road" },
			},
		]

		const xStaged = buildIntersectionFilletsForTile(xCrossing, tx, ty)
		expect(xStaged.cornerCount).toBe(4)
	})
})
