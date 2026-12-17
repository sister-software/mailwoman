// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Distance-based quadtree tier selection for multi-zoom `MWB2` compact building archives.
 *
 * Partitions visible frustum tiles across `z12`, `z13`, and `z14` without parent/child overlap.
 * Culls tiles past the pitched horizon and degrades to `z14` when coarse tiers are absent.
 */

import { smoothstep } from "@mailwoman/core/math/numeric"
import { mercatorMetersPerUnitAtY } from "@mailwoman/spatial/projection/web-mercator"

import { TILE_ZOOM } from "./decode.ts"

/**
 * Lowest map zoom at which compact buildings begin rising and dissolving in.
 */
export const COMPACT_MIN_ZOOM = 11

/**
 * Zoom of the skyline coarse `MWB2` tier.
 */
export const COARSE_SKYLINE_ZOOM = 12

const COARSE_MID_ZOOM = 13

/**
 * Zoom of the full-detail foreground `MWB2` tier.
 */
export const DETAIL_TILE_ZOOM = TILE_ZOOM

/**
 * Zoom below which `coveringTiles` queries the `z12` grid directly instead of subdividing `z14`.
 */
export const COARSE_COVERING_SPLIT_ZOOM = 13.5

const HORIZON_CULL_MAX_ZOOM = 16
const HORIZON_FLAT_END_PITCH = 8
const HORIZON_FULL_PITCH = 28
const HORIZON_BASE_ZOOM = 13
const HORIZON_EXPAND_START_ZOOM = 14.5
const HORIZON_FAR_DISTANCE_METERS = 6500
const HORIZON_MID_DISTANCE_METERS = 4800
const HORIZON_OUTER_DISTANCE_METERS = 14_000
const HORIZON_FLAT_DISTANCE_METERS = 40_000
const HIGH_PITCH_HORIZON_START_DEG = 60
const HIGH_PITCH_HORIZON_FULL_DEG = 75
const HIGH_PITCH_HORIZON_ENTRY_METERS = 18_000
const HIGH_PITCH_HORIZON_NEAR_METERS = 2600
const HIGH_PITCH_HORIZON_FAR_METERS = 4400

const SKYLINE_ONLY_MAX_ZOOM = 12.6
const MID_ONLY_MAX_ZOOM = 13.4
const STREET_DETAIL_ZOOM = 15.5

const MID_RING_Z13_MAX_METERS = 1500
const FOREGROUND_RING_METERS = 1800
const FOREGROUND_RING_STREET_METERS = 3200
const MID_RING_METERS = 3200
const MID_RING_STREET_METERS = 5500

/**
 * Canonical tile tuple returned by MapLibre's `coveringTiles`.
 */
export interface CoveringTileCoord {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly wrap: number
}

interface DrawableCompactTile {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly wrap: number
	readonly key: string
	readonly minDistM: number
	readonly maxDistM: number
}

interface MissingCompactTile {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly key: string
	readonly distM: number
}

interface CompactTierSelectionInput {
	readonly mapZoom: number
	readonly camX: number
	readonly camY: number
	readonly coveringTiles: readonly CoveringTileCoord[]
	readonly horizonDistM: number
	readonly residentKeys: ReadonlySet<string>
	readonly emptyKeys: ReadonlySet<string>
	readonly unavailableZooms: ReadonlySet<number>
}

interface CompactTierSelection {
	readonly draw: DrawableCompactTile[]
	readonly missing: MissingCompactTile[]
}

/**
 * Cache key for an `MWB2` tile at zoom `z`, column `x`, row `y`.
 */
export function compactTileKey(z: number, x: number, y: number): string {
	return `${z}/${x}/${y}`
}

/**
 * Continuous, pitch-aware horizontal draw-distance horizon in meters for pitched views.
 *
 * Returns `0` for flat top-down views (`pitch <= 8°`) and normal-pitch street zooms (`z >= 16`).
 * Mid-zoom horizons expand across `z14.5..16.0`, and pitches above 60° engage a 2.6–4.4 km bound.
 */
