// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import type { MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, test } from "vitest"

import { buildIntersectionFilletsForTile, FILLET_TILE_EXTENT } from "#scene/intersection-fillets/geometry"
import { FILLET_TILE_ZOOM } from "#scene/intersection-fillets/graph"
import { FILLET_VERTEX_FLOATS } from "#scene/intersection-fillets/transitions"
import { mercatorWorld } from "#scene/mercator-world"

type RoadStub = Pick<MapGeoJSONFeature, "geometry" | "properties"> & {
	readonly tile?: { readonly z?: number; readonly x?: number; readonly y?: number }
}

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

		const curbRadii: number[] = []
		const sidewalkRadii: number[] = []

		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			curbRadii.push(staged.curbVertices[v + 4]!)
		}

		for (let v = 0; v < staged.sidewalkVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			sidewalkRadii.push(staged.sidewalkVertices[v + 4]!)
		}

		// Four concave corner kites (positive radius) plus four rounded dead-end terminal caps (negative radius).
		expect(curbRadii.filter((radius) => radius > 0)).toHaveLength(4)
		expect(sidewalkRadii.filter((radius) => radius > 0)).toHaveLength(4)
		expect(curbRadii.filter((radius) => radius < 0)).toHaveLength(4)
		expect(sidewalkRadii.filter((radius) => radius < 0)).toHaveLength(4)

		// Each curb arc radius exceeds its paired outer sidewalk arc radius by the sidewalk apron width.
		const curbRadius = curbRadii.find((radius) => radius > 0)!
		const sidewalkRadius = sidewalkRadii.find((radius) => radius > 0)!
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

		// Every concave curb kite vertex must sit near the east curb (~10.4 m east of centerXM),
		// never reaching back to the arterial centerline.
		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			if (staged.curbVertices[v + 4]! <= 0) continue

			for (let corner = 0; corner < 4; corner++) {
				const offset = v + corner * FILLET_VERTEX_FLOATS
				const vxM = staged.curbVertices[offset]! * unitMeters
				const vyM = staged.curbVertices[offset + 1]! * unitMeters
				expect(vxM - centerXM).toBeGreaterThan(9.5)
				expect(Math.abs(vyM - centerYM)).toBeGreaterThan(1.5)
			}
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

		// All four concave corners should keep the full residential curb radius (~2.9 m at 27.8 deg N).
		const cornerRadii: number[] = []

		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			const radius = staged.curbVertices[v + 4]!

			if (radius > 0) {
				cornerRadii.push(radius)
			}
		}

		expect(cornerRadii).toHaveLength(4)

		for (const radius of cornerRadii) {
			expect(radius).toBeGreaterThan(2.5)
		}
	})

	test("rounds dead-end road terminations while suppressing caps at bridge abutments", () => {
		const centerLon = -81.272
		const centerLat = 24.661
		const [tx, ty] = tileFor(centerLon, centerLat)

		// One dead-end residential street plus one road meeting a bridge at its east end.
		const features: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0003, centerLat],
						[centerLon, centerLat],
					],
				},
				properties: { kind: "minor_road", kind_detail: "residential" },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat],
						[centerLon + 0.0003, centerLat],
					],
				},
				properties: { kind: "minor_road", kind_detail: "residential", is_bridge: true },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		const capCount = staged.curbVertices.length / (4 * FILLET_VERTEX_FLOATS)

		// Only the west dead-end receives a rounded endcap.
		// The east bridge abutment stays uncapped.
		expect(capCount).toBe(1)
		expect(staged.curbVertices[4]!).toBeLessThan(0)
		expect(staged.sidewalkVertices[4]!).toBeLessThan(staged.curbVertices[4]!)

		// Service roads omit sidewalk halos while keeping rounded asphalt dead-end caps.
		const serviceDeadEnd: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0003, centerLat],
						[centerLon, centerLat],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service" },
			},
		]

		const serviceStaged = buildIntersectionFilletsForTile(serviceDeadEnd, tx, ty)
		expect(serviceStaged.curbVertices.length / (4 * FILLET_VERTEX_FLOATS)).toBe(2)
		expect(serviceStaged.sidewalkVertices).toHaveLength(0)
	})

	test("bridges short split-way bend gaps and tapers collinear width-bucket transitions", () => {
		const centerLon = -81.272
		const centerLat = 24.661
		const [tx, ty] = tileFor(centerLon, centerLat)

		// Two 2-lane service segments separated by a ~1.9 m gap across a 30-degree curve.
		const splitBend: RoadStub[] = [
			{
				geometry: {
					type: "MultiLineString",
					coordinates: [
						[
							[centerLon - 0.0002, centerLat + 0.0002],
							[centerLon, centerLat + 0.00001],
						],
						[
							[centerLon + 0.000005, centerLat - 0.000007],
							[centerLon - 0.0001, centerLat - 0.00025],
						],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service", lanes: 2 },
			},
		]

		const bendStaged = buildIntersectionFilletsForTile(splitBend, tx, ty)

		// Two outer dead-end caps + one bridge strip + two end join caps = 5 curb quads.
		expect(bendStaged.curbVertices.length / (4 * FILLET_VERTEX_FLOATS)).toBe(5)

		// Collinear 2-lane to 3-lane highway width jump (6 m -> 9.5 m) emits two symmetric taper wedges.
		const laneStep: RoadStub[] = [
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon - 0.0006, centerLat],
						[centerLon, centerLat],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 2 },
			},
			{
				geometry: {
					type: "LineString",
					coordinates: [
						[centerLon, centerLat],
						[centerLon + 0.0006, centerLat],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 3 },
			},
		]

		const taperStaged = buildIntersectionFilletsForTile(laneStep, tx, ty)
		const halfPlaneQuads: number[] = []

		for (let v = 0; v < taperStaged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			if (taperStaged.curbVertices[v + 4]! === -100) {
				halfPlaneQuads.push(taperStaged.curbVertices[v + 4]!)
			}
		}

		expect(halfPlaneQuads).toHaveLength(2)
	})

	test("ignores sub-z15 parent tile features that omit lane widths at a dual-carriageway hairpin", () => {
		const junctionLon = -81.268575
		const junctionLat = 24.662311
		const [tx, ty] = tileFor(junctionLon, junctionLat)

		// Mirrors Overseas Highway tile 15/8986/14066 alongside lingering parent tile 14/4493/7033.
		const features: RoadStub[] = [
			{
				tile: { z: 14 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.270571, 24.661414],
						[junctionLon, junctionLat],
						[-81.265697, 24.663578],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk" },
			},
			{
				tile: { z: 15 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.270571, 24.661414],
						[junctionLon, junctionLat],
						[-81.270627, 24.661531],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 1, oneway: "yes" },
			},
			{
				tile: { z: 15 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.265697, 24.663578],
						[junctionLon, junctionLat],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 2 },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		const halfPlaneQuads: number[] = []

		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			if (staged.curbVertices[v + 4]! === -100) {
				halfPlaneQuads.push(staged.curbVertices[v + 4]!)
			}
		}

		expect(halfPlaneQuads).toHaveLength(2)
	})

	test("preserves width-transition tapers across overlapping z18 tile copies at a shallow hairpin", () => {
		const junctionLon = -81.26857548952103
		const junctionLat = 24.66231126042605
		const [tx, ty] = tileFor(junctionLon, junctionLat)

		// Mirrors adjacent z18 tiles 18/71894/112531 and 18/71893/112531 overlapping by ~9 m across the hairpin.
		const features: RoadStub[] = [
			{
				tile: { z: 18, x: 71_894, y: 112_531 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.26865863800049, 24.662274087850818],
						[junctionLon, junctionLat],
						[-81.26865863800049, 24.662279877023096],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 1, oneway: "yes" },
			},
			{
				tile: { z: 18, x: 71_894, y: 112_531 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.26719951629639, 24.66291729371804],
						[junctionLon, 24.662311565119253],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 2 },
			},
			{
				tile: { z: 18, x: 71_893, y: 112_531 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.26936741173267, 24.66195537826755],
						[-81.26857582479715, junctionLat],
						[-81.26951191574335, 24.66195537826755],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 1, oneway: "yes" },
			},
			{
				tile: { z: 18, x: 71_893, y: 112_531 },
				geometry: {
					type: "LineString",
					coordinates: [
						[-81.26857280731201, 24.66231247919883],
						[junctionLon, 24.662311565119253],
					],
				},
				properties: { kind: "major_road", kind_detail: "trunk", lanes: 2 },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		const halfPlaneQuads: number[] = []
		const terminalCaps: number[] = []

		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			const radius = staged.curbVertices[v + 4]!

			if (radius === -100) {
				halfPlaneQuads.push(radius)
			} else if (radius < 0) {
				terminalCaps.push(radius)
			}
		}

		// Two symmetric curb taper wedges plus one split-way join cap at the junction.
		// Tile-clipped z18 endpoints are excluded from dead-end caps.
		expect(halfPlaneQuads).toHaveLength(2)
		expect(terminalCaps).toHaveLength(1)
	})

	test("tapers both outer edges and seals the join cap at an angled Y-fork width step", () => {
		const junctionLon = -122.510709
		const junctionLat = 37.781966
		const [tx, ty] = tileFor(junctionLon, junctionLat)

		// Mirrors El Camino del Mar (6 m unclassified stem meeting two 4 m service branches at 168 deg and 161 deg).
		const features: RoadStub[] = [
			{
				tile: { z: 15, x: tx, y: ty },
				geometry: {
					type: "LineString",
					coordinates: [
						[junctionLon, junctionLat],
						[-122.509956, 37.780766],
					],
				},
				properties: { kind: "minor_road", kind_detail: "unclassified" },
			},
			{
				tile: { z: 15, x: tx, y: ty },
				geometry: {
					type: "LineString",
					coordinates: [
						[junctionLon, junctionLat],
						[-122.510771, 37.782157],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service" },
			},
			{
				tile: { z: 15, x: tx, y: ty },
				geometry: {
					type: "LineString",
					coordinates: [
						[-122.510771, 37.782015],
						[junctionLon, junctionLat],
					],
				},
				properties: { kind: "minor_road", kind_detail: "service" },
			},
		]

		const staged = buildIntersectionFilletsForTile(features, tx, ty)
		const halfPlaneCurbs: number[] = []
		const halfPlaneSidewalks: number[] = []
		const curbCaps: number[] = []

		for (let v = 0; v < staged.curbVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			const radius = staged.curbVertices[v + 4]!

			if (radius === -100) {
				halfPlaneCurbs.push(radius)
			} else if (radius < 0) {
				curbCaps.push(radius)
			}
		}

		for (let v = 0; v < staged.sidewalkVertices.length; v += 4 * FILLET_VERTEX_FLOATS) {
			if (staged.sidewalkVertices[v + 4]! === -100) {
				halfPlaneSidewalks.push(staged.sidewalkVertices[v + 4]!)
			}
		}

		// Both outer Y-fork sides emit a curb and sidewalk taper.
		// Three dead-end caps plus one junction join cap produce four negative-radius curb caps.
		expect(halfPlaneCurbs).toHaveLength(2)
		expect(halfPlaneSidewalks).toHaveLength(2)
		expect(curbCaps).toHaveLength(4)
	})
})
