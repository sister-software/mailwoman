// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure PNG Terrarium elevation decoder and ENU terrain mesh builder for Blender scene exports.
 *
 * Decodes AWS/Mapzen Terrarium RGB tiles (`(R * 256 + G + B / 256) - 32768`) using the standard
 * Web Streams `DecompressionStream("deflate")` without external native image dependencies.
 */

import { type ENUFrame, enuToGLTF, tileUnitToENU } from "./enu.ts"
import type { GLBPrimitiveSpec } from "./glb-writer.ts"

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const COLOR_TYPE_RGB = 2
const COLOR_TYPE_RGBA = 6
const BIT_DEPTH_8 = 8
const FILTER_NONE = 0
const FILTER_SUB = 1
const FILTER_UP = 2
const FILTER_AVERAGE = 3
const FILTER_TYPE4 = 4
const TERRARIUM_OFFSET = 32_768
const CHUNK_HEADER_BYTES = 8
const CHUNK_CRC_BYTES = 4

/**
 * Decoded Terrarium elevation grid in meters above sea level.
 */
export interface DecodedTerrariumTile {
	readonly width: number
	readonly height: number
	readonly elevations: Float32Array
}

/**
 * Positioned Terrarium elevation tile ready for ENU mesh generation.
 */
export interface TerrariumTileInput {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly decoded: DecodedTerrariumTile
}

function pngType4Predictor(a: number, b: number, c: number): number {
	const p = a + b - c
	const pa = Math.abs(p - a)
	const pb = Math.abs(p - b)
	const pc = Math.abs(p - c)

	if (pa <= pb && pa <= pc) return a

	if (pb <= pc) return b

	return c
}

