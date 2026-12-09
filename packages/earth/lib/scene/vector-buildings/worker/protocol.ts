// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Compact transferable message packing and pure worker-side tile extrusion
 *   for `VectorBuildingsLayer`, running grounding, assembly color resolution,
 *   and packed 16-byte geometry generation off the main thread.
 */

import {
	type BlockColorCandidate,
	type BuildingOcclusionPrism,
	groundUnsupportedBuildingParts,
	resolveTileBuildingColorsAndGroups,
} from "../occlusion.ts"
import { createPackedBuildingMesh, finalizePackedBuildingMesh } from "../packed-mesh.ts"
import type { TileStageBucket } from "../stage.ts"
import { appendExtrudedPolygon, BUILDING_TILE_EXTENT } from "../triangulate.ts"

const MID_ZOOM_MIN_FOOTPRINT_METERS = 4.5
const LOW_ZOOM_SIMPLIFY_MAX_ZOOM = 13
const MID_ZOOM_SIMPLIFY_ZOOM = 14
const LOW_ZOOM_SIMPLIFY_METERS = 2.5
const Z14_SIMPLIFY_METERS = 1.8
const PRISM_MIN_TILE_ZOOM = 15

const SCALARS_PER_BUILDING = 16
const INTS_PER_BUILDING = 3
const FLAG_EXPLICIT_COLOR = 1
const FLAG_TOUCHES_TILE_EDGE = 2
const FLAG_IS_PART = 4
const MISSING_TINT = -1
const INITIAL_VERTICES_PER_BUILDING = 24
const INITIAL_INDICES_PER_BUILDING = 36
const MIN_INITIAL_VERTICES = 256
const MIN_INITIAL_INDICES = 512

/**
 * Transferable per-tile building payload sent to an extrusion worker.
 */
export interface ExtrudeTileRequest {
	readonly key: number
	readonly x: number
	readonly y: number
	readonly z: number
	readonly rev: number
	readonly unitMeters: number
	readonly buildingCount: number
	readonly ringCoords: Float64Array
	readonly ringLengths: Int32Array
	readonly buildingRingCounts: Int32Array
	readonly scalars: Float32Array
	readonly ints: Int16Array
	readonly featureKeys: ReadonlyArray<string | null>
	readonly buildingIDs: ReadonlyArray<string | null>
	readonly prismCoords: Float64Array
	readonly prismLengths: Int32Array
}

/**
 * Transferable GPU-ready tile buffers returned from an extrusion worker.
 */
export interface ExtrudeTileResponse {
	readonly key: number
	readonly x: number
	readonly y: number
	readonly z: number
	readonly rev: number
	readonly buildingCount: number
	readonly vertices: Uint8Array
	readonly indices: Uint16Array | Uint32Array
	readonly indexCount: number
	readonly usesUint16Indices: boolean
	readonly prisms: BuildingOcclusionPrism[]
}

/**
 * Packs a staged tile bucket into flat transferable TypedArrays for off-thread extrusion,
 * filtering sub-pixel mid-zoom footprints before transfer.
 *
 * Returns `null` when no buildings survive mid-zoom filtering.
 */
