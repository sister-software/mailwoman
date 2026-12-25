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
const CHUNK_TYPE_BYTES = 4
const CRC_TABLE_SIZE = 256
const BITS_PER_BYTE = 8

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

/**
 * Encodes a flat elevation grid into an uncompressed-filter RGB Terrarium PNG for tests and tools.
 */
export async function encodeTerrariumPNG(width: number, height: number, elevations: Float32Array): Promise<Uint8Array> {
	const stride = width * 3
	const raw = new Uint8Array(height * (stride + 1))

	for (let y = 0; y < height; y++) {
		const dstRow = y * (stride + 1)
		raw[dstRow] = FILTER_NONE

		for (let x = 0; x < width; x++) {
			const elev = elevations[y * width + x]! + TERRARIUM_OFFSET
			const clamped = Math.max(0, Math.min(65_535.996, elev))
			const r = Math.floor(clamped / 256)
			const rem = clamped - r * 256
			const g = Math.floor(rem)
			const b = Math.round((rem - g) * 256) & 0xff
			const off = dstRow + 1 + x * 3
			raw[off] = r & 0xff
			raw[off + 1] = g & 0xff
			raw[off + 2] = b
		}
	}

	const deflated = new Uint8Array(
		await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer()
	)

	const crcTable = new Uint32Array(CRC_TABLE_SIZE)

	for (let n = 0; n < CRC_TABLE_SIZE; n++) {
		let c = n

		for (let k = 0; k < BITS_PER_BYTE; k++) {
			c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1
		}

		crcTable[n] = c >>> 0
	}

	const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
		const out = new Uint8Array(CHUNK_HEADER_BYTES + data.byteLength + CHUNK_CRC_BYTES)
		const view = new DataView(out.buffer)
		view.setUint32(0, data.byteLength, false)

		for (let i = 0; i < CHUNK_TYPE_BYTES; i++) {
			out[4 + i] = type.charCodeAt(i)
		}

		out.set(data, CHUNK_HEADER_BYTES)

		let crc = 0xff_ff_ff_ff

		for (let i = 4; i < CHUNK_HEADER_BYTES + data.byteLength; i++) {
			crc = crcTable[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8)
		}

		view.setUint32(CHUNK_HEADER_BYTES + data.byteLength, (crc ^ 0xff_ff_ff_ff) >>> 0, false)

		return out
	}

	const ihdr = new Uint8Array(13)
	const ihdrView = new DataView(ihdr.buffer)
	ihdrView.setUint32(0, width, false)
	ihdrView.setUint32(4, height, false)
	ihdr[8] = BIT_DEPTH_8
	ihdr[9] = COLOR_TYPE_RGB

	const parts = [
		new Uint8Array(PNG_SIGNATURE),
		makeChunk("IHDR", ihdr),
		makeChunk("IDAT", deflated),
		makeChunk("IEND", new Uint8Array(0)),
	]

	const total = parts.reduce((sum, p) => sum + p.byteLength, 0)
	const png = new Uint8Array(total)
	let at = 0

	for (const part of parts) {
		png.set(part, at)
		at += part.byteLength
	}

	return png
}

/**
 * Stitches decoded Terrarium tiles into a single ENU terrain primitive with smooth vertex normals and UVs.
 */
export function buildTerrainPrimitive(
	tiles: readonly TerrariumTileInput[],
	frame: ENUFrame,
	radiusMeters: number,
	materialIndex: number,
	pixelStride = 4
): GLBPrimitiveSpec | null {
	const positions: number[] = []
	const normals: number[] = []
	const texcoords: number[] = []
	const indices: number[] = []

	for (const tile of tiles) {
		const { width, height, elevations } = tile.decoded
		const step = Math.max(1, pixelStride)
		const cols = Math.floor((width - 1) / step) + 1
		const rows = Math.floor((height - 1) / step) + 1
		const baseVertex = positions.length / 3
		const gridENU: Array<readonly [number, number, number]> = []

		for (let r = 0; r < rows; r++) {
			const py = Math.min(height - 1, r * step)

			for (let c = 0; c < cols; c++) {
				const px = Math.min(width - 1, c * step)
				const elev = Math.max(0, elevations[py * width + px]!)
				const enu = tileUnitToENU(tile.z, tile.x, tile.y, px, py, elev, frame, width - 1)
				gridENU.push(enu)
				const g = enuToGLTF(enu[0], enu[1], enu[2])
				positions.push(g[0], g[1], g[2])
				texcoords.push(px / (width - 1), py / (height - 1))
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
				normals.push(nG[0], nG[1], nG[2])
			}
		}

		for (let r = 0; r < rows - 1; r++) {
			for (let c = 0; c < cols - 1; c++) {
				const i00 = r * cols + c
				const i10 = i00 + 1
				const i01 = i00 + cols
				const i11 = i01 + 1
				const p = gridENU[i00]!

				if (Math.hypot(p[0], p[1]) > radiusMeters * 1.35) continue

				indices.push(baseVertex + i00, baseVertex + i01, baseVertex + i10)
				indices.push(baseVertex + i10, baseVertex + i01, baseVertex + i11)
			}
		}
	}

	if (!indices.length) return null

	return {
		materialIndex,
		positions: new Float32Array(positions),
		normals: new Float32Array(normals),
		texcoords: new Float32Array(texcoords),
		indices: new Uint32Array(indices),
	}
}
