// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { describe, expect, test } from "vitest"

import { TREE_MIN_ZOOM, treeRenderState } from "#scene/dither"
import { classifyTreeInstance } from "#scene/trees/archetypes"
import { FoliageArchetypeID } from "#scene/trees/foliage-pack"
import { scatterForestTreesForTile } from "#scene/trees/forest-scatter"
import { buildTilePolygonGrid, indexPolygons, nearestPolygonEdgeDistanceMeters } from "#scene/trees/polygon-mask"
import { buildRoadCarriagewayMask, isPointOnRoadCarriageway } from "#scene/trees/road-mask"

describe("treeRenderState", () => {
	test("hides trees below TREE_MIN_ZOOM", () => {
		expect(treeRenderState(TREE_MIN_ZOOM - 0.1)).toEqual({
			visible: false,
			density: 0,
			globalOpacity: 0,
			lowWeight: 0,
			highWeight: 0,
		})
	})

	test("fades in smoothly over z15..15.8 and draws low detail before z16", () => {
		const start = treeRenderState(15)
		expect(start.visible).toBe(true)
		expect(start.globalOpacity).toBe(0)

		const midFade = treeRenderState(15.4)
		expect(midFade.visible).toBe(true)
		expect(midFade.globalOpacity).toBeCloseTo(0.5, 5)
		expect(midFade.density).toBeGreaterThan(0.35)
		expect(midFade.density).toBeLessThan(0.65)
		expect(midFade.lowWeight).toBeCloseTo(0.5, 5)
		expect(midFade.highWeight).toBe(0)

		const fullFade = treeRenderState(15.9)
		expect(fullFade.globalOpacity).toBe(1)
		expect(fullFade.lowWeight).toBe(1)
		expect(fullFade.highWeight).toBe(0)
	})

	test("cross-fades low and high detail weights across z16..16.8", () => {
		const mid = treeRenderState(16.4)
		expect(mid.density).toBe(1)
		expect(mid.lowWeight).toBeCloseTo(0.5, 5)
		expect(mid.highWeight).toBeCloseTo(0.5, 5)
		expect(mid.lowWeight + mid.highWeight).toBeCloseTo(1, 6)
	})

	test("draws full-density high detail only at street zoom z17", () => {
		const street = treeRenderState(17)
		expect(street.density).toBe(1)
		expect(street.lowWeight).toBe(0)
		expect(street.highWeight).toBe(1)
	})
})

describe("tileUnitMeters", () => {
	test("computes ~0.113 m per z15 tile unit at Prospect Park latitude", () => {
		// Prospect Park (40.66° N) lies in z15 tile row y = 12326.
		const meters = tileUnitMeters(15, 12_326)
		expect(meters).toBeGreaterThan(0.11)
		expect(meters).toBeLessThan(0.116)
	})
})

