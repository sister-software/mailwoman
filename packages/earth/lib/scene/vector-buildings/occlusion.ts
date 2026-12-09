// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Per-tile building pocket color propagation, floating-part grounding, pitch-accordion height
 *   scaling, and first-occluder sightline cutoff helpers for the WebGL2 vector building layer.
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
 * Maximum ground distance in meters for a `building_part` to join its parent building assembly.
 */
const PART_GROUP_TOLERANCE_METERS = 1.8

/**
 * Maximum 24-bit integer group id representable with exact precision in WebGL2 32-bit floats.
 */
const MAX_FLOAT_GROUP_ID = 16_777_214

/**
 * Camera-to-occluder distance in meters at which uniform sightline dissolve reaches full strength.
 */
const SIGHTLINE_NEAR_METERS = 42

/**
 * Camera-to-occluder distance in meters beyond which distant foreground buildings stay solid.
 */
const SIGHTLINE_FAR_METERS = 110

/**
 * Horizontal clearance in meters around the camera lens that triggers whole-assembly dissolve.
 */
const LENS_ASSEMBLY_MARGIN_METERS = 16

/**
 * Vertical clearance in meters below the camera altitude for lens-proximity assembly dissolve.
 */
const LENS_ALTITUDE_MARGIN_METERS = 8

/**
 * Minimum uniform screen-door alpha for an obstructing foreground building assembly.
 */
const OCCLUDER_MIN_ALPHA = 0.22

/**
 * Minimum uniform screen-door alpha when the camera lens brushes against a building assembly.
 */
const LENS_OCCLUDER_MIN_ALPHA = 0.15

/**
 * Horizontal distance in meters inside which lens-proximity assembly dissolve reaches full strength.
 */
const LENS_FULL_DISSOLVE_METERS = 4

/**
 * Minimum pitch or sightline weight required before running occlusion tests.
 */
const MIN_ACTIVE_WEIGHT = 0.01

/**
 * Alpha threshold at or above which an assembly stays fully solid without screen-door discard.
 */
const SOLID_ALPHA_THRESHOLD = 0.99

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

const FLAT_BASE_HEIGHT_METERS = 1.8
const FLAT_LOG_SCALE = 0.12
const FLAT_LOG_GAIN = 0.82
const FLAT_MAX_HEIGHT_METERS = 6.2
const GROUND_ELEVATION_EPSILON = 0.001
const PITCH_FLAT_END_DEG = 8
const PITCH_STAGE_ONE_END_DEG = 22
const PITCH_FULL_DEG = 40
const PITCH_STAGE_ONE_WEIGHT = 0.22
const PITCH_LABEL_START_DEG = 10
const PITCH_LABEL_FULL_DEG = 30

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
	/**
	 * True when the feature is a `building_part` or elevated setback belonging to a multi-part building.
	 */
	readonly isPart?: boolean
	/**
	 * Explicit parent building identifier when supplied by the vector tile source.
	 */
	readonly buildingID?: string | null
}

/**
 * Extruded 3D building prism stored in Mercator `[0, 1]` coordinates for
 * whole-assembly sightline occlusion testing.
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
	/**
	 * Deterministic 24-bit assembly group id shared by all extruded parts of the same building.
	 */
	readonly groupID?: number
	/**
	 * True when the prism came from a `building_part` or elevated setback.
	 */
	readonly isPart?: boolean
}

/**
 * Inputs for whole-assembly sightline and lens-proximity occlusion selection.
 */
export interface SightlineOccluderQuery {
	readonly camX: number
	readonly camY: number
	readonly camAltM: number
	readonly targetX: number
	readonly targetY: number
	readonly targetAltM: number
	readonly prisms: readonly BuildingOcclusionPrism[]
	readonly metersPerMercator: number
	readonly sightlineWeight: number
	readonly pitchExpand?: number
}

/**
 * Uniform dissolve target returned for the single frontmost obstructing building assembly.
 */
