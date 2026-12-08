// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-tile building pocket color propagation and 3D ray-vs-prism symbol occlusion
 *   helpers for the WebGL2 vector building layer.
 */

import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"

import { hexRGB } from "../meshes.ts"

const COMMERCIAL_RGBS = GuideMapPalette.buildingCommercial.map(hexRGB)
const DISTRICT_RGBS = GuideMapPalette.buildingDistricts.map(hexRGB)

/**
 * Maximum ground distance in meters for two footprints to be considered adjacent in a city block.
 */
const BLOCK_ADJACENCY_METERS = 4.5

/**
 * Minimum number of commercial-tinted neighbors needed to promote an untagged pocket
 * building into the warm commercial palette on the first propagation pass.
 */
const POCKET_MIN_COMMERCIAL_NEIGHBORS = 2

/**
 * Maximum iterative propagation passes when filling an enclosed pocket of untagged buildings.
 */
const POCKET_PROPAGATION_PASSES = 3

/**
 * Minimum ray parameter along `[camera -> point]` to count a hit strictly in front of the camera.
 */
const MIN_OCCLUSION_T = 0.01

/**
 * Maximum ray parameter along `[camera -> point]` to count a hit strictly before the label point.
 */
const MAX_OCCLUSION_T = 0.99

/**
 * Mercator coordinate scale factor converting `[0, 1]` world coordinates into O(1) local units
 * so 2D ray-wall cross products stay well-conditioned at z15–z20 street zooms.
 */
const MERCATOR_LOCAL_SCALE = 1e6

/**
 * Minimum denominator magnitude (in scaled local coordinates) for 2D segment-ray intersection.
 */
const RAY_EPSILON = 1e-9

type LinearRGB = readonly [number, number, number]

/**
 * Lightweight building metadata used for adjacency pocket filling before mesh extrusion.
 */
export interface BlockColorCandidate {
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
	readonly hasExplicitColor: boolean
	readonly commercialTint: number | null
	readonly districtTint: number | null
	readonly wall: LinearRGB
	readonly roof: LinearRGB
}

/**
 * Extruded 3D building prism stored in Mercator meters relative to tile origin for fast symbol occlusion.
 */
export interface BuildingOcclusionPrism {
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
	readonly baseM: number
	readonly topM: number
	/**
	 * Closed outer footprint ring as interleaved Mercator `[x0, y0, x1, y1, ...]` coordinates in `[0, 1]`.
	 */
	readonly ring: Float64Array
}

function deterministicPaletteIndex(minX: number, minY: number, paletteLen: number): number {
	const hash = Math.abs(Math.imul(Math.round(minX * 17), 374_761_393) ^ Math.imul(Math.round(minY * 17), 668_265_263))

	return hash % paletteLen
}

function chooseLeastUsedIndex(
	neighbors: readonly number[],
	assigned: ReadonlyArray<number | null>,
	paletteLen: number,
	start: number
): number {
	const counts = new Uint16Array(paletteLen)

	for (const n of neighbors) {
		const idx = assigned[n]

		if (idx != null && idx >= 0 && idx < paletteLen) {
			counts[idx] = (counts[idx] ?? 0) + 1
		}
	}

	let best = start
	let bestCount = Infinity

	for (let offset = 0; offset < paletteLen; offset++) {
		const cand = (start + offset) % paletteLen
		const c = counts[cand] ?? 0

		if (c < bestCount) {
			bestCount = c
			best = cand

			if (!c) break
		}
	}

	return best
}

/**
 * Resolves final wall and roof linear RGB colors across a tile's buildings so untagged
 * pockets nestled inside commercial blocks inherit non-colliding warm commercial tints
 * and touching non-commercial structures separate within the architectural stone palette.
 */
