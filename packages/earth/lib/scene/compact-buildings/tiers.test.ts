// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	COARSE_SKYLINE_ZOOM,
	compactTileKey,
	DETAIL_TILE_ZOOM,
	selectCompactBuildingTiles,
} from "#scene/compact-buildings/tiers"
import { mercatorWorld } from "#scene/mercator-world"

const COARSE_MID_ZOOM = 13

const MANHATTAN_CAM = mercatorWorld(-74.006, 40.713)

function tileAtZoom(camX: number, camY: number, z: number): [number, number] {
	const scale = 2 ** z

	return [Math.floor(camX * scale), Math.floor(camY * scale)]
}

describe("compact-buildings perspective quadtree selection", () => {
	test("subdivides unavailable coarse tiers to z14", () => {
		const [camX, camY] = MANHATTAN_CAM
		const [cx12, cy12] = tileAtZoom(camX, camY, COARSE_SKYLINE_ZOOM)

		const degraded = selectCompactBuildingTiles({
			mapZoom: 12.2,
			camX,
			camY,
			coveringTiles: [{ z: COARSE_SKYLINE_ZOOM, x: cx12, y: cy12, wrap: 0 }],
			horizonDistM: 0,
			residentKeys: new Set(),
			emptyKeys: new Set(),
			unavailableZooms: new Set([COARSE_SKYLINE_ZOOM, COARSE_MID_ZOOM]),
		})

		expect(degraded.missing).toHaveLength(16)
		expect(degraded.missing.every((tile) => tile.z === DETAIL_TILE_ZOOM)).toBe(true)
	})

	test("honors mixed z14/z13/z12 perspective covering tiles without overlap and culls past horizon", () => {
		const [camX, camY] = MANHATTAN_CAM
		const [cx14, cy14] = tileAtZoom(camX, camY, DETAIL_TILE_ZOOM)
		const [cx13, cy13] = [cx14 >> 1, cy14 >> 1]
		const [cx12, cy12] = [cx14 >> 2, cy14 >> 2]

		const covering = [
			// Foreground z14 tiles around the camera.
			{ z: DETAIL_TILE_ZOOM, x: cx14, y: cy14, wrap: 0 },
			{ z: DETAIL_TILE_ZOOM, x: cx14 ^ 1, y: cy14, wrap: 0 },
			// Adjacent mid-distance z13 tiles.
			{ z: COARSE_MID_ZOOM, x: cx13 + 1, y: cy13, wrap: 0 },
			{ z: COARSE_MID_ZOOM, x: cx13, y: cy13 - 1, wrap: 0 },
			// Far skyline z12 tiles disjoint from the foreground/mid parents, including one past horizon.
			{ z: COARSE_SKYLINE_ZOOM, x: cx12, y: cy12 + 1, wrap: 0 },
			{ z: COARSE_SKYLINE_ZOOM, x: cx12 + 6, y: cy12, wrap: 0 },
		]

		const horizonDistM = 12_000

		const firstPass = selectCompactBuildingTiles({
			mapZoom: 13.8,
			camX,
			camY,
			coveringTiles: covering,
			horizonDistM,
			residentKeys: new Set(),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(firstPass.draw).toHaveLength(0)

		const missingZooms = new Set(firstPass.missing.map((tile) => tile.z))
		expect(missingZooms.has(DETAIL_TILE_ZOOM)).toBe(true)
		expect(missingZooms.has(COARSE_MID_ZOOM)).toBe(true)
		expect(missingZooms.has(COARSE_SKYLINE_ZOOM)).toBe(true)

		// The far tile beyond 12 km is culled from requests.
		expect(firstPass.missing.some((tile) => tile.key === compactTileKey(COARSE_SKYLINE_ZOOM, cx12 + 6, cy12))).toBe(
			false
		)

		// Missing queue sorts nearest-first.
		for (let i = 1; i < firstPass.missing.length; i++) {
			expect(firstPass.missing[i]!.distM).toBeGreaterThanOrEqual(firstPass.missing[i - 1]!.distM)
		}

		// Once every requested tile is resident, every tile draws with zero z14 leaf overlap and zero beyond horizon.
		const resident = new Set(firstPass.missing.map((tile) => tile.key))

		const secondPass = selectCompactBuildingTiles({
			mapZoom: 13.8,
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

	test("uses resident coarse ancestor as placeholder while finer children fetch and keeps resident finer descendants when zooming out", () => {
		const [camX, camY] = MANHATTAN_CAM
		const [cx14, cy14] = tileAtZoom(camX, camY, DETAIL_TILE_ZOOM)
		const px13 = cx14 >> 1
		const py13 = cy14 >> 1
		const px12 = cx14 >> 2
		const py12 = cy14 >> 2
		const parent13Key = compactTileKey(COARSE_MID_ZOOM, px13, py13)
		const parent12Key = compactTileKey(COARSE_SKYLINE_ZOOM, px12, py12)
		const leafKey = compactTileKey(DETAIL_TILE_ZOOM, cx14, cy14)
		const siblingLeafKey = compactTileKey(DETAIL_TILE_ZOOM, cx14 ^ 1, cy14)

		// Resident z13 covers loading z14 children without blanking any quadrant.
		const zoomingIn = selectCompactBuildingTiles({
			mapZoom: 14.5,
			camX,
			camY,
			coveringTiles: [
				{ z: DETAIL_TILE_ZOOM, x: cx14, y: cy14, wrap: 0 },
				{ z: DETAIL_TILE_ZOOM, x: cx14 ^ 1, y: cy14, wrap: 0 },
			],
			horizonDistM: 0,
			residentKeys: new Set([parent13Key, leafKey]),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(zoomingIn.draw.map((tile) => tile.key)).toEqual([parent13Key])
		expect(zoomingIn.missing.map((tile) => tile.key)).toEqual([siblingLeafKey])

		// When z13 is absent, resident z12 covers partial z14 loads so no quadrant blanks out.
		const zoomingInFrom12 = selectCompactBuildingTiles({
			mapZoom: 14.5,
			camX,
			camY,
			coveringTiles: [
				{ z: DETAIL_TILE_ZOOM, x: cx14, y: cy14, wrap: 0 },
				{ z: DETAIL_TILE_ZOOM, x: cx14 ^ 1, y: cy14, wrap: 0 },
			],
			horizonDistM: 0,
			residentKeys: new Set([parent12Key, leafKey]),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(zoomingInFrom12.draw.map((tile) => tile.key)).toEqual([parent12Key])
		expect(zoomingInFrom12.missing.map((tile) => tile.key)).toEqual([siblingLeafKey])

		// When zooming out to z12 while z12 is fetching, resident z14 descendants remain drawn.
		const zoomingOut = selectCompactBuildingTiles({
			mapZoom: 11.8,
			camX,
			camY,
			coveringTiles: [{ z: COARSE_SKYLINE_ZOOM, x: px12, y: py12, wrap: 0 }],
			horizonDistM: 0,
			residentKeys: new Set([leafKey]),
			emptyKeys: new Set(),
			unavailableZooms: new Set(),
		})

		expect(zoomingOut.draw.map((tile) => tile.key)).toEqual([leafKey])
		expect(zoomingOut.missing.map((tile) => tile.key)).toEqual([parent12Key])
	})
})
