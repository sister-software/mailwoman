// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanNatureTileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import type { MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, test } from "vitest"

import { FoliageArchetypeID } from "#scene/trees/foliage-pack"
import { scatterHabitatPointsForTile } from "#scene/trees/forest-scatter"
import { buildTilePolygonGrid, indexPolygons } from "#scene/trees/polygon-mask"
import { buildRoadCarriagewayMask } from "#scene/trees/road-mask"
import {
	prepareTreeStageSnapshot,
	stageTreeTile,
	tileNumericKey,
	TREE_TILE_EXTENT,
	TREE_TILE_ZOOM,
} from "#scene/trees/stage"

type StubFeature = Pick<MapGeoJSONFeature, "geometry" | "properties">

function makePolygonFeature(bounds: readonly [number, number, number, number], kind: string): StubFeature {
	const [west, south, east, north] = bounds

	return {
		geometry: {
			type: "Polygon",
			coordinates: [
				[
					[west, south],
					[east, south],
					[east, north],
					[west, north],
					[west, south],
				],
			],
		},
		properties: { kind },
	}
}

function makeMockMap(params: {
	readonly centerLat: number
	readonly natureLandcover?: readonly StubFeature[]
	readonly streetsLanduse?: readonly StubFeature[]
	readonly baseWater?: readonly StubFeature[]
	readonly buildings?: readonly StubFeature[]
	readonly trees?: readonly StubFeature[]
	readonly hasNatureSource?: boolean
}): Parameters<typeof prepareTreeStageSnapshot>[0] {
	const {
		centerLat,
		natureLandcover = [],
		streetsLanduse = [],
		baseWater = [],
		buildings = [],
		trees = [],
		hasNatureSource = true,
	} = params

	const sources = new Set<string>([MailwomanBaseTileSetID, MailwomanStreetsTileSetID])

	if (hasNatureSource) {
		sources.add(MailwomanNatureTileSetID)
	}

	if (buildings.length) {
		sources.add(MailwomanBuildingsTileSetID)
	}

	if (trees.length) {
		sources.add(MailwomanTreesTileSetID)
	}

	return {
		getCenter: () => ({ lat: centerLat, lng: 0 }),
		getSource: (id: string) => (sources.has(id) ? { id } : undefined),
		querySourceFeatures: (sourceID, options) => {
			if (sourceID === MailwomanNatureTileSetID && options?.sourceLayer === "landcover") {
				return [...natureLandcover]
			}

			if (sourceID === MailwomanBaseTileSetID && options?.sourceLayer === "water") {
				return [...baseWater]
			}

			if (sourceID === MailwomanBuildingsTileSetID && options?.sourceLayer === "buildings") {
				return [...buildings]
			}

			if (sourceID === MailwomanTreesTileSetID && options?.sourceLayer === "trees") {
				const filter = Array.isArray(options.filter) ? options.filter : null

				if (filter?.[0] === "==" && typeof filter[2] === "string") {
					return trees.filter((f) => f.properties["kind"] === filter[2])
				}

				return [...trees]
			}

			if (sourceID === MailwomanStreetsTileSetID && options?.sourceLayer === "landuse") {
				const filter = Array.isArray(options.filter) ? options.filter : null
				const literal = Array.isArray(filter?.[2]) ? (filter[2][1] as string[]) : null

				if (!literal) return [...streetsLanduse]

				return streetsLanduse.filter((f) => literal.includes(String(f.properties["kind"])))
			}

			return []
		},
	}
}

function countStagedTrees(bucket: ReturnType<typeof stageTreeTile>): number {
	if (!bucket) return 0

	let total = 0

	for (const group of bucket.archetypes) {
		total += group.length
	}

	return total
}