export interface SightlineOccluderAssembly {
	readonly groupIDs: readonly [number, number, number, number]
	readonly alpha: number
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
 * Computes a symbol layer's opacity in `[0, 1]` from camera zoom and pitch.
 *
 * Flat top-down views (`pitch <= 10°`) keep full opacity across all zoom levels.
 * Pitched views (`10°..30°`) require higher zoom (`startZoom..endZoom`) as buildings rise.
 */
export function pitchLabelOpacity(zoom: number, pitchDegrees: number, startZoom: number, endZoom: number): number {
	const buildingPresence = smoothstep01(pitchDegrees, PITCH_LABEL_START_DEG, PITCH_LABEL_FULL_DEG)

	if (buildingPresence <= 0) return 1

	const pitchedOpacity = smoothstep01(zoom, startZoom, endZoom)

	return 1 - buildingPresence * (1 - pitchedOpacity)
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
 * Minimum uniform spatial-grid cell span in tile units, capping grid lookups to <= 64x64 cells per tile.
 */
const SPATIAL_GRID_MIN_CELL_UNITS = 128

const SPATIAL_GRID_KEY_STRIDE = 65_536

interface Box2D {
	readonly minX: number
	readonly minY: number
	readonly maxX: number
	readonly maxY: number
}

function visitSpatialGridPairs(boxes: readonly Box2D[], pad: number, onPair: (i: number, j: number) => void): void {
	const n = boxes.length

	if (n < 2) return

	const cellSize = Math.max(pad, SPATIAL_GRID_MIN_CELL_UNITS)
	const grid = new Map<number, number[]>()

	for (let i = 0; i < n; i++) {
		const b = boxes[i]!
		const gx0 = Math.floor(b.minX / cellSize)
		const gx1 = Math.floor(b.maxX / cellSize)
		const gy0 = Math.floor(b.minY / cellSize)
		const gy1 = Math.floor(b.maxY / cellSize)

		for (let gy = gy0; gy <= gy1; gy++) {
			for (let gx = gx0; gx <= gx1; gx++) {
				const cellKey = gx * SPATIAL_GRID_KEY_STRIDE + gy
				let bucket = grid.get(cellKey)

				if (!bucket) {
					bucket = []
					grid.set(cellKey, bucket)
				}

				bucket.push(i)
			}
		}
	}

	const seenStamp = new Int32Array(n)
	let stamp = 0

	for (let i = 0; i < n; i++) {
		const a = boxes[i]!
		const gx0 = Math.floor((a.minX - pad) / cellSize)
		const gx1 = Math.floor((a.maxX + pad) / cellSize)
		const gy0 = Math.floor((a.minY - pad) / cellSize)
		const gy1 = Math.floor((a.maxY + pad) / cellSize)

		stamp++

		for (let gy = gy0; gy <= gy1; gy++) {
			for (let gx = gx0; gx <= gx1; gx++) {
				const bucket = grid.get(gx * SPATIAL_GRID_KEY_STRIDE + gy)

				if (!bucket) continue

				for (const j of bucket) {
					if (j <= i || seenStamp[j] === stamp) continue
					seenStamp[j] = stamp

					const b = boxes[j]!

					if (a.maxX + pad < b.minX || b.maxX + pad < a.minX || a.maxY + pad < b.minY || b.maxY + pad < a.minY) {
						continue
					}

					onPair(i, j)
				}
			}
		}
	}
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
	const grid = new Map<number, GroundableBuildingPart[]>()

	const insertGrounded = (item: GroundableBuildingPart): void => {
		const gx0 = Math.floor(item.minX / SPATIAL_GRID_MIN_CELL_UNITS)
		const gx1 = Math.floor(item.maxX / SPATIAL_GRID_MIN_CELL_UNITS)
		const gy0 = Math.floor(item.minY / SPATIAL_GRID_MIN_CELL_UNITS)
		const gy1 = Math.floor(item.maxY / SPATIAL_GRID_MIN_CELL_UNITS)

		for (let gy = gy0; gy <= gy1; gy++) {
			for (let gx = gx0; gx <= gx1; gx++) {
				const key = gx * SPATIAL_GRID_KEY_STRIDE + gy
				let bucket = grid.get(key)

				if (!bucket) {
					bucket = []
					grid.set(key, bucket)
				}

				bucket.push(item)
			}
		}
	}

	for (const idx of order) {
		const item = parts[idx]!

		if (item.baseM <= 0) {
			insertGrounded(item)

			continue
		}

		let supported = false
		const gx0 = Math.floor(item.minX / SPATIAL_GRID_MIN_CELL_UNITS)
		const gx1 = Math.floor(item.maxX / SPATIAL_GRID_MIN_CELL_UNITS)
		const gy0 = Math.floor(item.minY / SPATIAL_GRID_MIN_CELL_UNITS)
		const gy1 = Math.floor(item.maxY / SPATIAL_GRID_MIN_CELL_UNITS)

		for (let gy = gy0; gy <= gy1 && !supported; gy++) {
			for (let gx = gx0; gx <= gx1 && !supported; gx++) {
				const bucket = grid.get(gx * SPATIAL_GRID_KEY_STRIDE + gy)

				if (!bucket) continue

				for (const lower of bucket) {
					if (lower.topM + SUPPORT_GAP_TOLERANCE_METERS < item.baseM) continue

					if (lower.maxX < item.minX || item.maxX < lower.minX || lower.maxY < item.minY || item.maxY < lower.minY) {
						continue
					}

					supported = true

					break
				}
			}
		}

		if (!supported && item.baseM >= ORPHAN_PART_MIN_BASE_METERS) {
			item.baseM = 0
			insertGrounded(item)
		} else if (supported) {
			insertGrounded(item)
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

function findRoot(parent: Int32Array, index: number): number {
	let root = index

	while (parent[root] !== root) {
		root = parent[root]!
	}

	let cur = index

	while (parent[cur] !== root) {
		const next = parent[cur]!
		parent[cur] = root
		cur = next
	}

	return root
}

function unionRoots(parent: Int32Array, a: number, b: number): void {
	const ra = findRoot(parent, a)
	const rb = findRoot(parent, b)

	if (ra !== rb) {
		parent[rb] = ra
	}
}

interface BuildingAssemblyLayout {
	readonly assemblyOf: Int32Array
	readonly membersByAssembly: number[][]
	readonly groupIDs: number[]
}

function buildAssemblyLayout(candidates: readonly BlockColorCandidate[], unitMeters: number): BuildingAssemblyLayout {
	const n = candidates.length
	const parent = new Int32Array(n)

	for (let i = 0; i < n; i++) {
		parent[i] = i
	}

	const byBuildingID = new Map<string, number>()

	for (let i = 0; i < n; i++) {
		const bid = candidates[i]!.buildingID

		if (!bid) continue

		const prev = byBuildingID.get(bid)

		if (prev != null) {
			unionRoots(parent, prev, i)
		} else {
			byBuildingID.set(bid, i)
		}
	}

	if (unitMeters > 0) {
		const partPad = PART_GROUP_TOLERANCE_METERS / unitMeters

		visitSpatialGridPairs(candidates, partPad, (i, j) => {
			if (candidates[i]!.isPart || candidates[j]!.isPart) {
				unionRoots(parent, i, j)
			}
		})
	}

	const rootToAssembly = new Map<number, number>()
	const assemblyOf = new Int32Array(n)
	const membersByAssembly: number[][] = []

	for (let i = 0; i < n; i++) {
		const root = findRoot(parent, i)
		let assembly = rootToAssembly.get(root)

		if (assembly == null) {
			assembly = membersByAssembly.length
			rootToAssembly.set(root, assembly)
			membersByAssembly.push([])
		}

		assemblyOf[i] = assembly
		membersByAssembly[assembly]!.push(i)
	}

	const groupIDs = Array.from<number>({ length: n }).fill(0)

	for (const members of membersByAssembly) {
		let stableKey: string | null = null
		let minX = Infinity
		let minY = Infinity

		for (const idx of members) {
			const c = candidates[idx]!
			minX = Math.min(minX, c.minX)
			minY = Math.min(minY, c.minY)
			const key = c.buildingID ?? c.featureKey ?? null

			if (key && (!stableKey || key < stableKey)) {
				stableKey = key
			}
		}

		const rawHash = stableKey
			? hashString(stableKey)
			: Math.abs(Math.imul(Math.round(minX * 17), 374_761_393) ^ Math.imul(Math.round(minY * 17), 668_265_263))

		const groupID = (rawHash % MAX_FLOAT_GROUP_ID) + 1

		for (const idx of members) {
			groupIDs[idx] = groupID
		}
	}

	return { assemblyOf, membersByAssembly, groupIDs }
}

/**
 * Resolves final wall and roof linear RGB colors across a tile's buildings.
 *
 * Connected `building_part` assemblies receive one uniform stone or commercial color
 * across all parts, untagged pockets nestled inside commercial blocks inherit warm tints,
 * and distinct neighboring buildings separate within the architectural palette.
 */
function resolveColorsWithLayout(
	candidates: readonly BlockColorCandidate[],
	unitMeters: number,
	layout: BuildingAssemblyLayout
): Array<{ readonly wall: LinearRGB; readonly roof: LinearRGB }> {
	const n = candidates.length

	const out: Array<{ readonly wall: LinearRGB; readonly roof: LinearRGB }> = candidates.map((c) => ({
		wall: c.wall,
		roof: c.roof,
	}))

	if (!n || unitMeters <= 0) return out

	const { membersByAssembly } = layout
	const assemblyCount = membersByAssembly.length

	const boxes = membersByAssembly.map((members) => {
		let minX = Infinity
		let minY = Infinity
		let maxX = -Infinity
		let maxY = -Infinity
		let hasExplicitColor = false
		let touchesTileEdge = false
		let hasPart = false
		let hasBuildingID = false
		let commercialTint: number | null = null
		let districtTint: number | null = null
		let featureKey: string | null = null

		for (const idx of members) {
			const c = candidates[idx]!
			minX = Math.min(minX, c.minX)
			minY = Math.min(minY, c.minY)
			maxX = Math.max(maxX, c.maxX)
			maxY = Math.max(maxY, c.maxY)

			if (c.hasExplicitColor) {
				hasExplicitColor = true
			}

			if (c.touchesTileEdge) {
				touchesTileEdge = true
			}

			if (c.isPart) {
				hasPart = true
			}

			if (c.buildingID) {
				hasBuildingID = true
			}

			if (commercialTint == null && c.commercialTint != null) {
				commercialTint = c.commercialTint
			}

			if (districtTint == null && c.districtTint != null) {
				districtTint = c.districtTint
			}

			const key = c.buildingID ?? c.featureKey ?? null

			if (key && (!featureKey || key < featureKey)) {
				featureKey = key
			}
		}

		return {
			minX,
			minY,
			maxX,
			maxY,
			hasExplicitColor,
			touchesTileEdge,
			hasPart,
			hasBuildingID,
			commercialTint,
			districtTint,
			featureKey,
		}
	})

	const pad = BLOCK_ADJACENCY_METERS / unitMeters
	const adj: number[][] = Array.from({ length: assemblyCount }, () => [])

	visitSpatialGridPairs(boxes, pad, (i, j) => {
		adj[i]!.push(j)
		adj[j]!.push(i)
	})

	const commercialIdx: Array<number | null> = boxes.map((b) => b.commercialTint)
	const districtIdx: Array<number | null> = boxes.map((b) => b.districtTint)

	const assemblyRGB: Array<LinearRGB | null> = boxes.map((b) =>
		b.commercialTint != null && b.commercialTint >= 0 && b.commercialTint < COMMERCIAL_RGBS.length
			? COMMERCIAL_RGBS[b.commercialTint]!
			: null
	)

	// Iteratively absorb untagged pocket assemblies flanked by commercial structures.
	for (let pass = 0; pass < POCKET_PROPAGATION_PASSES; pass++) {
		const toPromote: number[] = []

		for (let i = 0; i < assemblyCount; i++) {
			const b = boxes[i]!

			if (b.hasExplicitColor || commercialIdx[i] != null || b.touchesTileEdge) continue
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
			const b = boxes[i]!
			const start = deterministicPaletteIndex(b.minX, b.minY, COMMERCIAL_RGBS.length, b.featureKey)
			const picked = chooseLeastUsedIndex(adj[i]!, commercialIdx, COMMERCIAL_RGBS.length, start)
			commercialIdx[i] = picked
			assemblyRGB[i] = COMMERCIAL_RGBS[picked]!
		}
	}

	// Separate distinct touching non-commercial assemblies while keeping every part of an assembly unified.
	for (let i = 0; i < assemblyCount; i++) {
		const b = boxes[i]!

		if (b.hasExplicitColor || commercialIdx[i] != null) continue

		if (b.touchesTileEdge) {
			// A multi-part building straddling a tile border sees different sibling subsets on each tile.
			// Without an explicit shared building_id or district index, pin it to palette index 0
			// so both halves receive identical stone RGB without a color split along the tile edge.
			let picked: number

			if (districtIdx[i] != null) {
				picked = districtIdx[i]! % DISTRICT_RGBS.length
			} else if (b.hasPart && !b.hasBuildingID) {
				picked = 0
			} else {
				picked = deterministicPaletteIndex(b.minX, b.minY, DISTRICT_RGBS.length, b.featureKey)
			}

			districtIdx[i] = picked
			assemblyRGB[i] = DISTRICT_RGBS[picked]!

			continue
		}

		const start =
			districtIdx[i] != null
				? districtIdx[i]! % DISTRICT_RGBS.length
				: deterministicPaletteIndex(b.minX, b.minY, DISTRICT_RGBS.length, b.featureKey)

		const picked = chooseLeastUsedIndex(adj[i]!, districtIdx, DISTRICT_RGBS.length, start)
		districtIdx[i] = picked
		assemblyRGB[i] = DISTRICT_RGBS[picked]!
	}

	for (let a = 0; a < assemblyCount; a++) {
		const rgb = assemblyRGB[a]

		if (!rgb) continue

		for (const idx of membersByAssembly[a]!) {
			if (!candidates[idx]!.hasExplicitColor) {
				out[idx] = { wall: rgb, roof: rgb }
			}
		}
	}

	return out
}

/**
 * Computes connected building assembly group ids and resolved colors in one layout pass.
 */
export function resolveTileBuildingColorsAndGroups(
	candidates: readonly BlockColorCandidate[],
	unitMeters: number
): {
	readonly groupIDs: number[]
	readonly colors: Array<{ readonly wall: LinearRGB; readonly roof: LinearRGB }>
} {
	const layout = buildAssemblyLayout(candidates, unitMeters)

	return {
		groupIDs: layout.groupIDs,
		colors: resolveColorsWithLayout(candidates, unitMeters, layout),
	}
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

function collectConnectedAssemblyGroupIDs(
	seedIndex: number,
	prisms: readonly BuildingOcclusionPrism[],
	partPadMercator: number
): [number, number, number, number] {
	const visited = new Uint8Array(prisms.length)
	const queue: number[] = [seedIndex]
	visited[seedIndex] = 1
	const uniqueGroups: number[] = []
	let head = 0

	while (head < queue.length) {
		const curIdx = queue[head]!

		head++
		const cur = prisms[curIdx]!
		const gid = cur.groupID ?? 0

		if (gid > 0 && !uniqueGroups.includes(gid)) {
			uniqueGroups.push(gid)
		}

		for (let j = 0; j < prisms.length; j++) {
			if (visited[j]) continue
			const other = prisms[j]!
			const sameGroup = gid > 0 && other.groupID === gid

			const touchingPart =
				(cur.isPart || other.isPart) &&
				cur.maxX + partPadMercator >= other.minX &&
				other.maxX + partPadMercator >= cur.minX &&
				cur.maxY + partPadMercator >= other.minY &&
				other.maxY + partPadMercator >= cur.minY

			if (sameGroup || touchingPart) {
				visited[j] = 1
				queue.push(j)
			}
		}
	}

	return [uniqueGroups[0] ?? 0, uniqueGroups[1] ?? 0, uniqueGroups[2] ?? 0, uniqueGroups[3] ?? 0]
}

const NO_OCCLUDER: SightlineOccluderAssembly = {
	groupIDs: [0, 0, 0, 0],
	alpha: 1,
}

/**
 * Finds the single frontmost obstructing building assembly along the camera-to-focus sightline
 * (or brushing against the camera lens) and returns up to four matching 24-bit group ids with one
 * uniform screen-door alpha so internal `building_part` walls stay hidden behind the outer shell.
 */
export function findSightlineOccluderAssembly(query: SightlineOccluderQuery): SightlineOccluderAssembly {
	const {
		camX,
		camY,
		camAltM,
		targetX,
		targetY,
		targetAltM,
		prisms,
		metersPerMercator,
		sightlineWeight,
		pitchExpand = 1,
	} = query

	if (!prisms.length || metersPerMercator <= 0) return NO_OCCLUDER

	const partPadMercator = PART_GROUP_TOLERANCE_METERS / metersPerMercator
	let bestLensIdx = -1
	let bestLensDistM = Infinity

	if (pitchExpand > MIN_ACTIVE_WEIGHT) {
		const lensPadMercator = LENS_ASSEMBLY_MARGIN_METERS / metersPerMercator

		for (let p = 0; p < prisms.length; p++) {
			const prism = prisms[p]!
			const topM = accordionBuildingHeight(prism.topM, pitchExpand)

			if (topM < camAltM - LENS_ALTITUDE_MARGIN_METERS) continue

			if (
				camX < prism.minX - lensPadMercator ||
				camX > prism.maxX + lensPadMercator ||
				camY < prism.minY - lensPadMercator ||
				camY > prism.maxY + lensPadMercator
			) {
				continue
			}

			const dxM = Math.max(0, prism.minX - camX, camX - prism.maxX) * metersPerMercator
			const dyM = Math.max(0, prism.minY - camY, camY - prism.maxY) * metersPerMercator
			const horizM = Math.hypot(dxM, dyM)

			if (horizM < bestLensDistM) {
				bestLensDistM = horizM
				bestLensIdx = p
			}
		}
	}

	let bestRayIdx = -1
	let bestRayTEnter = Infinity

	if (sightlineWeight > MIN_ACTIVE_WEIGHT && camAltM > targetAltM) {
		const segMinX = Math.min(camX, targetX)
		const segMaxX = Math.max(camX, targetX)
		const segMinY = Math.min(camY, targetY)
		const segMaxY = Math.max(camY, targetY)
		const rdx = (targetX - camX) * MERCATOR_LOCAL_SCALE
		const rdy = (targetY - camY) * MERCATOR_LOCAL_SCALE
		const dz = targetAltM - camAltM

		for (let p = 0; p < prisms.length; p++) {
			const prism = prisms[p]!

			if (prism.maxX < segMinX || prism.minX > segMaxX || prism.maxY < segMinY || prism.minY > segMaxY) {
				continue
			}

			const baseM = accordionBuildingHeight(prism.baseM, pitchExpand)
			const topM = accordionBuildingHeight(prism.topM, pitchExpand)
			let tEnter = Infinity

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
					}
				}
			}

			if (tEnter < bestRayTEnter) {
				bestRayTEnter = tEnter
				bestRayIdx = p
			}
		}
	}

	let seedIdx = -1
	let alpha = 1

	if (bestLensIdx >= 0) {
		const lensStrength = 1 - smoothstep01(bestLensDistM, LENS_FULL_DISSOLVE_METERS, LENS_ASSEMBLY_MARGIN_METERS)
		const lensAlpha = 1 - lensStrength * (1 - LENS_OCCLUDER_MIN_ALPHA)

		if (lensAlpha < alpha) {
			alpha = lensAlpha
			seedIdx = bestLensIdx
		}
	}

	if (bestRayIdx >= 0) {
		const rayLenM = Math.hypot(
			(targetX - camX) * metersPerMercator,
			(targetY - camY) * metersPerMercator,
			camAltM - targetAltM
		)

		const entryDistM = bestRayTEnter * rayLenM
		const nearCamera = 1 - smoothstep01(entryDistM, SIGHTLINE_NEAR_METERS, SIGHTLINE_FAR_METERS)
		const rayAlpha = 1 - sightlineWeight * nearCamera * (1 - OCCLUDER_MIN_ALPHA)

		if (rayAlpha < alpha) {
			alpha = rayAlpha
			seedIdx = bestRayIdx
		}
	}

	if (seedIdx < 0 || alpha >= SOLID_ALPHA_THRESHOLD) return NO_OCCLUDER

	return {
		groupIDs: collectConnectedAssemblyGroupIDs(seedIdx, prisms, partPadMercator),
		alpha,
	}
}
