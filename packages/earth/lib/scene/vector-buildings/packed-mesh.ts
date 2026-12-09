// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Compact 16-byte interleaved vertex buffer and adaptive `Uint16`/`Uint32` index
 *   buffer builder for extruded WebGL2 vector buildings.
 *
 *   Layout per 16-byte vertex:
 *   - bytes 0..4: `Uint16` tile XY scaled by 4 (0.25 tile-unit resolution, exact at 0 and 8192)
 *   - bytes 4..6: `Uint16` altitude in 1/64 m units (1.56 cm resolution, up to 1,023.98 m)
 *   - bytes 6..8: `Uint16` assembly group ID (`0..65535`)
 *   - bytes 8..12: `Int8` normalized outward normal `(nx, ny, nz, 0)`
 *   - bytes 12..16: `Uint8` normalized linear RGB `(r, g, b, 255)`
 */

/**
 * Byte stride of one packed building vertex.
 */
export const BUILDING_VERTEX_BYTES = 16

/**
 * Fixed-point scale factor applied to clipped tile XY coordinates stored in `Uint16`.
 */
export const BUILDING_XY_SCALE = 4

/**
 * Fixed-point scale factor applied to altitudes in meters stored in `Uint16`.
 */
export const BUILDING_ALT_SCALE = 64

const MAX_UINT16 = 65_535
const NORMAL_BYTE_SCALE = 127
const COLOR_BYTE_SCALE = 255
const FULL_ALPHA_BYTE = 255
const DEFAULT_INITIAL_VERTICES = 1024
const DEFAULT_INITIAL_INDICES = 2048
const SHORTS_PER_VERTEX = BUILDING_VERTEX_BYTES / Int16Array.BYTES_PER_ELEMENT

/**
 * Mutable growable TypedArray mesh builder avoiding JS boxed `number[]` vertex allocations.
 */
export interface PackedBuildingMesh {
	vertexBytes: ArrayBuffer
	vertexUint16: Uint16Array
	vertexInt8: Int8Array
	vertexUint8: Uint8Array
	vertexCount: number
	vertexCapacity: number
	indices: Uint32Array
	indexCount: number
}

/**
 * Trimmed GPU-ready packed vertex and index buffers for one extruded building tile.
 */
export interface FinalizedBuildingMesh {
	readonly vertices: Uint8Array
	readonly indices: Uint16Array | Uint32Array
	readonly indexCount: number
	readonly usesUint16Indices: boolean
}

function clampInt(value: number, min: number, max: number): number {
	const rounded = Math.round(value)

	if (rounded < min) return min

	if (rounded > max) return max

	return rounded
}

/**
 * Allocates a growable packed building mesh buffer backed directly by TypedArrays.
 */
export function createPackedBuildingMesh(
	initialVertices = DEFAULT_INITIAL_VERTICES,
	initialIndices = DEFAULT_INITIAL_INDICES
): PackedBuildingMesh {
	const vertexBytes = new ArrayBuffer(initialVertices * BUILDING_VERTEX_BYTES)

	return {
		vertexBytes,
		vertexUint16: new Uint16Array(vertexBytes),
		vertexInt8: new Int8Array(vertexBytes),
		vertexUint8: new Uint8Array(vertexBytes),
		vertexCount: 0,
		vertexCapacity: initialVertices,
		indices: new Uint32Array(initialIndices),
		indexCount: 0,
	}
}

function ensureVertexCapacity(mesh: PackedBuildingMesh, additional: number): void {
	const needed = mesh.vertexCount + additional

	if (needed <= mesh.vertexCapacity) return

	let nextCap = mesh.vertexCapacity

	while (nextCap < needed) {
		nextCap *= 2
	}

	const nextBytes = new ArrayBuffer(nextCap * BUILDING_VERTEX_BYTES)
	new Uint8Array(nextBytes).set(new Uint8Array(mesh.vertexBytes, 0, mesh.vertexCount * BUILDING_VERTEX_BYTES))
	mesh.vertexBytes = nextBytes
	mesh.vertexUint16 = new Uint16Array(nextBytes)
	mesh.vertexInt8 = new Int8Array(nextBytes)
	mesh.vertexUint8 = new Uint8Array(nextBytes)
	mesh.vertexCapacity = nextCap
}