describe("tree species classification, road masking, and forest scatter", () => {
	test("never turns explicitly broadleaved trees into conifers at 51.5°N", () => {
		const conifers = new Set<number>([
			FoliageArchetypeID.Cypress,
			FoliageArchetypeID.DrylandEvergreen,
			FoliageArchetypeID.Larch,
			FoliageArchetypeID.OpenPine,
			FoliageArchetypeID.Spruce,
		])

		for (let i = 0; i < 40; i++) {
			const cls = classifyTreeInstance(-0.106 + i * 0.0003, 51.528 + i * 0.0002, 8, 5, "broadleaved")
			expect(conifers.has(cls.archetype)).toBe(false)
		}
	})

	test("masks out tree trunks inside a primary road carriageway while keeping sidewalk trees", () => {
		const mask = buildRoadCarriagewayMask(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-0.1066, 51.5284],
							[-0.1064, 51.5289],
						],
					},
					properties: { kind: "major_road", kind_detail: "primary" },
				},
			],
			51.5286
		)

		// Directly on the centerline -> masked out.
		expect(isPointOnRoadCarriageway(mask, -0.1065, 51.52865)).toBe(true)
		// 12 m off to the side on a sidewalk/courtyard -> kept.
		expect(isPointOnRoadCarriageway(mask, -0.1063, 51.52865)).toBe(false)
	})

	test("masks forest trees beside a 1-lane secondary_link using its rendered 6.5 m bucket plus curb margin", () => {
		const mask = buildRoadCarriagewayMask(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-73.97, 40.6745],
							[-73.97, 40.675],
						],
					},
					properties: { kind: "major_road", kind_detail: "secondary_link", is_link: true, lanes: 1 },
				},
			],
			40.6748
		)

		// 4.1 m east of centerline at 40.67° N is inside the 6.5 m bucket plus curb and clearance.
		expect(isPointOnRoadCarriageway(mask, -73.97 + 4.85e-5, 40.67475, 1.6)).toBe(true)
		// 9 m east of centerline is clear of the link and curb.
		expect(isPointOnRoadCarriageway(mask, -73.97 + 1.065e-4, 40.67475, 1.6)).toBe(false)
	})

	test("masks tunnel roads and surface rail while keeping underground subway parks clear", () => {
		const mask = buildRoadCarriagewayMask(
			[
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-73.99, 40.72],
							[-73.98, 40.72],
						],
					},
					properties: { kind: "major_road", kind_detail: "primary", is_tunnel: true },
				},
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-73.99, 40.73],
							[-73.98, 40.73],
						],
					},
					properties: { kind: "rail", is_tunnel: true },
				},
				{
					geometry: {
						type: "LineString",
						coordinates: [
							[-73.99, 40.74],
							[-73.98, 40.74],
						],
					},
					properties: { kind: "rail", is_tunnel: false },
				},
			],
			40.73
		)

		expect(isPointOnRoadCarriageway(mask, -73.985, 40.72)).toBe(true)
		expect(isPointOnRoadCarriageway(mask, -73.985, 40.73)).toBe(false)
		expect(isPointOnRoadCarriageway(mask, -73.985, 40.74)).toBe(true)
	})

	test("scatters deterministic forest trees inside forest polygons while excluding water, buildings, and roads", () => {
		// Tile z15/9651/12326 covers Prospect Park (~[-73.9709, 40.6556]..[-73.9600, 40.6639]).
		const forests = indexPolygons([
			{
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[-73.97, 40.656],
							[-73.961, 40.656],
							[-73.961, 40.663],
							[-73.97, 40.663],
							[-73.97, 40.656],
						],
					],
				},
			},
		])

		const water = indexPolygons([
			{
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[-73.966, 40.658],
							[-73.964, 40.658],
							[-73.964, 40.66],
							[-73.966, 40.66],
							[-73.966, 40.658],
						],
					],
				},
			},
		])

		const buildings = indexPolygons([
			{
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[-73.969, 40.6605],
							[-73.9675, 40.6605],
							[-73.9675, 40.662],
							[-73.969, 40.662],
							[-73.969, 40.6605],
						],
					],
				},
			},
		])

		const scattered = scatterForestTreesForTile({
			tx: 9651,
			ty: 12_326,
			zoom: 15,
			forestPolygons: forests,
			waterPolygons: water,
			buildingPolygons: buildings,
			roadMask: buildRoadCarriagewayMask([], 40.66),
			existingTrees: [],
		})

		expect(scattered.length).toBeGreaterThan(800)

		const buildingGrid = buildTilePolygonGrid(buildings, [-73.971, 40.655, -73.96, 40.664], 15)

		for (const tree of scattered) {
			const insideWater = tree.lon > -73.966 && tree.lon < -73.964 && tree.lat > 40.658 && tree.lat < 40.66
			const insideBuilding = tree.lon > -73.969 && tree.lon < -73.9675 && tree.lat > 40.6605 && tree.lat < 40.662
			expect(insideWater).toBe(false)
			expect(insideBuilding).toBe(false)

			const wallDist = nearestPolygonEdgeDistanceMeters(buildingGrid, tree.lon, tree.lat, 15)
			expect(wallDist).toBeGreaterThanOrEqual(tree.crown * 0.5)
		}
	})

	test("suppresses procedural forest scatter inside CHM coverage polygons while keeping uncovered halves", () => {
		const forests = indexPolygons([
			{
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[-73.97, 40.656],
							[-73.961, 40.656],
							[-73.961, 40.663],
							[-73.97, 40.663],
							[-73.97, 40.656],
						],
					],
				},
			},
		])

		// Cover the western half (lon <= -73.9655) with a CHM footprint that has zero explicit trees (e.g., Long Meadow).
		const chmCoverage = indexPolygons([
			{
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[-73.971, 40.655],
							[-73.9655, 40.655],
							[-73.9655, 40.664],
							[-73.971, 40.664],
							[-73.971, 40.655],
						],
					],
				},
			},
		])

		const scattered = scatterForestTreesForTile({
			tx: 9651,
			ty: 12_326,
			zoom: 15,
			forestPolygons: forests,
			waterPolygons: [],
			chmCoveragePolygons: chmCoverage,
			roadMask: buildRoadCarriagewayMask([], 40.66),
			existingTrees: [],
		})

		expect(scattered.length).toBeGreaterThan(200)

		for (const tree of scattered) {
			expect(tree.lon).toBeGreaterThanOrEqual(-73.9655)
		}
	})
})
