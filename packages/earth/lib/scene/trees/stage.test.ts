// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	MailwomanBaseTileSetID,
	MailwomanNatureTileSetID,
	MailwomanStreetsTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { tileBoundsWGS84 } from "@mailwoman/cartographer/tiles/coords"
import type { Map as MapLibreMap, MapGeoJSONFeature } from "maplibre-gl"
import { describe, expect, test } from "vitest"

import { stageMissingTreeTiles, tileNumericKey, TREE_TILE_EXTENT, TREE_TILE_ZOOM } from "#scene/trees/stage"

function makePolygonFeature(bounds: readonly [number, number, number, number], kind: string): MapGeoJSONFeature {
	const [west, south, east, north] = bounds

	return {
		type: "Feature",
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
	} as unknown as MapGeoJSONFeature
}

function makeMockMap(params: {
	readonly centerLat: number
	readonly natureLandcover?: readonly MapGeoJSONFeature[]
	readonly streetsLanduse?: readonly MapGeoJSONFeature[]
	readonly hasNatureSource?: boolean
}): MapLibreMap {
	const { centerLat, natureLandcover = [], streetsLanduse = [], hasNatureSource = true } = params

	const sources = new Set<string>([MailwomanBaseTileSetID, MailwomanStreetsTileSetID])

	if (hasNatureSource) {
		sources.add(MailwomanNatureTileSetID)
	}

	return {
		getCenter: () => ({ lat: centerLat, lng: 0 }),
		getSource: (id: string) => (sources.has(id) ? { id } : undefined),
		querySourceFeatures: (
			sourceID: string,
			options?: { sourceLayer?: string; filter?: unknown }
		): MapGeoJSONFeature[] => {
			if (sourceID === MailwomanNatureTileSetID && options?.sourceLayer === "landcover") {
				return [...natureLandcover]
			}

			if (sourceID === MailwomanStreetsTileSetID && options?.sourceLayer === "landuse") {
				const filter = options.filter as unknown[] | undefined
				const literal = Array.isArray(filter?.[2]) ? (filter[2][1] as string[]) : null

				if (!literal) return [...streetsLanduse]

				return streetsLanduse.filter((f) => literal.includes(String(f.properties["kind"])))
			}

			return []
		},
	} as unknown as MapLibreMap
}

function countStagedTrees(result: ReturnType<typeof stageMissingTreeTiles>): number {
	let total = 0

	for (const bucket of result.buckets.values()) {
		for (const group of bucket.archetypes) {
			total += group.length
		}
	}

	return total
}

describe("stageMissingTreeTiles", () => {
	// Mount St. Helens barren volcanic summit tile (z15/5260/11632).
	const mshTx = 5260
	const mshTy = 11_632
	const mshBounds = tileBoundsWGS84(TREE_TILE_ZOOM, mshTx, mshTy)
	const missing = new Map<number, readonly [number, number]>([[tileNumericKey(mshTx, mshTy), [mshTx, mshTy]]])

	test("suppresses procedural trees over barren WorldCover terrain even when OSM landuse=forest covers the tile", () => {
		const map = makeMockMap({
			centerLat: 46.1918,
			natureLandcover: [makePolygonFeature(mshBounds, "barren")],
			streetsLanduse: [makePolygonFeature(mshBounds, "forest")],
		})

		const result = stageMissingTreeTiles(map, null, missing)

		expect(countStagedTrees(result)).toBe(0)
	})

	test("scatters procedural trees inside WorldCover forest polygons and excludes mapped glaciers and bare rock", () => {
		const [west, south, east, north] = mshBounds
		const midLon = (west + east) * 0.5

		const map = makeMockMap({
			centerLat: 46.1918,
			natureLandcover: [makePolygonFeature(mshBounds, "forest")],
			streetsLanduse: [makePolygonFeature([midLon, south, east, north], "glacier")],
		})

		const result = stageMissingTreeTiles(map, null, missing)
		const total = countStagedTrees(result)

		expect(total).toBeGreaterThan(0)

		for (const bucket of result.buckets.values()) {
			for (const group of bucket.archetypes) {
				for (const tree of group) {
					expect(tree.lx).toBeLessThan(TREE_TILE_EXTENT * 0.5)
				}
			}
		}
	})

	test("falls back to OSM landuse forest polygons only when the nature source is absent", () => {
		const map = makeMockMap({
			centerLat: 46.1918,
			hasNatureSource: false,
			streetsLanduse: [makePolygonFeature(mshBounds, "forest")],
		})

		const result = stageMissingTreeTiles(map, null, missing)

		expect(countStagedTrees(result)).toBeGreaterThan(20)
	})
})
