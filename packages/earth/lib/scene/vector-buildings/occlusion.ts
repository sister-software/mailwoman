// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-tile building pocket color propagation, floating-part grounding,
 *   pitch-accordion height scaling, sightline cutoff calculation, and 3D ray-vs-prism
 *   symbol occlusion helpers for the WebGL2 vector building layer.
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

/**
 * Minimum `min_height` in meters above which an unsupported `building_part` with no
 * grounded footprint beneath it is grounded to `0 m` instead of floating midair.
 *
 * Lower overhangs, canopies, and skybridges below this threshold keep their elevated base.
 */
const ORPHAN_PART_MIN_BASE_METERS = 12

/**
 * Vertical gap tolerance in meters when checking whether a lower grounded part
 * supports an upper `building_part`.
 */
const SUPPORT_GAP_TOLERANCE_METERS = 2.5

/**
 * Minimum ray parameter for a foreground building blocking the sightline ray.
 */
const SIGHTLINE_MIN_T = 0.04

/**
 * Maximum ray parameter for a foreground building blocking the sightline ray.
 */
const SIGHTLINE_MAX_T = 0.9

/**
 * Ray clearance margin past the first occluding building so its entire front volume dissolves.
 */
const SIGHTLINE_EXIT_MARGIN = 0.012

/**
 * Ray stop margin before the second building so the next building ahead stays fully solid.
 */
const SIGHTLINE_NEXT_BUILDING_MARGIN = 0.008

const FLAT_BASE_HEIGHT_METERS = 1.8
const FLAT_LOG_SCALE = 0.12
const FLAT_LOG_GAIN = 0.82
const FLAT_MAX_HEIGHT_METERS = 6.2
const GROUND_ELEVATION_EPSILON = 0.001
const PITCH_FLAT_END_DEG = 8
const PITCH_STAGE_ONE_END_DEG = 22
const PITCH_FULL_DEG = 40
const PITCH_STAGE_ONE_WEIGHT = 0.22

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
	/**
	 * Stable feature identifier when available, keeping clipped halves on neighboring
	 * tiles identically colored across z15 tile boundaries.
	 */
	readonly featureKey?: string | null
	/**
	 * True when the footprint touches a z15 tile edge so color resolution avoids
	 * tile-local neighbor differences across the boundary.
	 */
	readonly touchesTileEdge?: boolean
}

/**
 * Extruded 3D building prism stored in Mercator `[0, 1]` coordinates for fast symbol
 * occlusion and first-occluder sightline termination.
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

/**
 * Minimal footprint bounds and elevation range needed to ground orphaned floating `building_part`s.
 */
interface GroundableBuildingPart {
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
	baseM: number
	readonly topM: number
}

function smoothstep01(value: number, edge0: number, edge1: number): number {
	const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)))

	return t * t * (3 - 2 * t)
}

/**
 * Returns the two-stage accordion expansion factor in `[0, 1]` for a camera pitch in degrees.
 *
 * Below 8° buildings remain compacted into low architectural relief shorter than street trees.
 * Between 8° and 22° they rise gently, and by 40° they reach full real-world height.
 */
export function pitchAccordionFactor(pitchDegrees: number): number {
	if (pitchDegrees <= PITCH_FLAT_END_DEG) return 0

	if (pitchDegrees >= PITCH_FULL_DEG) return 1

	if (pitchDegrees <= PITCH_STAGE_ONE_END_DEG) {
		return PITCH_STAGE_ONE_WEIGHT * smoothstep01(pitchDegrees, PITCH_FLAT_END_DEG, PITCH_STAGE_ONE_END_DEG)
	}

	return (
		PITCH_STAGE_ONE_WEIGHT +
		(1 - PITCH_STAGE_ONE_WEIGHT) * smoothstep01(pitchDegrees, PITCH_STAGE_ONE_END_DEG, PITCH_FULL_DEG)
	)
}

/**
 * Maps an architectural elevation `zMeters` through the same pitch-accordion curve used by the
 * WebGL2 building vertex shader, preserving `building_part` relief above its base at flat pitch.
 */
function accordionBuildingHeight(zMeters: number, pitchExpand: number): number {
	if (zMeters <= GROUND_ELEVATION_EPSILON) return 0

	const flatAlt = Math.min(
		FLAT_MAX_HEIGHT_METERS,
		FLAT_BASE_HEIGHT_METERS + Math.log2(1 + zMeters * FLAT_LOG_SCALE) * FLAT_LOG_GAIN
	)

	return flatAlt + (zMeters - flatAlt) * pitchExpand
}

/**
 * Grounds orphaned high-altitude `building_part` features whose lower base was omitted in OSM
 * or tile generation so upper tower shafts extend to the ground rather than floating midair.
 *
 * Parts stacked atop an overlapping grounded base (or atop a newly grounded lower shaft)
 * keep their elevated `baseM` intact.
 */
export function groundUnsupportedBuildingParts(parts: readonly GroundableBuildingPart[]): void {
	if (!parts.length) return

	const order = parts.map((_, idx) => idx).toSorted((a, b) => parts[a]!.baseM - parts[b]!.baseM)
	const grounded: GroundableBuildingPart[] = []

	for (const idx of order) {
		const item = parts[idx]!

		if (item.baseM <= 0) {
			grounded.push(item)

			continue
		}

		let supported = false

		for (const lower of grounded) {
			if (lower.topM + SUPPORT_GAP_TOLERANCE_METERS < item.baseM) continue

			if (lower.maxX < item.minX || item.maxX < lower.minX || lower.maxY < item.minY || item.maxY < lower.minY) {
				continue
			}

			supported = true

			break
		}

		if (!supported && item.baseM >= ORPHAN_PART_MIN_BASE_METERS) {
			item.baseM = 0
			grounded.push(item)
		} else if (supported) {
			grounded.push(item)
		}
	}
}