export function packBucketForWorker(
	key: number,
	x: number,
	y: number,
	z: number,
	rev: number,
	unitMeters: number,
	bucket: TileStageBucket
): { readonly request: ExtrudeTileRequest; readonly transfer: Transferable[] } | null {
	if (!bucket.pending.length) return null

	const midZoomSimplified = z < PRISM_MIN_TILE_ZOOM
	const minUnits = midZoomSimplified && unitMeters > 0 ? MID_ZOOM_MIN_FOOTPRINT_METERS / unitMeters : 0

	const pending = midZoomSimplified
		? bucket.pending.filter((item) => item.maxX - item.minX >= minUnits || item.maxY - item.minY >= minUnits)
		: bucket.pending

	const count = pending.length

	if (!count) return null

	let totalRings = 0
	let totalCoords = 0
	let totalPrismCoords = 0

	for (const item of pending) {
		const ringLimit = midZoomSimplified ? Math.min(1, item.rings.length) : item.rings.length
		totalRings += ringLimit

		for (let r = 0; r < ringLimit; r++) {
			totalCoords += item.rings[r]!.length * 2
		}

		if (!midZoomSimplified && item.prism.ring.length) {
			totalPrismCoords += item.prism.ring.length
		}
	}

	const ringCoords = new Float64Array(totalCoords)
	const ringLengths = new Int32Array(totalRings)
	const buildingRingCounts = new Int32Array(count)
	const scalars = new Float32Array(count * SCALARS_PER_BUILDING)
	const ints = new Int16Array(count * INTS_PER_BUILDING)
	const featureKeys: Array<string | null> = Array.from<string | null>({ length: count }).fill(null)
	const buildingIDs: Array<string | null> = Array.from<string | null>({ length: count }).fill(null)
	const prismCoords = new Float64Array(totalPrismCoords)
	const prismLengths = new Int32Array(midZoomSimplified ? 0 : count)

	let coordCursor = 0
	let ringCursor = 0
	let prismCursor = 0

	for (let i = 0; i < count; i++) {
		const item = pending[i]!
		const cand = item.candidate
		const ringLimit = midZoomSimplified ? Math.min(1, item.rings.length) : item.rings.length
		buildingRingCounts[i] = ringLimit

		for (let r = 0; r < ringLimit; r++) {
			const ring = item.rings[r]!
			ringLengths[ringCursor++] = ring.length

			for (const pt of ring) {
				ringCoords[coordCursor++] = pt[0]!
				ringCoords[coordCursor++] = pt[1]!
			}
		}

		const sOff = i * SCALARS_PER_BUILDING
		scalars[sOff] = item.minX
		scalars[sOff + 1] = item.minY
		scalars[sOff + 2] = item.maxX
		scalars[sOff + 3] = item.maxY
		scalars[sOff + 4] = item.baseM
		scalars[sOff + 5] = item.topM
		scalars[sOff + 6] = cand.wall[0]
		scalars[sOff + 7] = cand.wall[1]
		scalars[sOff + 8] = cand.wall[2]
		scalars[sOff + 9] = cand.roof[0]
		scalars[sOff + 10] = cand.roof[1]
		scalars[sOff + 11] = cand.roof[2]
		scalars[sOff + 12] = item.prism.minX
		scalars[sOff + 13] = item.prism.minY
		scalars[sOff + 14] = item.prism.maxX
		scalars[sOff + 15] = item.prism.maxY

		const iOff = i * INTS_PER_BUILDING
		ints[iOff] = cand.commercialTint ?? MISSING_TINT
		ints[iOff + 1] = cand.districtTint ?? MISSING_TINT

		ints[iOff + 2] =
			(cand.hasExplicitColor ? FLAG_EXPLICIT_COLOR : 0) |
			(cand.touchesTileEdge ? FLAG_TOUCHES_TILE_EDGE : 0) |
			(cand.isPart ? FLAG_IS_PART : 0)

		featureKeys[i] = cand.featureKey ?? null
		buildingIDs[i] = cand.buildingID ?? null

		if (!midZoomSimplified) {
			const ringLen = item.prism.ring.length
			prismLengths[i] = ringLen

			if (ringLen) {
				prismCoords.set(item.prism.ring, prismCursor)
				prismCursor += ringLen
			}
		}
	}

	const request: ExtrudeTileRequest = {
		key,
		x,
		y,
		z,
		rev,
		unitMeters,
		buildingCount: count,
		ringCoords,
		ringLengths,
		buildingRingCounts,
		scalars,
		ints,
		featureKeys,
		buildingIDs,
		prismCoords,
		prismLengths,
	}

	const transfer: Transferable[] = [
		ringCoords.buffer,
		ringLengths.buffer,
		buildingRingCounts.buffer,
		scalars.buffer,
		ints.buffer,
		prismCoords.buffer,
		prismLengths.buffer,
	]

	return { request, transfer }
}

/**
 * Executes grounding, unified assembly color resolution, and 16-byte packed extrusion for one tile request.
 */