function ensureIndexCapacity(mesh: PackedBuildingMesh, additional: number): void {
	const needed = mesh.indexCount + additional

	if (needed <= mesh.indices.length) return

	let nextCap = mesh.indices.length

	while (nextCap < needed) {
		nextCap *= 2
	}

	const nextIndices = new Uint32Array(nextCap)
	nextIndices.set(mesh.indices.subarray(0, mesh.indexCount))
	mesh.indices = nextIndices
}

/**
 * Geometry for one extruded vertical wall quad between `(x0, y0)` and `(x1, y1)`.
 */
export interface PackedWallQuadInput {
	readonly x0: number
	readonly y0: number
	readonly x1: number
	readonly y1: number
	readonly baseM: number
	readonly topM: number
	readonly nx: number
	readonly ny: number
	readonly rgb: readonly [number, number, number]
	readonly groupID: number
}

/**
 * Appends one extruded outward-facing wall quad (4 vertices and 2 screen-space CCW triangles).
 */
export function appendPackedWallQuad(mesh: PackedBuildingMesh, quad: PackedWallQuadInput): void {
	ensureVertexCapacity(mesh, 4)
	ensureIndexCapacity(mesh, 6)

	const x0S = clampInt(quad.x0 * BUILDING_XY_SCALE, 0, MAX_UINT16)
	const y0S = clampInt(quad.y0 * BUILDING_XY_SCALE, 0, MAX_UINT16)
	const x1S = clampInt(quad.x1 * BUILDING_XY_SCALE, 0, MAX_UINT16)
	const y1S = clampInt(quad.y1 * BUILDING_XY_SCALE, 0, MAX_UINT16)
	const baseS = clampInt(quad.baseM * BUILDING_ALT_SCALE, 0, MAX_UINT16)
	const topS = clampInt(quad.topM * BUILDING_ALT_SCALE, 0, MAX_UINT16)
	const grpS = clampInt(quad.groupID, 0, MAX_UINT16)
	const nxB = clampInt(quad.nx * NORMAL_BYTE_SCALE, -NORMAL_BYTE_SCALE, NORMAL_BYTE_SCALE)
	const nyB = clampInt(quad.ny * NORMAL_BYTE_SCALE, -NORMAL_BYTE_SCALE, NORMAL_BYTE_SCALE)
	const rB = clampInt(quad.rgb[0] * COLOR_BYTE_SCALE, 0, COLOR_BYTE_SCALE)
	const gB = clampInt(quad.rgb[1] * COLOR_BYTE_SCALE, 0, COLOR_BYTE_SCALE)
	const bB = clampInt(quad.rgb[2] * COLOR_BYTE_SCALE, 0, COLOR_BYTE_SCALE)

	const v0 = mesh.vertexCount
	const { vertexUint16: u16, vertexInt8: i8, vertexUint8: u8 } = mesh

	const corners: ReadonlyArray<readonly [number, number, number]> = [
		[x0S, y0S, baseS],
		[x1S, y1S, baseS],
		[x1S, y1S, topS],
		[x0S, y0S, topS],
	]

	for (let k = 0; k < corners.length; k++) {
		const idx = v0 + k
		const sOff = idx * SHORTS_PER_VERTEX
		const bOff = idx * BUILDING_VERTEX_BYTES
		const corner = corners[k]!
		u16[sOff] = corner[0]
		u16[sOff + 1] = corner[1]
		u16[sOff + 2] = corner[2]
		u16[sOff + 3] = grpS
		i8[bOff + 8] = nxB
		i8[bOff + 9] = nyB
		i8[bOff + 10] = 0
		i8[bOff + 11] = 0
		u8[bOff + 12] = rB
		u8[bOff + 13] = gB
		u8[bOff + 14] = bB
		u8[bOff + 15] = FULL_ALPHA_BYTE
	}

	mesh.vertexCount = v0 + 4

	const off = mesh.indexCount
	mesh.indices[off] = v0
	mesh.indices[off + 1] = v0 + 3
	mesh.indices[off + 2] = v0 + 2
	mesh.indices[off + 3] = v0
	mesh.indices[off + 4] = v0 + 2
	mesh.indices[off + 5] = v0 + 1
	mesh.indexCount = off + 6
}

