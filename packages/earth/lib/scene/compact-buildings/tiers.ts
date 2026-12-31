// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Perspective-frustum quadtree tile selection for multi-zoom `MWB2` building archives.
 *
 * Honors the zoom levels chosen by MapLibre's `coveringTiles` across `z12`, `z13`, and `z14`.
 * Substitutes resident ancestors or descendants during loads without parent/child overlap.
 */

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

function drawResidentDescendants(
	node: TreeNode,
	camX: number,
	camY: number,
	horizonDistM: number,
	residentKeys: ReadonlySet<string>,
	draw: DrawableCompactTile[]
): boolean {
	if (node.z >= DETAIL_TILE_ZOOM) return false

	let drew = false

	for (const child of childNodesOf(node)) {
		const [cMin, cMax] = tileDistanceRangeMeters(child.z, child.x, child.y, child.wrap, camX, camY)

		if (horizonDistM > 0 && cMin > horizonDistM) continue
		const childKey = compactTileKey(child.z, child.x, child.y)

		if (residentKeys.has(childKey)) {
			draw.push({
				z: child.z,
				x: child.x,
				y: child.y,
				wrap: child.wrap,
				key: childKey,
				minDistM: cMin,
				maxDistM: cMax,
			})

			drew = true
		} else if (drawResidentDescendants(child, camX, camY, horizonDistM, residentKeys, draw)) {
			drew = true
		}
	}

	return drew
}

interface VisitResult {
	readonly drew: boolean
	readonly ready: boolean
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

	const visit = (node: TreeNode): VisitResult => {
		const [minDistM, maxDistM] = tileDistanceRangeMeters(node.z, node.x, node.y, node.wrap, camX, camY)

		if (horizonDistM > 0 && minDistM > horizonDistM) {
			return { drew: false, ready: true }
		}

		const key = compactTileKey(node.z, node.x, node.y)
		const mustSubdivide = node.children.size > 0 || (node.z < DETAIL_TILE_ZOOM && unavailableZooms.has(node.z))

		if (!mustSubdivide || node.z === DETAIL_TILE_ZOOM) {
			if (residentKeys.has(key)) {
				draw.push({ z: node.z, x: node.x, y: node.y, wrap: node.wrap, key, minDistM, maxDistM })

				return { drew: true, ready: true }
			}

			if (emptyKeys.has(key)) {
				return { drew: false, ready: true }
			}

			queueMissing(node, minDistM)

			// Fall back to already-resident finer descendants while a coarser tile streams in
			// (for example when zooming out from a recently visited foreground block).
			const fallbackDrew = drawResidentDescendants(node, camX, camY, horizonDistM, residentKeys, draw)

			return { drew: fallbackDrew, ready: false }
		}

		const children = childNodesOf(node)
		const drawnBefore = draw.length
		let anyDrew = false
		let allReady = true

		for (const child of children) {
			const childResult = visit(child)

			if (childResult.drew) {
				anyDrew = true
			}

			if (!childResult.ready) {
				allReady = false
			}
		}

		// Keep the resident coarse ancestor drawn until every in-horizon non-empty descendant
		// is ready so partial uploads never blank out the remaining quadrants.
		if (!allReady && residentKeys.has(key)) {
			draw.length = drawnBefore
			draw.push({ z: node.z, x: node.x, y: node.y, wrap: node.wrap, key, minDistM, maxDistM })

			return { drew: true, ready: true }
		}

		return { drew: anyDrew, ready: allReady }
	}

	for (const root of roots.values()) {
		visit(root)
	}

	draw.sort((a, b) => a.minDistM - b.minDistM)
	const missing = [...missingMap.values()].toSorted((a, b) => a.distM - b.distM)

	return { draw, missing }
}
