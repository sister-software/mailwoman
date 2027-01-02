// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure TypeScript decoder for `MWC1` regional custom mesh tiles (`z15`).
 *
 * Copies vertex and index slices into fresh buffers for zero-copy WebGL2 upload.
 */

const MWC1_MAGIC = "MWC1"
const MWC1_VERSION = 1
const MWC1_HEADER_BYTES = 20
const MWC1_FLAG_SUPPRESSED_IDS = 0x01
const MWC1_FLAG_U32_INDICES = 0x02

/**
 * Fixed byte stride per quantized `MWC1` vertex record.
 */
export const MWC1_VERTEX_STRIDE = 16

/**
 * Tile-local horizontal coordinate extent per `z15` tile (`2 * 8192`).
 */
export const MWC1_EXTENT = 16_384

/**
 * Scale factor converting `MWC1` tile-local units (`16384`) into MapLibre `projectTileFor3D` units (`8192`).
 */
export const MWC1_TO_MAPLIBRE_SCALE = 0.5

/**
 * One decoded `MWC1` tile ready for zero-copy GPU buffer upload.
 */
export interface DecodedMWC1Tile {
	readonly version: number
	readonly flags: number
	readonly zScaleMm: number
	readonly vertexCount: number
	readonly indexCount: number
	readonly isU32Indices: boolean
	readonly suppressedAssemblyIDs: readonly number[]
	readonly vertices: Uint8Array<ArrayBuffer>
	readonly indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>
}

/**
 * Decodes raw decompressed `MWC1` tile bytes and validates header and exact buffer lengths.
 */
export function decodeMWC1Tile(bytes: ArrayBuffer | Uint8Array): DecodedMWC1Tile {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)

	if (u8.byteLength < MWC1_HEADER_BYTES) {
		throw new Error(`MWC1 tile too short: ${u8.byteLength} bytes`)
	}

	const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
	const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))

	if (magic !== MWC1_MAGIC) {
		throw new Error(`Expected MWC1 magic, got ${magic}`)
	}

	const version = view.getUint16(4, true)

	if (version !== MWC1_VERSION) {
		throw new Error(`Unsupported MWC1 version ${version}`)
	}

	const flags = view.getUint16(6, true)
	const zScaleMm = view.getUint16(8, true)

	if (zScaleMm < 1) {
		throw new Error(`Invalid MWC1 zScaleMm: ${zScaleMm}`)
	}

	const vertexCount = view.getUint32(12, true)
	const indexCount = view.getUint32(16, true)
	const isU32Indices = (flags & MWC1_FLAG_U32_INDICES) !== 0
	let at = MWC1_HEADER_BYTES

	const suppressedAssemblyIDs: number[] = []

	if (flags & MWC1_FLAG_SUPPRESSED_IDS) {
		if (at + 4 > u8.byteLength) {
			throw new Error("MWC1 tile truncated in suppression count")
		}

		const count = view.getUint32(at, true)
		at += 4

		if (at + count * 8 > u8.byteLength) {
			throw new Error("MWC1 tile truncated in suppression ID list")
		}

		for (let i = 0; i < count; i++, at += 8) {
			suppressedAssemblyIDs.push(view.getFloat64(at, true))
		}
	}

	const vertexBytes = vertexCount * MWC1_VERTEX_STRIDE
	const indexBytes = indexCount * (isU32Indices ? 4 : 2)

	if (at + vertexBytes + indexBytes !== u8.byteLength) {
		throw new Error(`MWC1 tile length mismatch: expected ${at + vertexBytes + indexBytes}, got ${u8.byteLength}`)
	}

	const vertices = new Uint8Array(new ArrayBuffer(vertexBytes))
	vertices.set(u8.subarray(at, at + vertexBytes))
	at += vertexBytes

	const indexBuffer = new ArrayBuffer(indexBytes)
	new Uint8Array(indexBuffer).set(u8.subarray(at, at + indexBytes))
	const indices = isU32Indices ? new Uint32Array(indexBuffer) : new Uint16Array(indexBuffer)

	return {
		version,
		flags,
		zScaleMm,
		vertexCount,
		indexCount,
		isU32Indices,
		suppressedAssemblyIDs,
		vertices,
		indices,
	}
}