export function compactHorizonDistanceMeters(zoom: number, pitch = 45): number {
	if (pitch <= HORIZON_FLAT_END_PITCH) return 0

	let midZoomHorizon = 0

	if (zoom < HORIZON_CULL_MAX_ZOOM) {
		const pitchedBase =
			zoom <= HORIZON_EXPAND_START_ZOOM
				? HORIZON_FAR_DISTANCE_METERS +
					(HORIZON_MID_DISTANCE_METERS - HORIZON_FAR_DISTANCE_METERS) *
						smoothstep(HORIZON_BASE_ZOOM, HORIZON_EXPAND_START_ZOOM, zoom)
				: HORIZON_MID_DISTANCE_METERS +
					(HORIZON_OUTER_DISTANCE_METERS - HORIZON_MID_DISTANCE_METERS) *
						smoothstep(HORIZON_EXPAND_START_ZOOM, HORIZON_CULL_MAX_ZOOM, zoom)

		const pitchWeight = smoothstep(HORIZON_FLAT_END_PITCH, HORIZON_FULL_PITCH, pitch)
		midZoomHorizon = HORIZON_FLAT_DISTANCE_METERS + (pitchedBase - HORIZON_FLAT_DISTANCE_METERS) * pitchWeight
	}

	if (pitch <= HIGH_PITCH_HORIZON_START_DEG) return midZoomHorizon

	const highPitchWeight = smoothstep(HIGH_PITCH_HORIZON_START_DEG, HIGH_PITCH_HORIZON_FULL_DEG, pitch)

	const targetHighPitch =
		HIGH_PITCH_HORIZON_NEAR_METERS +
		(HIGH_PITCH_HORIZON_FAR_METERS - HIGH_PITCH_HORIZON_NEAR_METERS) * smoothstep(18, 15.5, zoom)

	const highPitchHorizon =
		HIGH_PITCH_HORIZON_ENTRY_METERS + (targetHighPitch - HIGH_PITCH_HORIZON_ENTRY_METERS) * highPitchWeight

	return midZoomHorizon > 0 ? Math.min(midZoomHorizon, highPitchHorizon) : highPitchHorizon
}

function tileDistanceRangeMeters(
	z: number,
	x: number,
	y: number,
	wrap: number,
	camX: number,
	camY: number
): [minDistM: number, maxDistM: number] {
	const scale = 2 ** z
	const x0 = (x + wrap * scale) / scale
	const x1 = (x + 1 + wrap * scale) / scale
	const y0 = y / scale
	const y1 = (y + 1) / scale

	const clampedX = Math.max(x0, Math.min(x1, camX))
	const clampedY = Math.max(y0, Math.min(y1, camY))
	const farX = Math.abs(camX - x0) > Math.abs(camX - x1) ? x0 : x1
	const farY = Math.abs(camY - y0) > Math.abs(camY - y1) ? y0 : y1

	const metersPerWorld = mercatorMetersPerUnitAtY(camY)

	return [
		Math.hypot(camX - clampedX, camY - clampedY) * metersPerWorld,
		Math.hypot(camX - farX, camY - farY) * metersPerWorld,
	]
}

function desiredTierZoom(mapZoom: number, minDistM: number, unavailableZooms: ReadonlySet<number>): number {
	let target: number

	if (mapZoom < SKYLINE_ONLY_MAX_ZOOM) {
		target = COARSE_SKYLINE_ZOOM
	} else if (mapZoom < MID_ONLY_MAX_ZOOM) {
		target = minDistM <= MID_RING_Z13_MAX_METERS ? COARSE_MID_ZOOM : COARSE_SKYLINE_ZOOM
	} else {
		const foregroundM = mapZoom >= STREET_DETAIL_ZOOM ? FOREGROUND_RING_STREET_METERS : FOREGROUND_RING_METERS
		const midM = mapZoom >= STREET_DETAIL_ZOOM ? MID_RING_STREET_METERS : MID_RING_METERS

		if (minDistM <= foregroundM) {
			target = DETAIL_TILE_ZOOM
		} else if (minDistM <= midM) {
			target = COARSE_MID_ZOOM
		} else {
			target = COARSE_SKYLINE_ZOOM
		}
	}

	while (target < DETAIL_TILE_ZOOM && unavailableZooms.has(target)) {
		target++
	}

	return target
}

interface TreeNode {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly wrap: number
	readonly children: Map<string, TreeNode>
}

function addCoveringToTree(roots: Map<string, TreeNode>, tile: CoveringTileCoord): void {
	if (tile.z < COARSE_SKYLINE_ZOOM || tile.z > DETAIL_TILE_ZOOM) return

	const shift12 = tile.z - COARSE_SKYLINE_ZOOM
	const x12 = tile.x >> shift12
	const y12 = tile.y >> shift12
	const rootKey = `${x12}/${y12}/${tile.wrap}`
	let node12 = roots.get(rootKey)

	if (!node12) {
		node12 = { z: COARSE_SKYLINE_ZOOM, x: x12, y: y12, wrap: tile.wrap, children: new Map() }
		roots.set(rootKey, node12)
	}

	if (tile.z === COARSE_SKYLINE_ZOOM) return

	const shift13 = tile.z - COARSE_MID_ZOOM
	const x13 = tile.x >> shift13
	const y13 = tile.y >> shift13
	const midKey = `${x13}/${y13}/${tile.wrap}`
	let node13 = node12.children.get(midKey)

	if (!node13) {
		node13 = { z: COARSE_MID_ZOOM, x: x13, y: y13, wrap: tile.wrap, children: new Map() }
		node12.children.set(midKey, node13)
	}

	if (tile.z === COARSE_MID_ZOOM) return

	const leafKey = `${tile.x}/${tile.y}/${tile.wrap}`

	if (!node13.children.has(leafKey)) {
		node13.children.set(leafKey, { z: DETAIL_TILE_ZOOM, x: tile.x, y: tile.y, wrap: tile.wrap, children: new Map() })
	}
}