export function extrudePackedTileRequest(request: ExtrudeTileRequest): {
	readonly response: ExtrudeTileResponse
	readonly transfer: Transferable[]
} {
	const {
		key,
		x,
		y,
		z,
		rev,
		unitMeters,
		buildingCount: count,
		ringCoords,
		ringLengths,
		buildingRingCounts,
		scalars,
		ints,
		featureKeys,
		buildingIDs,
		prismCoords,
		prismLengths,
	} = request

	const midZoomSimplified = z < PRISM_MIN_TILE_ZOOM
	const scale = 2 ** z

	const groundables: Array<{ minX: number; minY: number; maxX: number; maxY: number; baseM: number; topM: number }> = []
	const candidates: BlockColorCandidate[] = []

	for (let i = 0; i < count; i++) {
		const sOff = i * SCALARS_PER_BUILDING
		const iOff = i * INTS_PER_BUILDING
		const minX = scalars[sOff]!
		const minY = scalars[sOff + 1]!
		const maxX = scalars[sOff + 2]!
		const maxY = scalars[sOff + 3]!
		const baseM = scalars[sOff + 4]!
		const topM = scalars[sOff + 5]!
		const wall: readonly [number, number, number] = [scalars[sOff + 6]!, scalars[sOff + 7]!, scalars[sOff + 8]!]
		const roof: readonly [number, number, number] = [scalars[sOff + 9]!, scalars[sOff + 10]!, scalars[sOff + 11]!]
		const commercialRaw = ints[iOff]!
		const districtRaw = ints[iOff + 1]!
		const flags = ints[iOff + 2]!

		groundables.push({ minX, minY, maxX, maxY, baseM, topM })

		candidates.push({
			minX,
			minY,
			maxX,
			maxY,
			hasExplicitColor: Boolean(flags & FLAG_EXPLICIT_COLOR),
			commercialTint: commercialRaw >= 0 ? commercialRaw : null,
			districtTint: districtRaw >= 0 ? districtRaw : null,
			wall,
			roof,
			featureKey: featureKeys[i] ?? null,
			touchesTileEdge: Boolean(flags & FLAG_TOUCHES_TILE_EDGE),
			isPart: Boolean(flags & FLAG_IS_PART),
			buildingID: buildingIDs[i] ?? null,
		})
	}

	groundUnsupportedBuildingParts(groundables)

	const { groupIDs, colors: resolvedColors } = resolveTileBuildingColorsAndGroups(candidates, unitMeters)

	let simplifyUnits = 0

	if (unitMeters > 0) {
		if (z <= LOW_ZOOM_SIMPLIFY_MAX_ZOOM) {
			simplifyUnits = LOW_ZOOM_SIMPLIFY_METERS / unitMeters
		} else if (z === MID_ZOOM_SIMPLIFY_ZOOM) {
			simplifyUnits = Z14_SIMPLIFY_METERS / unitMeters
		}
	}

	const mesh = createPackedBuildingMesh(
		Math.max(MIN_INITIAL_VERTICES, count * INITIAL_VERTICES_PER_BUILDING),
		Math.max(MIN_INITIAL_INDICES, count * INITIAL_INDICES_PER_BUILDING)
	)

	const prisms: BuildingOcclusionPrism[] = []
	const clipBounds = { minX: 0, minY: 0, maxX: BUILDING_TILE_EXTENT, maxY: BUILDING_TILE_EXTENT }

	let ringCursor = 0
	let coordCursor = 0
	let prismCursor = 0

	for (let i = 0; i < count; i++) {
		const ringCount = buildingRingCounts[i]!
		const rings: Array<Array<readonly [number, number]>> = []

		for (let r = 0; r < ringCount; r++) {
			const len = ringLengths[ringCursor++]!
			const ring: Array<readonly [number, number]> = []

			for (let p = 0; p < len; p++) {
				ring.push([ringCoords[coordCursor++]!, ringCoords[coordCursor++]!])
			}

			rings.push(ring)
		}

		const grounded = groundables[i]!
		const colors = resolvedColors[i]!
		const groupID = groupIDs[i] ?? 0

		if (!midZoomSimplified) {
			const prismLen = prismLengths[i] ?? 0

			if (prismLen) {
				const sOff = i * SCALARS_PER_BUILDING
				const ring = prismCoords.slice(prismCursor, prismCursor + prismLen)
				prismCursor += prismLen

				prisms.push({
					minX: scalars[sOff + 12]!,
					minY: scalars[sOff + 13]!,
					maxX: scalars[sOff + 14]!,
					maxY: scalars[sOff + 15]!,
					baseM: grounded.baseM,
					topM: grounded.topM,
					ring,
					groupID,
					isPart: candidates[i]!.isPart ?? false,
				})
			}
		}

		appendExtrudedPolygon(mesh, {
			rings,
			tx: x,
			ty: y,
			scale,
			baseM: grounded.baseM,
			topM: grounded.topM,
			wallRGB: colors.wall,
			roofRGB: colors.roof,
			groupID,
			simplifyUnits,
			skipHoles: midZoomSimplified,
			clipBounds,
		})
	}

	const finalized = finalizePackedBuildingMesh(mesh)

	const response: ExtrudeTileResponse = {
		key,
		x,
		y,
		z,
		rev,
		buildingCount: count,
		vertices: finalized.vertices,
		indices: finalized.indices,
		indexCount: finalized.indexCount,
		usesUint16Indices: finalized.usesUint16Indices,
		prisms,
	}

	const transfer: Transferable[] = [finalized.vertices.buffer, finalized.indices.buffer]

	for (const prism of prisms) {
		if (prism.ring.byteLength) {
			transfer.push(prism.ring.buffer)
		}
	}

	return { response, transfer }
}
