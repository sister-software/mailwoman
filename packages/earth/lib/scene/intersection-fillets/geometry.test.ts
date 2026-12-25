// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import type { MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, test } from "vitest"

import {
	buildIntersectionFilletsForTile,
	FILLET_TILE_EXTENT,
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

	test("anchors asymmetric corner kites at the curb corner instead of the road centerline", () => {
		const centerLon = -82.6384
		const centerLat = 27.7882
		const [tx, ty] = tileFor(centerLon, centerLat)
		const unitMeters = tileUnitMeters(FILLET_TILE_ZOOM, ty, FILLET_TILE_EXTENT)
		const tileSizeMeters = FILLET_TILE_EXTENT * unitMeters
		const [mx, my] = mercatorWorld(centerLon, centerLat)
		const centerXM = (mx * 2 ** FILLET_TILE_ZOOM - tx) * tileSizeMeters
		const centerYM = (my * 2 ** FILLET_TILE_ZOOM - ty) * tileSizeMeters

		// 5-lane arterial (18 m bucket) met by a 4 m service street from the east.
		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.0005],
						[centerLon, centerLat + 0.0005],
					],
				},
				properties: { kind: "major_road", kind_detail: "primary", lanes: 5 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat],
						[centerLon + 0.0005, centerLat],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service" },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		expect(staged.cornerCount).toBe(2)

		// Every curb kite vertex must sit near the east curb (~10.4 m east of centerXM),
		// never reaching back to the arterial centerline.
		for (let v = 0; v < staged.curbVertices.length; v += FILLET_VERTEX_FLOATS) {
			const vxM = staged.curbVertices[v]! * unitMeters
			const vyM = staged.curbVertices[v + 1]! * unitMeters
			expect(vxM - centerXM).toBeGreaterThan(9.5)
			expect(Math.abs(vyM - centerYM)).toBeGreaterThan(1.5)
		}
	})

	test("skips curved side roads that bend before exiting a wide road carriageway", () => {
		const centerLon = -82.6384
		const centerLat = 27.7882
		const [tx, ty] = tileFor(centerLon, centerLat)

		// Driveway bends sharply 6 m east of the 5-lane arterial centerline (still inside its ~10.4 m half-width).
		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.0005],
						[centerLon, centerLat + 0.0005],
					],
				},
				properties: { kind: "major_road", kind_detail: "primary", lanes: 5 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat],
						[centerLon + 0.00006, centerLat],
						[centerLon + 0.00012, centerLat - 0.00008],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service" },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		expect(staged.cornerCount).toBe(0)
	})

	test("suppresses fillets on smooth 2-arm curves and emits outer join caps at split-way L-bends", () => {
		const centerLon = -73.972
		const centerLat = 40.648
		const [tx, ty] = tileFor(centerLon, centerLat)

		// Smooth ~145-degree curve bend along one polyline shouldn't emit intersection corner kites.
		const smoothCurve: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0002, centerLat],
						[centerLon, centerLat],
						[centerLon + 0.00016, centerLat + 0.0001],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service" },
			},
		]

		expect(buildIntersectionFilletsForTile(smoothCurve, tx, ty).cornerCount).toBe(0)

		// Two separate butt-capped ways meeting at a 90-degree L-corner emit one inner fillet and one convex join cap.
		const splitCorner: RoadStub[] = [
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
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat],
						[centerLon, centerLat + 0.0004],
					],
				},
				properties: { kind: "minor_road" },
			},
		]

		const staged = buildIntersectionFilletsForTile(splitCorner, tx, ty)
		expect(staged.cornerCount).toBe(1)

		const radii: number[] = []

		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			radii.push(staged.curbVertices[v + 4]!)
		}

		expect(radii.some((radius) => radius < 0)).toBe(true)
		expect(radii.some((radius) => radius > 0)).toBe(true)
	})

	test("keeps full curb radii on staggered opposite-side T-junctions even with sub-meter MVT overshoot", () => {
		const centerLon = -82.6468
		const centerLat = 27.7601
		const [tx, ty] = tileFor(centerLon, centerLat)

		// 4-lane N-S street met by an east T-junction and a west T-junction 9 m south,
		// with the east street overshooting the centerline by ~0.1 m (1/3 MVT unit).
		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.001],
						[centerLon, centerLat + 0.001],
					],
				},
				properties: { kind: "major_road", kind_detail: "secondary", lanes: 4 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon + 0.0008, centerLat + 0.00004],
						[centerLon - 0.000001, centerLat + 0.00004],
					],
				},
				properties: { kind: "minor_road", kind_detail: "residential" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat - 0.00004],
						[centerLon - 0.0008, centerLat - 0.00004],
					],
				},
				properties: { kind: "minor_road", kind_detail: "residential" },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		expect(staged.cornerCount).toBe(4)

		// All four corners should keep the full residential curb radius (~2.9 m at 27.8 deg N).
		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			expect(staged.curbVertices[v + 4]!).toBeGreaterThan(2.5)
		}
	})
})