function childNodesOf(node: TreeNode): TreeNode[] {
	if (node.children.size) return [...node.children.values()]

	if (node.z >= DETAIL_TILE_ZOOM) return []

	const nextZ = node.z + 1
	const out: TreeNode[] = []

	for (let dy = 0; dy < 2; dy++) {
		for (let dx = 0; dx < 2; dx++) {
			out.push({ z: nextZ, x: node.x * 2 + dx, y: node.y * 2 + dy, wrap: node.wrap, children: new Map() })
		}
	}

	return out
}

/**
 * Selects the non-overlapping set of resident `MWB2` tiles to draw and missing tiles to fetch.
 */
export function selectCompactBuildingTiles(input: CompactTierSelectionInput): CompactTierSelection {
	const { mapZoom, camX, camY, coveringTiles, horizonDistM, residentKeys, emptyKeys, unavailableZooms } = input

	if (mapZoom < COMPACT_MIN_ZOOM || !coveringTiles.length) {
		return { draw: [], missing: [] }
	}

	const roots = new Map<string, TreeNode>()

	for (const tile of coveringTiles) {
		addCoveringToTree(roots, tile)
	}

	const draw: DrawableCompactTile[] = []
	const missingMap = new Map<string, MissingCompactTile>()

	const queueMissing = (node: TreeNode, distM: number) => {
		const key = compactTileKey(node.z, node.x, node.y)

		if (emptyKeys.has(key) || residentKeys.has(key)) return

		const existing = missingMap.get(key)

		if (!existing || distM < existing.distM) {
			missingMap.set(key, { z: node.z, x: node.x, y: node.y, key, distM })
		}
	}

	/**
	 * Walks a quadtree node and returns whether any tile inside its subtree was drawn.
	 */
	const visit = (node: TreeNode): boolean => {
		const [minDistM, maxDistM] = tileDistanceRangeMeters(node.z, node.x, node.y, node.wrap, camX, camY)

		if (horizonDistM > 0 && minDistM > horizonDistM) return false

		const key = compactTileKey(node.z, node.x, node.y)
		const desired = desiredTierZoom(mapZoom, minDistM, unavailableZooms)

		if (node.z >= desired || node.z === DETAIL_TILE_ZOOM) {
			if (residentKeys.has(key)) {
				draw.push({ z: node.z, x: node.x, y: node.y, wrap: node.wrap, key, minDistM, maxDistM })

				return true
			}

			queueMissing(node, minDistM)

			// Fall back to already-resident finer children while a coarse tile streams in
			// (for example when panning outward from a recently visited foreground block).
			if (node.z < DETAIL_TILE_ZOOM) {
				const children = childNodesOf(node)
				const drawnBefore = draw.length

				for (const child of children) {
					const childKey = compactTileKey(child.z, child.x, child.y)

					if (!residentKeys.has(childKey)) continue
					const [cMin, cMax] = tileDistanceRangeMeters(child.z, child.x, child.y, child.wrap, camX, camY)

					if (horizonDistM > 0 && cMin > horizonDistM) continue

					draw.push({
						z: child.z,
						x: child.x,
						y: child.y,
						wrap: child.wrap,
						key: childKey,
						minDistM: cMin,
						maxDistM: cMax,
					})
				}

				if (draw.length > drawnBefore) return true
			}

			return false
		}

		const children = childNodesOf(node)
		const drawnBefore = draw.length
		let childDrew = false
		let allChildrenReady = true

		for (const child of children) {
			if (visit(child)) {
				childDrew = true
			} else {
				const childKey = compactTileKey(child.z, child.x, child.y)
				const [cMin] = tileDistanceRangeMeters(child.z, child.x, child.y, child.wrap, camX, camY)
				const cCulled = horizonDistM > 0 && cMin > horizonDistM

				if (!cCulled && !emptyKeys.has(childKey)) {
					allChildrenReady = false
				}
			}
		}

		// Keep the resident coarse ancestor drawn until every in-horizon non-empty child is ready
		// so partial uploads never blank out the remaining quadrants.
		if (!allChildrenReady && residentKeys.has(key)) {
			draw.length = drawnBefore
			draw.push({ z: node.z, x: node.x, y: node.y, wrap: node.wrap, key, minDistM, maxDistM })

			return true
		}

		return childDrew
	}

	for (const root of roots.values()) {
		visit(root)
	}

	draw.sort((a, b) => a.minDistM - b.minDistM)
	const missing = [...missingMap.values()].toSorted((a, b) => a.distM - b.distM)

	return { draw, missing }
}