export function resolveBlockBuildingColors(
	candidates: readonly BlockColorCandidate[],
	unitMeters: number
): Array<{ readonly wall: LinearRGB; readonly roof: LinearRGB }> {
	const n = candidates.length

	const out: Array<{ readonly wall: LinearRGB; readonly roof: LinearRGB }> = candidates.map((c) => ({
		wall: c.wall,
		roof: c.roof,
	}))

	if (!n || unitMeters <= 0) return out

	const pad = BLOCK_ADJACENCY_METERS / unitMeters
	const adj: number[][] = Array.from({ length: n }, () => [])

	for (let i = 0; i < n; i++) {
		const a = candidates[i]!

		for (let j = i + 1; j < n; j++) {
			const b = candidates[j]!

			if (a.maxX + pad < b.minX || b.maxX + pad < a.minX || a.maxY + pad < b.minY || b.maxY + pad < a.minY) {
				continue
			}

			adj[i]!.push(j)
			adj[j]!.push(i)
		}
	}

	const commercialIdx: Array<number | null> = candidates.map((c) => c.commercialTint)
	const districtIdx: Array<number | null> = candidates.map((c) => c.districtTint)

	// Iteratively absorb untagged pocket buildings flanked by commercial structures.
	for (let pass = 0; pass < POCKET_PROPAGATION_PASSES; pass++) {
		const toPromote: number[] = []

		for (let i = 0; i < n; i++) {
			const c = candidates[i]!

			if (c.hasExplicitColor || commercialIdx[i] != null) continue
			let commercialNeighbors = 0

			for (const j of adj[i]!) {
				if (commercialIdx[j] != null) {
					commercialNeighbors++
				}
			}

			if (commercialNeighbors >= POCKET_MIN_COMMERCIAL_NEIGHBORS) {
				toPromote.push(i)
			}
		}

		if (!toPromote.length) break

		for (const i of toPromote) {
			const c = candidates[i]!
			const start = deterministicPaletteIndex(c.minX, c.minY, COMMERCIAL_RGBS.length)
			const picked = chooseLeastUsedIndex(adj[i]!, commercialIdx, COMMERCIAL_RGBS.length, start)
			commercialIdx[i] = picked
			const rgb = COMMERCIAL_RGBS[picked]!
			out[i] = { wall: rgb, roof: rgb }
		}
	}

	// Separate touching non-commercial buildings that lack explicit tags so blocks never merge into flat white blobs.
	for (let i = 0; i < n; i++) {
		const c = candidates[i]!

		if (c.hasExplicitColor || commercialIdx[i] != null) continue

		const start =
			districtIdx[i] != null
				? districtIdx[i]! % DISTRICT_RGBS.length
				: deterministicPaletteIndex(c.minX, c.minY, DISTRICT_RGBS.length)

		const picked = chooseLeastUsedIndex(adj[i]!, districtIdx, DISTRICT_RGBS.length, start)
		districtIdx[i] = picked
		const rgb = DISTRICT_RGBS[picked]!
		out[i] = { wall: rgb, roof: rgb }
	}

	return out
}

function pointInMercatorRing(px: number, py: number, ring: Float64Array): boolean {
	const count = ring.length / 2
	let inside = false

	for (let i = 0, j = count - 1; i < count; j = i++) {
		const xi = ring[i * 2]!
		const yi = ring[i * 2 + 1]!
		const xj = ring[j * 2]!
		const yj = ring[j * 2 + 1]!

		if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
			inside = !inside
		}
	}

	return inside
}

/**
 * Tests whether a 3D camera ray from `(camX, camY, camAltM)` to a ground-level label at
 * `(targetX, targetY, 0)` strikes any solid extruded building prism before reaching the label.
 *
 * A building whose own footprint contains `(targetX, targetY)` is skipped so a shop or house number
 * stays visible on its own unobstructed building while labels behind taller towers are hidden.
 */
export function isLabelOccludedByBuildings(
	camX: number,
	camY: number,
	camAltM: number,
	targetX: number,
	targetY: number,
	prisms: readonly BuildingOcclusionPrism[]
): boolean {
	if (camAltM <= 0 || !prisms.length) return false

	const segMinX = Math.min(camX, targetX)
	const segMaxX = Math.max(camX, targetX)
	const segMinY = Math.min(camY, targetY)
	const segMaxY = Math.max(camY, targetY)
	const rdx = (targetX - camX) * MERCATOR_LOCAL_SCALE
	const rdy = (targetY - camY) * MERCATOR_LOCAL_SCALE

	for (const prism of prisms) {
		if (prism.maxX < segMinX || prism.minX > segMaxX || prism.maxY < segMinY || prism.minY > segMaxY) {
			continue
		}

		// Do not let a building occlude a POI or address anchored inside its own footprint.
		if (
			targetX >= prism.minX &&
			targetX <= prism.maxX &&
			targetY >= prism.minY &&
			targetY <= prism.maxY &&
			pointInMercatorRing(targetX, targetY, prism.ring)
		) {
			continue
		}

		const ring = prism.ring
		const verts = ring.length / 2

		for (let i = 0; i < verts; i++) {
			const j = (i + 1) % verts
			const ax = (ring[i * 2]! - camX) * MERCATOR_LOCAL_SCALE
			const ay = (ring[i * 2 + 1]! - camY) * MERCATOR_LOCAL_SCALE
			const edx = (ring[j * 2]! - ring[i * 2]!) * MERCATOR_LOCAL_SCALE
			const edy = (ring[j * 2 + 1]! - ring[i * 2 + 1]!) * MERCATOR_LOCAL_SCALE
			const denom = rdx * edy - rdy * edx

			if (Math.abs(denom) < RAY_EPSILON) continue

			const t = (ax * edy - ay * edx) / denom
			const u = (ax * rdy - ay * rdx) / denom

			if (t > MIN_OCCLUSION_T && t < MAX_OCCLUSION_T && u >= 0 && u <= 1) {
				const rayZ = camAltM * (1 - t)

				if (rayZ >= prism.baseM && rayZ <= prism.topM) {
					return true
				}
			}
		}
	}

	return false
}
