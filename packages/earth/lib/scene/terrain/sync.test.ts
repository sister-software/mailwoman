// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { HillshadeTileSetID, TerrainTileSetID } from "@mailwoman/cartographer/base/terrain"
import { describe, expect, test, vi } from "vitest"

import {
	handleHillshadeTileLoaded,
	type MapLibreTileLike,
	sanitizeLoadedDEMTiles,
	sanitizeTerrainTileAndNeighbors,
	updateActiveTerrainExaggeration,
} from "#scene/terrain/sync"

type TestTileID = NonNullable<MapLibreTileLike["tileID"]>

class FakeInViewTiles {
	readonly _tiles: Record<string, MapLibreTileLike>

	constructor(tiles: Record<string, MapLibreTileLike>) {
		this._tiles = tiles
	}

	getTileById(id: string): MapLibreTileLike | undefined {
		// Mirror MapLibre's InViewTiles.getTileById reading `this._tiles`.
		return this._tiles[id]
	}

	getAllTiles(): MapLibreTileLike[] {
		return Object.values(this._tiles)
	}
}

class FakeTerrainTileManager {
	readonly _tiles: Record<string, TestTileID> = {}
	readonly released: TestTileID[] = []

	releaseRTT(tileID: TestTileID): void {
		// Mirror MapLibre's TerrainTileManager.releaseRTT reading `this._tiles`.
		void this._tiles
		this.released.push(tileID)
	}
}

function packElevation(meters: number): [number, number, number, number] {
	const shifted = Math.max(0, Math.min(65_535.996, meters + 32_768))
	const r = Math.floor(shifted / 256)
	const rem = shifted - r * 256
	const g = Math.floor(rem)
	const b = Math.min(255, Math.round((rem - g) * 256))

	return [r, g, b, 255]
}

function buildDEM(dim: number, elevationAt: (x: number, y: number) => number) {
	const pad = 2
	const stride = dim + pad * 2
	const bytes = new Uint8Array(stride * stride * 4)
	let min = Number.POSITIVE_INFINITY
	let max = Number.NEGATIVE_INFINITY

	for (let sy = 0; sy < stride; sy += 1) {
		const y = Math.max(0, Math.min(dim - 1, sy - pad))

		for (let sx = 0; sx < stride; sx += 1) {
			const x = Math.max(0, Math.min(dim - 1, sx - pad))
			const ele = elevationAt(x, y)

			if (sy >= pad && sy < pad + dim && sx >= pad && sx < pad + dim) {
				if (ele < min) {
					min = ele
				}

				if (ele > max) {
					max = ele
				}
			}

			const [r, g, b, a] = packElevation(ele)
			const offset = (sy * stride + sx) * 4
			bytes[offset] = r
			bytes[offset + 1] = g
			bytes[offset + 2] = b
			bytes[offset + 3] = a
		}
	}

	return {
		data: new Uint32Array(bytes.buffer),
		dim,
		stride,
		min,
		max,
	}
}

function makeFakeMap(internals: Record<string, unknown>) {
	const triggerRepaint = vi.fn()

	return {
		...internals,
		triggerRepaint,
	}
}

describe("handleHillshadeTileLoaded", () => {
	test("invokes InViewTiles.getTileById and TerrainTileManager.releaseRTT with bound receivers", () => {
		const neighborID: TestTileID = { canonical: { z: 12, x: 657, y: 1451 } }
		const alreadyPreparedID: TestTileID = { canonical: { z: 12, x: 656, y: 1452 } }

		const neighborTile: MapLibreTileLike = {
			tileID: neighborID,
			needsHillshadePrepare: true,
		}

		const alreadyPreparedTile: MapLibreTileLike = {
			tileID: alreadyPreparedID,
			needsHillshadePrepare: false,
		}

		const inView = new FakeInViewTiles({
			"neighbor-backfilled": neighborTile,
			"neighbor-already-prepared": alreadyPreparedTile,
		})

		const terrainTileManager = new FakeTerrainTileManager()

		const map = makeFakeMap({
			terrain: {
				exaggeration: 1.2,
				tileManager: terrainTileManager,
			},
			style: {
				tileManagers: {
					[HillshadeTileSetID]: { _inViewTiles: inView },
				},
			},
		})

		const arrivingTile: MapLibreTileLike = {
			tileID: { canonical: { z: 12, x: 657, y: 1452 } },
			neighboringTiles: {
				"neighbor-backfilled": { backfilled: true },
				"neighbor-already-prepared": { backfilled: true },
				"neighbor-not-loaded": { backfilled: false },
			},
		}

		expect(() => handleHillshadeTileLoaded(map, arrivingTile)).not.toThrow()
		expect(terrainTileManager.released).toEqual([neighborID])
		expect(map.triggerRepaint).toHaveBeenCalledTimes(1)
	})

	test("despikes an arriving hillshade tile without clamping negative ocean bathymetry", () => {
		const terrainTileManager = new FakeTerrainTileManager()
		const tileID: TestTileID = { canonical: { z: 10, x: 164, y: 363 } }

		const dem = buildDEM(256, (x, y) => {
			if (x === 10 && y === 10) return 3087

			return -200
		})

		const map = makeFakeMap({
			terrain: {
				exaggeration: 1.2,
				tileManager: terrainTileManager,
			},
			style: {
				tileManagers: {
					[HillshadeTileSetID]: { _inViewTiles: new FakeInViewTiles({}) },
				},
			},
		})

		const arrivingTile: MapLibreTileLike = {
			tileID,
			dem,
			needsHillshadePrepare: false,
		}

		handleHillshadeTileLoaded(map, arrivingTile)

		expect(arrivingTile.needsHillshadePrepare).toBe(true)
		expect(dem.min).toBeCloseTo(-200, 0)
		expect(dem.max).toBeCloseTo(-200, 0)
		expect(terrainTileManager.released).toEqual([tileID])
	})
})