function hashString(text: string): number {
	let h = 2_166_136_261

	for (let i = 0; i < text.length; i++) {
		h ^= text.codePointAt(i) ?? 0
		h = Math.imul(h, 16_777_619)
	}

	return h >>> 0
}

function deterministicPaletteIndex(minX: number, minY: number, paletteLen: number, featureKey?: string | null): number {
	if (featureKey) {
		return hashString(featureKey) % paletteLen
	}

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

			if (c.hasExplicitColor || commercialIdx[i] != null || c.touchesTileEdge) continue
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
			const start = deterministicPaletteIndex(c.minX, c.minY, COMMERCIAL_RGBS.length, c.featureKey)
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

		// Tile-boundary buildings pick a deterministic feature-id tint directly so clipped
		// halves on adjacent tiles always receive identical wall and roof colors.
		if (c.touchesTileEdge) {
			const picked =
				districtIdx[i] != null
					? districtIdx[i]! % DISTRICT_RGBS.length
					: deterministicPaletteIndex(c.minX, c.minY, DISTRICT_RGBS.length, c.featureKey)

			districtIdx[i] = picked
			const rgb = DISTRICT_RGBS[picked]!
			out[i] = { wall: rgb, roof: rgb }

			continue
		}

		const start =
			districtIdx[i] != null
				? districtIdx[i]! % DISTRICT_RGBS.length
				: deterministicPaletteIndex(c.minX, c.minY, DISTRICT_RGBS.length, c.featureKey)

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
	prisms: readonly BuildingOcclusionPrism[],
	pitchExpand = 1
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

		const baseM = accordionBuildingHeight(prism.baseM, pitchExpand)
		const topM = accordionBuildingHeight(prism.topM, pitchExpand)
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

				if (rayZ >= baseM && rayZ <= topM) {
					return true
				}
			}
		}
	}

	return false
}

/**
 * Finds the ray parameter cutoff `tMax` along `(cam -> target)` so sightline dithering dissolves
 * only the single frontmost obstructing building and terminates before the next building ahead.
 *
 * Returns `0` when no foreground building intersects the camera-to-focus sightline ray.
 */
export function firstSightlineBuildingCutoff(
	camX: number,
	camY: number,
	camAltM: number,
	targetX: number,
	targetY: number,
	targetAltM: number,
	prisms: readonly BuildingOcclusionPrism[],
	pitchExpand = 1
): number {
	if (camAltM <= targetAltM || !prisms.length) return 0

	const segMinX = Math.min(camX, targetX)
	const segMaxX = Math.max(camX, targetX)
	const segMinY = Math.min(camY, targetY)
	const segMaxY = Math.max(camY, targetY)
	const rdx = (targetX - camX) * MERCATOR_LOCAL_SCALE
	const rdy = (targetY - camY) * MERCATOR_LOCAL_SCALE
	const dz = targetAltM - camAltM

	const hits: Array<{ readonly tEnter: number; readonly tExit: number }> = []

	for (const prism of prisms) {
		if (prism.maxX < segMinX || prism.minX > segMaxX || prism.maxY < segMinY || prism.minY > segMaxY) {
			continue
		}

		const baseM = accordionBuildingHeight(prism.baseM, pitchExpand)
		const topM = accordionBuildingHeight(prism.topM, pitchExpand)
		let tEnter = Infinity
		let tExit = -Infinity

		// Check roof plane entry when looking downward into a tall foreground building.
		if (dz < -RAY_EPSILON) {
			const tRoof = (topM - camAltM) / dz

			if (tRoof > SIGHTLINE_MIN_T && tRoof < SIGHTLINE_MAX_T) {
				const rx = camX + (targetX - camX) * tRoof
				const ry = camY + (targetY - camY) * tRoof

				if (
					rx >= prism.minX &&
					rx <= prism.maxX &&
					ry >= prism.minY &&
					ry <= prism.maxY &&
					pointInMercatorRing(rx, ry, prism.ring)
				) {
					tEnter = Math.min(tEnter, tRoof)
					tExit = Math.max(tExit, tRoof)
				}
			}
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

			if (t > SIGHTLINE_MIN_T && t < SIGHTLINE_MAX_T && u >= 0 && u <= 1) {
				const rayZ = camAltM + dz * t

				if (rayZ >= baseM && rayZ <= topM) {
					tEnter = Math.min(tEnter, t)
					tExit = Math.max(tExit, t)
				}
			}
		}

		if (tEnter <= tExit) {
			hits.push({ tEnter, tExit })
		}
	}

	if (!hits.length) return 0

	hits.sort((a, b) => a.tEnter - b.tEnter)
	const first = hits[0]!

	// Find the first distinct building strictly behind the frontmost occluder.
	for (let i = 1; i < hits.length; i++) {
		const next = hits[i]!

		if (next.tEnter > first.tEnter + SIGHTLINE_NEXT_BUILDING_MARGIN) {
			return Math.max(
				first.tEnter + SIGHTLINE_NEXT_BUILDING_MARGIN,
				Math.min(first.tExit + SIGHTLINE_EXIT_MARGIN, next.tEnter - SIGHTLINE_NEXT_BUILDING_MARGIN)
			)
		}
	}

	return Math.min(SIGHTLINE_MAX_T, first.tExit + SIGHTLINE_EXIT_MARGIN)
}