describe("stageTreeTile", () => {
	// Mount St. Helens barren volcanic summit tile (z15/5260/11632).
	const mshTx = 5260
	const mshTy = 11_632
	const mshBounds = tileBoundsWGS84(TREE_TILE_ZOOM, mshTx, mshTy)
	const mshKey = tileNumericKey(mshTx, mshTy)

	test("suppresses procedural trees over barren WorldCover terrain even when OSM landuse=forest covers the tile", () => {
		const map = makeMockMap({
			centerLat: 46.1918,
			natureLandcover: [makePolygonFeature(mshBounds, "barren")],
			streetsLanduse: [makePolygonFeature(mshBounds, "forest")],
		})

		const bucket = stageTreeTile(prepareTreeStageSnapshot(map, null), mshKey, mshTx, mshTy)

		expect(countStagedTrees(bucket)).toBe(0)
	})

	test("scatters procedural trees inside WorldCover forest polygons and excludes mapped glaciers and bare rock", () => {
		const [west, south, east, north] = mshBounds
		const midLon = (west + east) * 0.5

		const map = makeMockMap({
			centerLat: 46.1918,
			natureLandcover: [makePolygonFeature(mshBounds, "forest")],
			streetsLanduse: [makePolygonFeature([midLon, south, east, north], "glacier")],
		})

		const bucket = stageTreeTile(prepareTreeStageSnapshot(map, null), mshKey, mshTx, mshTy)
		const total = countStagedTrees(bucket)

		expect(total).toBeGreaterThan(0)

		for (const group of bucket!.archetypes) {
			for (const tree of group) {
				expect(tree.lx).toBeLessThan(TREE_TILE_EXTENT * 0.5)
			}
		}
	})

	test("falls back to OSM landuse forest polygons only when the nature source is absent", () => {
		const map = makeMockMap({
			centerLat: 46.1918,
			hasNatureSource: false,
			streetsLanduse: [makePolygonFeature(mshBounds, "forest")],
		})

		const bucket = stageTreeTile(prepareTreeStageSnapshot(map, null), mshKey, mshTx, mshTy)

		expect(countStagedTrees(bucket)).toBeGreaterThan(20)
	})

	test("zones mangroves into shallow water and tidal banks while routing dry interior to coastal broadleaves", () => {
		// Bahia Honda Key tile (z15/8987/14066, ~1100 m across).
		const bhTx = 8987
		const bhTy = 14_066
		const bhBounds = tileBoundsWGS84(TREE_TILE_ZOOM, bhTx, bhTy)
		const [west, south, east, north] = bhBounds
		const bhKey = tileNumericKey(bhTx, bhTy)
		const shoreLon = west + (east - west) * 0.4
		const streamLon = west + (east - west) * 0.85

		const streamFeature: StubFeature = {
			geometry: {
				type: "LineString",
				coordinates: [
					[streamLon, south + (north - south) * 0.1],
					[streamLon, north - (north - south) * 0.1],
				],
			},
			properties: { kind: "stream" },
		}

		const map = makeMockMap({
			centerLat: 24.6631,
			natureLandcover: [makePolygonFeature(bhBounds, "mangrove")],
			baseWater: [makePolygonFeature([west, south, shoreLon, north], "water"), streamFeature],
		})

		const bucket = stageTreeTile(prepareTreeStageSnapshot(map, null), bhKey, bhTx, bhTy)

		expect(bucket).toBeDefined()

		const mangroves = bucket!.archetypes[FoliageArchetypeID.Mangrove]!

		const inlandBroadleaves = [
			...bucket!.archetypes[FoliageArchetypeID.TropicalBroadleaf]!,
			...bucket!.archetypes[FoliageArchetypeID.RoundedBroadleaf]!,
			...bucket!.archetypes[FoliageArchetypeID.VaseBroadleaf]!,
		]

		const shoreX = TREE_TILE_EXTENT * 0.4
		const streamX = TREE_TILE_EXTENT * 0.85
		const inShallowWater = mangroves.filter((t) => t.lx < shoreX)
		const deepWater = mangroves.filter((t) => t.lx < TREE_TILE_EXTENT * 0.25)
		const alongStream = mangroves.filter((t) => Math.abs(t.lx - streamX) < TREE_TILE_EXTENT * 0.04)

		const midInlandMangroves = mangroves.filter((t) => t.lx > TREE_TILE_EXTENT * 0.5 && t.lx < TREE_TILE_EXTENT * 0.75)

		const midInlandBroadleaves = inlandBroadleaves.filter(
			(t) => t.lx > TREE_TILE_EXTENT * 0.5 && t.lx < TREE_TILE_EXTENT * 0.75
		)

		expect(inShallowWater.length).toBeGreaterThan(10)
		expect(deepWater).toHaveLength(0)
		expect(alongStream.length).toBeGreaterThan(10)
		expect(midInlandMangroves).toHaveLength(0)
		expect(midInlandBroadleaves.length).toBeGreaterThan(50)
	})

	test("synthesizes sub-canopy companions only for CHM forest trees and keeps understory ferns out of clearings", () => {
		const [west, south, east, north] = mshBounds
		const midLon = (west + east) * 0.5
		const forestTreeLon = west + (east - west) * 0.25
		const forestTreeLat = south + (north - south) * 0.5
		const urbanTreeLon = west + (east - west) * 0.75
		const urbanTreeLat = south + (north - south) * 0.5

		const chmTrees: StubFeature[] = [
			makePolygonFeature(mshBounds, "chm_coverage"),
			{
				geometry: { type: "Point", coordinates: [forestTreeLon, forestTreeLat] },
				properties: { kind: "tree", source: "chm", height: 26, crown_diameter: 15 },
			},
			{
				geometry: { type: "Point", coordinates: [urbanTreeLon, urbanTreeLat] },
				properties: { kind: "tree", source: "chm", height: 26, crown_diameter: 15 },
			},
		]

		// Only the western half is WorldCover forest.
		// The eastern half holds an urban tree outside forest polygons.
		const map = makeMockMap({
			centerLat: 46.1918,
			natureLandcover: [makePolygonFeature([west, south, midLon, north], "forest")],
			trees: chmTrees,
		})

		const bucket = stageTreeTile(prepareTreeStageSnapshot(map, MailwomanTreesTileSetID), mshKey, mshTx, mshTy)
		expect(bucket).toBeDefined()

		const westTrees: number[] = []
		const eastTrees: number[] = []

		for (let id = 0; id < bucket!.archetypes.length; id++) {
			if (id === FoliageArchetypeID.Fern) continue

			for (const tree of bucket!.archetypes[id]!) {
				if (tree.lx < TREE_TILE_EXTENT * 0.5) {
					westTrees.push(tree.height)
				} else {
					eastTrees.push(tree.height)
				}
			}
		}

		// Western forest CHM parent spawns 2–3 shorter companions.
		// Eastern urban CHM tree stays single.
		expect(westTrees.length).toBeGreaterThanOrEqual(3)
		expect(westTrees.filter((h) => h < 26).length).toBeGreaterThanOrEqual(2)
		expect(eastTrees).toHaveLength(1)

		// Any staged ferns inside the CHM-covered forest lie close to the western grove, never in the far empty corner.
		for (const fern of bucket!.archetypes[FoliageArchetypeID.Fern]!) {
			expect(fern.lx).toBeLessThan(TREE_TILE_EXTENT * 0.45)
			expect(Math.abs(fern.ly - TREE_TILE_EXTENT * 0.5)).toBeLessThan(TREE_TILE_EXTENT * 0.2)
		}
	})

	test("samples capped mangrove scatter isotropically across both grid axes without rank-1 lattice rows", () => {
		// Everglades mangrove tile (z15/9007/13998, ~1100 m across, 76×76 cells capped at 1,600 points).
		const tx = 9007
		const ty = 13_998
		const bounds = tileBoundsWGS84(TREE_TILE_ZOOM, tx, ty)
		const [west, south, east, north] = bounds
		const fullTilePolys = indexPolygons([makePolygonFeature(bounds, "mangrove")])
		const habitatGrid = buildTilePolygonGrid(fullTilePolys, bounds)
		const emptyGrid = buildTilePolygonGrid([], bounds)

		const points = scatterHabitatPointsForTile({
			tx,
			ty,
			zoom: TREE_TILE_ZOOM,
			seedSalt: 0x2b_71,
			cellMeters: 13,
			occupancy: 0.94,
			maxPoints: 1600,
			excludeWater: false,
			habitatGrid,
			waterGrid: emptyGrid,
			buildingGrid: emptyGrid,
			pavedGrid: emptyGrid,
			tileRoadMask: buildRoadCarriagewayMask([], (south + north) * 0.5),
		})

		expect(points).toHaveLength(1600)

		// Map points back onto the 76×76 scatter lattice and compare vertical vs horizontal adjacent occupancy.
		// A rank-1 golden stride collapses onto vertical stripes (99.8% vertical, 0% horizontal neighbors).
		const gridSize = 76
		const occupied = new Set<number>()
		const coords: Array<readonly [number, number]> = []

		for (const pt of points) {
			const gx = Math.min(gridSize - 1, Math.floor(((pt.lon - west) / (east - west)) * gridSize))
			const gy = Math.min(gridSize - 1, Math.floor(((pt.lat - south) / (north - south)) * gridSize))
			occupied.add(gy * gridSize + gx)
			coords.push([gx, gy])
		}

		let withVerticalNeighbor = 0
		let withHorizontalNeighbor = 0

		for (const [gx, gy] of coords) {
			if (
				(gy > 0 && occupied.has((gy - 1) * gridSize + gx)) ||
				(gy + 1 < gridSize && occupied.has((gy + 1) * gridSize + gx))
			) {
				withVerticalNeighbor++
			}

			if (
				(gx > 0 && occupied.has(gy * gridSize + (gx - 1))) ||
				(gx + 1 < gridSize && occupied.has(gy * gridSize + (gx + 1)))
			) {
				withHorizontalNeighbor++
			}
		}

		const verticalShare = withVerticalNeighbor / coords.length
		const horizontalShare = withHorizontalNeighbor / coords.length

		expect(verticalShare).toBeGreaterThan(0.3)
		expect(horizontalShare).toBeGreaterThan(0.3)
		expect(Math.abs(verticalShare - horizontalShare)).toBeLessThan(0.12)
	})
})