/**
 * Appends one upward-facing roof vertex with normal `(0, 0, 1)` and returns its vertex index.
 */
export function appendPackedRoofVertex(
	mesh: PackedBuildingMesh,
	x: number,
	y: number,
	topM: number,
	rgb: readonly [number, number, number],
	groupID: number
): number {
	ensureVertexCapacity(mesh, 1)

	const idx = mesh.vertexCount++
	const sOff = idx * SHORTS_PER_VERTEX
	const bOff = idx * BUILDING_VERTEX_BYTES

	mesh.vertexUint16[sOff] = clampInt(x * BUILDING_XY_SCALE, 0, MAX_UINT16)
	mesh.vertexUint16[sOff + 1] = clampInt(y * BUILDING_XY_SCALE, 0, MAX_UINT16)
	mesh.vertexUint16[sOff + 2] = clampInt(topM * BUILDING_ALT_SCALE, 0, MAX_UINT16)
	mesh.vertexUint16[sOff + 3] = clampInt(groupID, 0, MAX_UINT16)

	mesh.vertexInt8[bOff + 8] = 0
	mesh.vertexInt8[bOff + 9] = 0
	mesh.vertexInt8[bOff + 10] = NORMAL_BYTE_SCALE
	mesh.vertexInt8[bOff + 11] = 0

	mesh.vertexUint8[bOff + 12] = clampInt(rgb[0] * COLOR_BYTE_SCALE, 0, COLOR_BYTE_SCALE)
	mesh.vertexUint8[bOff + 13] = clampInt(rgb[1] * COLOR_BYTE_SCALE, 0, COLOR_BYTE_SCALE)
	mesh.vertexUint8[bOff + 14] = clampInt(rgb[2] * COLOR_BYTE_SCALE, 0, COLOR_BYTE_SCALE)
	mesh.vertexUint8[bOff + 15] = FULL_ALPHA_BYTE

	return idx
}

/**
 * Appends one indexed triangle `(a, b, c)` into the mesh's index buffer.
 */
export function appendPackedTriangle(mesh: PackedBuildingMesh, a: number, b: number, c: number): void {
	ensureIndexCapacity(mesh, 3)

	const off = mesh.indexCount
	mesh.indices[off] = a
	mesh.indices[off + 1] = b
	mesh.indices[off + 2] = c
	mesh.indexCount = off + 3
}

/**
 * Produces trimmed GPU upload buffers, narrowing indices to `Uint16Array` whenever `vertexCount <= 65535`.
 */
export function finalizePackedBuildingMesh(mesh: PackedBuildingMesh): FinalizedBuildingMesh {
	const byteLength = mesh.vertexCount * BUILDING_VERTEX_BYTES
	const vertices = new Uint8Array(mesh.vertexBytes.slice(0, byteLength))
	const usesUint16Indices = mesh.vertexCount <= MAX_UINT16 + 1

	const indices = usesUint16Indices
		? new Uint16Array(mesh.indices.subarray(0, mesh.indexCount))
		: mesh.indices.slice(0, mesh.indexCount)

	return {
		vertices,
		indices,
		indexCount: mesh.indexCount,
		usesUint16Indices,
	}
}
