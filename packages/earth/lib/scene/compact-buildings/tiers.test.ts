// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	COARSE_SKYLINE_ZOOM,
	compactHorizonDistanceMeters,
	compactTileKey,
	DETAIL_TILE_ZOOM,
	selectCompactBuildingTiles,
} from "#scene/compact-buildings/tiers"
import { mercatorWorld } from "#scene/mercator-world"

const COARSE_MID_ZOOM = 13

const MANHATTAN_CAM = mercatorWorld(-74.006, 40.713)

function z14TileFor(camX: number, camY: number): [number, number] {
	const scale = 2 ** DETAIL_TILE_ZOOM

	return [Math.floor(camX * scale), Math.floor(camY * scale)]
}

describe("compact-buildings distance tier selection", () => {
	test("falls back to z14 when coarse tiers are marked unavailable", () => {
		const [camX, camY] = MANHATTAN_CAM
		const [cx14, cy14] = z14TileFor(camX, camY)

		const degraded = selectCompactBuildingTiles({
			mapZoom: 12.2,
			camX,
			camY,
			coveringTiles: [{ z: DETAIL_TILE_ZOOM, x: cx14, y: cy14, wrap: 0 }],
			horizonDistM: compactHorizonDistanceMeters(12.2),
			residentKeys: new Set(),
			emptyKeys: new Set(),
			unavailableZooms: new Set([COARSE_SKYLINE_ZOOM, COARSE_MID_ZOOM]),
		})

		expect(degraded.missing).toHaveLength(1)
		expect(degraded.missing[0]!.z).toBe(DETAIL_TILE_ZOOM)
	})

	test("partitions foreground z14 and distant z13/z12 tiles without overlap and culls past horizon", () => {
		const [camX, camY] = MANHATTAN_CAM
		const [cx14, cy14] = z14TileFor(camX, camY)

		// Build a 9x9 patch of z14 tiles around Manhattan (~16 km wide).
		const covering = []

		for (let dy = -4; dy <= 4; dy++) {
			for (let dx = -4; dx <= 4; dx++) {
				covering.push({ z: DETAIL_TILE_ZOOM, x: cx14 + dx, y: cy14 + dy, wrap: 0 })
			}
		}

		const horizonDistM = compactHorizonDistanceMeters(14.2)

		const firstPass = selectCompactBuildingTiles({
			mapZoom: 14.2,
			camX,
			camY,
			coveringTiles: covering,
			horizonDistM,
			residentKeys: new Set(),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(firstPass.draw).toHaveLength(0)
		// Foreground tiles request z14 while the mid-distance ring collapses into coarse z13 tiles.
		const missingZooms = new Set(firstPass.missing.map((t) => t.z))
		expect(missingZooms.has(DETAIL_TILE_ZOOM)).toBe(true)
		expect(missingZooms.has(COARSE_MID_ZOOM)).toBe(true)

		// The missing queue sorts nearest-first.
		for (let i = 1; i < firstPass.missing.length; i++) {
			expect(firstPass.missing[i]!.distM).toBeGreaterThanOrEqual(firstPass.missing[i - 1]!.distM)
		}

		// At skyline zoom z12.2, the viewport resolves purely to coarse z12 tiles.
		const skyline = selectCompactBuildingTiles({
			mapZoom: 12.2,
			camX,
			camY,
			coveringTiles: covering,
			horizonDistM: compactHorizonDistanceMeters(12.2),
			residentKeys: new Set(),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(skyline.missing.length).toBeGreaterThan(0)
		expect(skyline.missing.every((t) => t.z === COARSE_SKYLINE_ZOOM)).toBe(true)

		// At overview zoom z13.2 from the center of a z12 tile, the core uses z13 and adjacent z12 tiles stay at z12.
		const midTileX = (Math.floor(camX * 2 ** COARSE_SKYLINE_ZOOM) + 0.5) / 2 ** COARSE_SKYLINE_ZOOM
		const midTileY = (Math.floor(camY * 2 ** COARSE_SKYLINE_ZOOM) + 0.5) / 2 ** COARSE_SKYLINE_ZOOM
		const [mx14, my14] = z14TileFor(midTileX, midTileY)
		const wideCovering = []

		for (let dy = -5; dy <= 5; dy++) {
			for (let dx = -5; dx <= 5; dx++) {
				wideCovering.push({ z: DETAIL_TILE_ZOOM, x: mx14 + dx, y: my14 + dy, wrap: 0 })
			}
		}

		const overview = selectCompactBuildingTiles({
			mapZoom: 13.2,
			camX: midTileX,
			camY: midTileY,
			coveringTiles: wideCovering,
			horizonDistM: compactHorizonDistanceMeters(13.2),
			residentKeys: new Set(),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		const overviewZooms = new Set(overview.missing.map((t) => t.z))
		expect(overviewZooms.has(COARSE_MID_ZOOM)).toBe(true)
		expect(overviewZooms.has(COARSE_SKYLINE_ZOOM)).toBe(true)

		// Once all requested tiles become resident, every tile draws with zero overlap and zero beyond horizon.
		const resident = new Set(firstPass.missing.map((t) => t.key))

		const secondPass = selectCompactBuildingTiles({
			mapZoom: 14.2,
			camX,
			camY,
			coveringTiles: covering,
			horizonDistM,
			residentKeys: resident,
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(secondPass.missing).toHaveLength(0)
		expect(secondPass.draw).toHaveLength(firstPass.missing.length)

		const coveredZ14 = new Set<string>()

		for (const tile of secondPass.draw) {
			expect(tile.minDistM).toBeLessThanOrEqual(horizonDistM)
			const shift = DETAIL_TILE_ZOOM - tile.z
			const span = 1 << shift

			for (let dy = 0; dy < span; dy++) {
				for (let dx = 0; dx < span; dx++) {
					const leafKey = `${(tile.x << shift) + dx}/${(tile.y << shift) + dy}`
					expect(coveredZ14.has(leafKey)).toBe(false)
					coveredZ14.add(leafKey)
				}
			}
		}
	})

	test("uses resident z13 ancestor as placeholder while foreground z14 children fetch", () => {
		const [camX, camY] = MANHATTAN_CAM
		const [cx14, cy14] = z14TileFor(camX, camY)
		const px13 = cx14 >> 1
		const py13 = cy14 >> 1
		const parentKey = compactTileKey(COARSE_MID_ZOOM, px13, py13)

		const selection = selectCompactBuildingTiles({
			mapZoom: 14.5,
			camX,
			camY,
			coveringTiles: [{ z: DETAIL_TILE_ZOOM, x: cx14, y: cy14, wrap: 0 }],
			horizonDistM: 4500,
			residentKeys: new Set([parentKey]),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(selection.draw.map((t) => t.key)).toEqual([parentKey])
		expect(selection.missing.map((t) => t.key)).toEqual([compactTileKey(DETAIL_TILE_ZOOM, cx14, cy14)])
	})

	test("disables horizon fog at flat pitch and avoids step discontinuities across zoom", () => {
		expect(compactHorizonDistanceMeters(11, 0)).toBe(0)
		expect(compactHorizonDistanceMeters(13.5, 5)).toBe(0)
		expect(compactHorizonDistanceMeters(16, 45)).toBe(0)
		expect(compactHorizonDistanceMeters(17.5, 60)).toBe(0)

		// Deep street pitches enable a gentle horizon boundary so 70-80° skyline views stay bounded.
		const highPitch17 = compactHorizonDistanceMeters(17.5, 78)
		expect(highPitch17).toBeGreaterThan(2500)
		expect(highPitch17).toBeLessThan(4600)
		expect(compactHorizonDistanceMeters(17.5, 78)).toBeLessThan(compactHorizonDistanceMeters(17.5, 68))

		// Verify smooth continuity across former step thresholds (13.5, 14.6, 15.2).
		expect(Math.abs(compactHorizonDistanceMeters(13.51, 45) - compactHorizonDistanceMeters(13.49, 45))).toBeLessThan(50)

		expect(Math.abs(compactHorizonDistanceMeters(14.61, 45) - compactHorizonDistanceMeters(14.59, 45))).toBeLessThan(
			120
		)

		expect(Math.abs(compactHorizonDistanceMeters(15.21, 45) - compactHorizonDistanceMeters(15.19, 45))).toBeLessThan(
			350
		)
	})
})