async function inflateZlib(compressed: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([compressed.slice()]).stream().pipeThrough(new DecompressionStream("deflate"))

	return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Decodes a 24-bit RGB or 32-bit RGBA PNG Terrarium elevation tile into float32 meters.
 *
 * @throws When the input isn't a valid 8-bit RGB/RGBA PNG.
 */
export async function decodeTerrariumPNG(bytes: Uint8Array): Promise<DecodedTerrariumTile> {
	if (bytes.byteLength < PNG_SIGNATURE.length) {
		throw new Error("Terrarium PNG is truncated.")
	}

	for (let i = 0; i < PNG_SIGNATURE.length; i++) {
		if (bytes[i] !== PNG_SIGNATURE[i]) {
			throw new Error("Input does not start with a valid PNG signature.")
		}
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let offset = PNG_SIGNATURE.length
	let width = 0
	let height = 0
	let channels = 0
	const idatChunks: Uint8Array[] = []

	while (offset + CHUNK_HEADER_BYTES + CHUNK_CRC_BYTES <= bytes.byteLength) {
		const len = view.getUint32(offset, false)
		const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!)
		const dataStart = offset + CHUNK_HEADER_BYTES
		const dataEnd = dataStart + len

		if (dataEnd + CHUNK_CRC_BYTES > bytes.byteLength) {
			throw new Error(`PNG chunk ${type} exceeds buffer bounds.`)
		}

		if (type === "IHDR") {
			width = view.getUint32(dataStart, false)
			height = view.getUint32(dataStart + 4, false)
			const bitDepth = bytes[dataStart + 8]!
			const colorType = bytes[dataStart + 9]!

			if (bitDepth !== BIT_DEPTH_8 || (colorType !== COLOR_TYPE_RGB && colorType !== COLOR_TYPE_RGBA)) {
				throw new Error(`Unsupported Terrarium PNG format: bitDepth=${bitDepth}, colorType=${colorType}.`)
			}

			channels = colorType === COLOR_TYPE_RGBA ? 4 : 3
		} else if (type === "IDAT") {
			idatChunks.push(bytes.subarray(dataStart, dataEnd))
		} else if (type === "IEND") {
			break
		}

		offset = dataEnd + CHUNK_CRC_BYTES
	}

	if (!width || !height || !channels || !idatChunks.length) {
		throw new Error("Terrarium PNG is missing IHDR or IDAT chunks.")
	}

	const totalIDAT = idatChunks.reduce((sum, c) => sum + c.byteLength, 0)
	const joined = new Uint8Array(totalIDAT)
	let writeAt = 0

	for (const chunk of idatChunks) {
		joined.set(chunk, writeAt)
		writeAt += chunk.byteLength
	}

	const raw = await inflateZlib(joined)
	const stride = width * channels
	const recon = new Uint8Array(height * stride)

	for (let row = 0; row < height; row++) {
		const filter = raw[row * (stride + 1)]!
		const srcOff = row * (stride + 1) + 1
		const dstOff = row * stride

		for (let i = 0; i < stride; i++) {
			const x = raw[srcOff + i]!
			const a = i >= channels ? recon[dstOff + i - channels]! : 0
			const b = row > 0 ? recon[dstOff - stride + i]! : 0
			const c = row > 0 && i >= channels ? recon[dstOff - stride + i - channels]! : 0

			let val = x

			if (filter === FILTER_SUB) {
				val = (x + a) & 0xff
			} else if (filter === FILTER_UP) {
				val = (x + b) & 0xff
			} else if (filter === FILTER_AVERAGE) {
				val = (x + ((a + b) >>> 1)) & 0xff
			} else if (filter === FILTER_TYPE4) {
				val = (x + pngType4Predictor(a, b, c)) & 0xff
			} else if (filter !== FILTER_NONE) {
				throw new Error(`Unsupported PNG scanline filter type ${filter}.`)
			}

			recon[dstOff + i] = val
		}
	}

	const elevations = new Float32Array(width * height)

	for (let p = 0; p < width * height; p++) {
		const idx = p * channels
		const r = recon[idx]!
		const g = recon[idx + 1]!
		const b = recon[idx + 2]!
		elevations[p] = r * 256 + g + b / 256 - TERRARIUM_OFFSET
	}

	return { width, height, elevations }
}

const DEG_TO_RAD = Math.PI / 180
const TERRAIN_CLIP_PADDING = 1.15

/**
 * Samples terrain elevation in meters above sea level via bilinear interpolation across
 * decoded Terrarium tiles, indexing pixels by `(width - 1)` / `(height - 1)` to match
 * {@link buildTerrainPrimitive} and applying the same non-negative sea-level clamping.
 *
 * Returns `0` when `tiles` is empty or lacks coverage for `(lonDeg, latDeg)`.
 */
export function sampleTerrariumElevation(tiles: readonly TerrariumTileInput[], lonDeg: number, latDeg: number): number {
	if (!tiles.length) return 0

	const clampedLat = Math.max(-85.051129, Math.min(85.051129, latDeg))
	const latRad = clampedLat * DEG_TO_RAD
	const mercXNorm = (lonDeg + 180) / 360
	const mercYNorm = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * 0.5

	for (const tile of tiles) {
		const scale = 2 ** tile.z
		const localX = mercXNorm * scale - tile.x
		const localY = mercYNorm * scale - tile.y

		if (localX < 0 || localX > 1 || localY < 0 || localY > 1) continue

		const { width, height, elevations } = tile.decoded

		if (width < 2 || height < 2) {
			return Math.max(0, elevations[0] ?? 0)
		}

		const u = localX * (width - 1)
		const v = localY * (height - 1)
		const x0 = Math.max(0, Math.min(width - 1, Math.floor(u)))
		const y0 = Math.max(0, Math.min(height - 1, Math.floor(v)))
		const x1 = Math.min(width - 1, x0 + 1)
		const y1 = Math.min(height - 1, y0 + 1)
		const tx = u - x0
		const ty = v - y0

		const e00 = Math.max(0, elevations[y0 * width + x0]!)
		const e10 = Math.max(0, elevations[y0 * width + x1]!)
		const e01 = Math.max(0, elevations[y1 * width + x0]!)
		const e11 = Math.max(0, elevations[y1 * width + x1]!)
		const top = e00 + (e10 - e00) * tx
		const bot = e01 + (e11 - e01) * tx

		return top + (bot - top) * ty
	}

	return 0
}

/**
 * Stitches decoded Terrarium tiles into a clipped, vertex-compacted ENU terrain mesh.
 */
export function buildTerrainPrimitive(
	tiles: readonly TerrariumTileInput[],
	frame: ENUFrame,
	radiusMeters: number,
	materialIndex: number,
	pixelStride = 1
): GLBPrimitiveSpec | null {
	const rawPositions: number[] = []
	const rawNormals: number[] = []
	const rawTexcoords: number[] = []
	const rawIndices: number[] = []
	const clipRadius = radiusMeters * TERRAIN_CLIP_PADDING

	for (const tile of tiles) {
		const { width, height, elevations } = tile.decoded
		const step = Math.max(1, pixelStride)
		const cols = Math.floor((width - 1) / step) + 1
		const rows = Math.floor((height - 1) / step) + 1
		const baseVertex = rawPositions.length / 3
		const gridENU: Array<readonly [number, number, number]> = []

		for (let r = 0; r < rows; r++) {
			const py = Math.min(height - 1, r * step)

			for (let c = 0; c < cols; c++) {
				const px = Math.min(width - 1, c * step)
				const elev = Math.max(0, elevations[py * width + px]!)
				const enu = tileUnitToENU(tile.z, tile.x, tile.y, px, py, elev, frame, width - 1)
				gridENU.push(enu)
				const g = enuToGLTF(enu[0], enu[1], enu[2])
				rawPositions.push(g[0], g[1], g[2])
				rawTexcoords.push(px / (width - 1), py / (height - 1))
			}
		}

		// Estimate smooth finite-difference normals per vertex.
		for (let r = 0; r < rows; r++) {
			for (let c = 0; c < cols; c++) {
				const left = gridENU[r * cols + Math.max(0, c - 1)]!
				const right = gridENU[r * cols + Math.min(cols - 1, c + 1)]!
				const up = gridENU[Math.max(0, r - 1) * cols + c]!
				const down = gridENU[Math.min(rows - 1, r + 1) * cols + c]!
				const dx = right[0] - left[0]
				const dzx = right[2] - left[2]
				const dy = up[1] - down[1]
				const dzy = up[2] - down[2]
				const nx = -dzx / Math.max(Math.abs(dx), 1e-3)
				const ny = -dzy / Math.max(Math.abs(dy), 1e-3)
				const inv = 1 / Math.hypot(nx, ny, 1)
				const nG = enuToGLTF(nx * inv, ny * inv, inv)
				rawNormals.push(nG[0], nG[1], nG[2])
			}
		}

		for (let r = 0; r < rows - 1; r++) {
			for (let c = 0; c < cols - 1; c++) {
				const i00 = r * cols + c
				const i10 = i00 + 1
				const i01 = i00 + cols
				const i11 = i01 + 1
				const p00 = gridENU[i00]!
				const p10 = gridENU[i10]!
				const p01 = gridENU[i01]!
				const p11 = gridENU[i11]!
				const cx = (p00[0] + p10[0] + p01[0] + p11[0]) * 0.25
				const cy = (p00[1] + p10[1] + p01[1] + p11[1]) * 0.25

				if (
					Math.hypot(cx, cy) > clipRadius &&
					Math.hypot(p00[0], p00[1]) > clipRadius &&
					Math.hypot(p10[0], p10[1]) > clipRadius &&
					Math.hypot(p01[0], p01[1]) > clipRadius &&
					Math.hypot(p11[0], p11[1]) > clipRadius
				) {
					continue
				}

				rawIndices.push(baseVertex + i00, baseVertex + i01, baseVertex + i10)
				rawIndices.push(baseVertex + i10, baseVertex + i01, baseVertex + i11)
			}
		}
	}

	if (!rawIndices.length) return null

	// Compact vertex, normal, and UV buffers to only vertices referenced by surviving quads.
	const rawVertexCount = rawPositions.length / 3
	const remap = new Int32Array(rawVertexCount).fill(-1)
	const positions: number[] = []
	const normals: number[] = []
	const texcoords: number[] = []
	const indices = new Uint32Array(rawIndices.length)
	let nextVertex = 0

	for (let i = 0; i < rawIndices.length; i++) {
		const oldIndex = rawIndices[i]!
		let mapped = remap[oldIndex]!

		if (mapped < 0) {
			mapped = nextVertex++
			remap[oldIndex] = mapped
			positions.push(rawPositions[oldIndex * 3]!, rawPositions[oldIndex * 3 + 1]!, rawPositions[oldIndex * 3 + 2]!)
			normals.push(rawNormals[oldIndex * 3]!, rawNormals[oldIndex * 3 + 1]!, rawNormals[oldIndex * 3 + 2]!)
			texcoords.push(rawTexcoords[oldIndex * 2]!, rawTexcoords[oldIndex * 2 + 1]!)
		}

		indices[i] = mapped
	}

	return {
		materialIndex,
		positions: new Float32Array(positions),
		normals: new Float32Array(normals),
		texcoords: new Float32Array(texcoords),
		indices,
	}
}