describe("sanitizeTerrainTileAndNeighbors", () => {
	test("despikes inland sinkholes before clamping sea level so West Virginia pits heal instead of clamping to zero", () => {
		const resetElevationCache = vi.fn()
		const markTerrainDepthDirty = vi.fn()
		const dem = buildDEM(256, (x, y) => (x === 10 && y === 10 ? -836 : 504))

		const tile: MapLibreTileLike = {
			tileID: { canonical: { z: 9, x: 140, y: 197 } },
			dem,
			needsTerrainPrepare: false,
		}

		const map = makeFakeMap({
			terrain: {
				exaggeration: 1.2,
				resetElevationCache,
			},
			painter: { markTerrainDepthDirty },
			style: {
				tileManagers: {
					[TerrainTileSetID]: { _inViewTiles: new FakeInViewTiles({}) },
				},
			},
		})

		sanitizeTerrainTileAndNeighbors(map, tile)

		expect(tile.needsTerrainPrepare).toBe(true)
		expect(dem.min).toBeCloseTo(504, 0)
		expect(dem.max).toBeCloseTo(504, 0)
		expect(resetElevationCache).toHaveBeenCalledTimes(1)
		expect(markTerrainDepthDirty).toHaveBeenCalledTimes(1)
		expect(map.triggerRepaint).toHaveBeenCalledTimes(1)
	})
})

describe("sanitizeLoadedDEMTiles", () => {
	test("sanitizes both loaded terrain and hillshade tiles on mount", () => {
		const terrainDem = buildDEM(256, (x, y) => (x === 10 && y === 10 ? 3087 : 760))
		const hillshadeDem = buildDEM(256, (x, y) => (x === 10 && y === 10 ? 3087 : 760))

		const terrainTile: MapLibreTileLike = {
			tileID: { canonical: { z: 10, x: 164, y: 363 } },
			dem: terrainDem,
		}

		const hillshadeTile: MapLibreTileLike = {
			tileID: { canonical: { z: 10, x: 164, y: 363 } },
			dem: hillshadeDem,
		}

		const terrainTileManager = new FakeTerrainTileManager()
		const resetElevationCache = vi.fn()

		const map = makeFakeMap({
			terrain: {
				exaggeration: 1.2,
				resetElevationCache,
				tileManager: terrainTileManager,
			},
			style: {
				tileManagers: {
					[TerrainTileSetID]: { _inViewTiles: new FakeInViewTiles({ t: terrainTile }) },
					[HillshadeTileSetID]: { _inViewTiles: new FakeInViewTiles({ h: hillshadeTile }) },
				},
			},
		})

		sanitizeLoadedDEMTiles(map)

		expect(terrainTile.needsTerrainPrepare).toBe(true)
		expect(hillshadeTile.needsHillshadePrepare).toBe(true)
		expect(terrainDem.max).toBeCloseTo(760, 0)
		expect(hillshadeDem.max).toBeCloseTo(760, 0)
		expect(terrainTileManager.released).toEqual([hillshadeTile.tileID])
		expect(resetElevationCache).toHaveBeenCalledTimes(1)
		expect(map.triggerRepaint).toHaveBeenCalledTimes(1)
	})
})

describe("updateActiveTerrainExaggeration", () => {
	test("synchronizes GPU uniform, CPU coverage exaggeration, and elevation cache immediately", () => {
		const resetElevationCache = vi.fn()
		const markTerrainDepthDirty = vi.fn()

		const terrain = {
			exaggeration: 0.01,
			options: { exaggeration: 0.01 },
			coverage: { exaggeration: 0.01 },
			resetElevationCache,
		}

		const map = makeFakeMap({
			terrain,
			painter: { markTerrainDepthDirty },
		})

		expect(updateActiveTerrainExaggeration(map, 1.15)).toBe(true)
		expect(terrain.exaggeration).toBe(1.15)
		expect(terrain.options.exaggeration).toBe(1.15)
		expect(terrain.coverage.exaggeration).toBe(1.15)
		expect(resetElevationCache).toHaveBeenCalledTimes(1)
		expect(markTerrainDepthDirty).toHaveBeenCalledTimes(1)
		expect(map.triggerRepaint).toHaveBeenCalledTimes(1)
	})
})
