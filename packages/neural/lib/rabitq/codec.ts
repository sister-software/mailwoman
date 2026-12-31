// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Extended RaBitQ (1-bit, 2-bit, 4-bit) and symmetric 8-bit (`int8`) binary index codec.
 *
 * Packs version-bound `RBQ1` payloads with zero `node:` imports for Node, Workers, and browsers.
 */

import {
	alignRaBitQ16,
	assertRaBitQHeaderMatches,
	assertValidBitDepth,
	encodeRaBitQHeader,
	RaBitQFormatError,
	raBitQCodeBytesPerRecord,
	RaBitQHeaderMismatchError,
	readRaBitQHeader,
	type RaBitQBitDepth,
	type RaBitQExpectedBinding,
	type RaBitQHeader,
} from "#rabitq/format"
import { rotateVector, type RaBitQRotation } from "#rabitq/rotation"

const MIN_NORM_SQ = 1e-24
const MIN_QUANT_EPS = 1e-12
const BYTE_VALUE_COUNT = 256
const INT8_MIN = -127
const INT8_MAX = 127
/**
 * Bit depth selector for symmetric per-vector `int8` quantization inside `RBQ1`.
 */
const INT8_BIT_DEPTH: RaBitQBitDepth = 8
const SCALE_SEARCH_FACTORS = [0.65, 0.8, 0.95, 1.1, 1.25, 1.45, 1.7, 2] as const

/**
 * Build parameters for {@link buildRaBitQIndex}.
 *
 * @public
 */
export interface BuildRaBitQIndexOpts {
	/**
	 * Stable integer record IDs aligned 1:1 with `vectors`.
	 */
	readonly recordIDs: ArrayLike<number>

	/**
	 * Database vectors (`recordIDs.length` vectors, each of length `rotation.dim`).
	 */
	readonly vectors: ReadonlyArray<ArrayLike<number>>

	/**
	 * Deterministic orthogonal rotation matrix applied to every database vector and query.
	 */
	readonly rotation: RaBitQRotation

	/**
	 * Quantization bit depth (`1`, `2`, `4`, or `8` for symmetric per-vector `int8`).
	 */
	readonly bitDepth: RaBitQBitDepth

	/**
	 * Version string of the encoder (`span-embed.mwn1`) that produced `vectors`.
	 */
	readonly encoderVersion: string

	/**
	 * Version string of the text normalizer paired with the encoder.
	 */
	readonly normalizerVersion: string

	/**
	 * Digest or snapshot identifier of the source atlas records indexed in this blob.
	 */
	readonly sourceSnapshotHash: string
}

/**
 * One ranked candidate returned by {@link RaBitQIndex.search}.
 *
 * @public
 */
export interface RaBitQSearchHit {
	readonly recordID: number
	readonly score: number
	readonly index: number
}

/**
 * Opened, header-validated `RBQ1` binary index ready for synchronous top-K cosine search.
 *
 * @public
 */
export interface RaBitQIndex {
	readonly header: RaBitQHeader
	readonly byteLength: number
	search(query: ArrayLike<number>, k: number): RaBitQSearchHit[]
}

/**
 * Normalizes `src` to unit L2 norm into `dst`.
 *
 * Zero vectors stay zero.
 */
function normalizeVector(src: ArrayLike<number>, dst: Float32Array): void {
	const dim = dst.length
	let normSq = 0

	for (let j = 0; j < dim; j++) {
		const v = src[j]!

		normSq += v * v
	}

	if (normSq <= MIN_NORM_SQ) {
		dst.fill(0)

		return
	}

	const inv = 1 / Math.sqrt(normSq)

	for (let j = 0; j < dim; j++) {
		dst[j] = src[j]! * inv
	}
}

/**
 * Quantizes a unit residual vector into `bitDepth`-bit symmetric grid codes (`0..2^B - 1`).
 *
 * Picks the scaling factor that maximizes cosine alignment and returns `<unitResidual, centeredCode>`.
 */
function quantizeUnitResidual(unitResidual: Float32Array, bitDepth: RaBitQBitDepth, codesOut: Uint8Array): number {
	const dim = unitResidual.length
	const levels = 1 << bitDepth
	const maxLevel = levels - 1
	const halfSpan = maxLevel * 0.5

	if (bitDepth === 1) {
		let rawDot = 0

		for (let j = 0; j < dim; j++) {
			const bit = unitResidual[j]! >= 0 ? 1 : 0

			codesOut[j] = bit
			rawDot += unitResidual[j]! * (bit - 0.5)
		}

		return rawDot
	}

	let maxAbs = 0

	for (let j = 0; j < dim; j++) {
		const a = Math.abs(unitResidual[j]!)

		if (a > maxAbs) {
			maxAbs = a
		}
	}

	if (maxAbs <= MIN_QUANT_EPS) {
		codesOut.fill(0)

		return 0
	}

	const baseScale = halfSpan / maxAbs
	let bestCosine = Number.NEGATIVE_INFINITY
	let bestRawDot = 0
	const candidateCodes = new Uint8Array(dim)

	for (const factor of SCALE_SEARCH_FACTORS) {
		const scale = baseScale * factor
		let dot = 0
		let codeNormSq = 0

		for (let j = 0; j < dim; j++) {
			const raw = Math.round(unitResidual[j]! * scale + halfSpan)
			const clamped = raw < 0 ? 0 : raw > maxLevel ? maxLevel : raw
			const centered = clamped - halfSpan

			candidateCodes[j] = clamped
			dot += unitResidual[j]! * centered
			codeNormSq += centered * centered
		}

		if (codeNormSq <= MIN_NORM_SQ) continue

		const cosine = dot / Math.sqrt(codeNormSq)

		if (cosine > bestCosine) {
			bestCosine = cosine
			bestRawDot = dot
			codesOut.set(candidateCodes)
		}
	}

	return bestRawDot
}

/**
 * Packs per-dimension `bitDepth`-bit codes (`0..2^B - 1`) into `dst[dstOffset..]`.
 */
function packCodes(unpacked: Uint8Array, bitDepth: RaBitQBitDepth, dst: Uint8Array, dstOffset: number): void {
	const dim = unpacked.length
	const valuesPerByte = 8 / bitDepth

	let byteIdx = 0

	for (let j = 0; j < dim; j += valuesPerByte) {
		let packed = 0

		for (let m = 0; m < valuesPerByte; m++) {
			const idx = j + m

			if (idx >= dim) break

			packed |= (unpacked[idx]! & ((1 << bitDepth) - 1)) << (m * bitDepth)
		}

		dst[dstOffset + byteIdx] = packed

		byteIdx++
	}
}

/**
 * Builds a 256-entry lookup table per packed byte for full float32 query precision during scan.
 */
function buildQueryLUT(queryResidual: Float32Array, bitDepth: RaBitQBitDepth): Float32Array {
	const dim = queryResidual.length
	const valuesPerByte = 8 / bitDepth
	const mask = (1 << bitDepth) - 1
	const halfSpan = mask * 0.5
	const bytesPerCode = raBitQCodeBytesPerRecord(dim, bitDepth)
	const lut = new Float32Array(bytesPerCode * BYTE_VALUE_COUNT)

	for (let b = 0; b < bytesPerCode; b++) {
		const baseDim = b * valuesPerByte
		const lutBase = b << 8

		for (let v = 0; v < BYTE_VALUE_COUNT; v++) {
			let acc = 0

			for (let m = 0; m < valuesPerByte; m++) {
				const d = baseDim + m

				if (d >= dim) break

				const code = (v >>> (m * bitDepth)) & mask

				acc += queryResidual[d]! * (code - halfSpan)
			}

			lut[lutBase + v] = acc
		}
	}

	return lut
}

function insertTopK(
	topScores: Float64Array,
	topIndices: Int32Array,
	filled: number,
	limit: number,
	score: number,
	index: number
): number {
	if (filled < limit) {
		let pos = filled

		while (pos > 0 && score > topScores[pos - 1]!) {
			topScores[pos] = topScores[pos - 1]!
			topIndices[pos] = topIndices[pos - 1]!

			pos--
		}

		topScores[pos] = score
		topIndices[pos] = index

		return filled + 1
	}

	if (score > topScores[limit - 1]!) {
		let pos = limit - 1

		while (pos > 0 && score > topScores[pos - 1]!) {
			topScores[pos] = topScores[pos - 1]!
			topIndices[pos] = topIndices[pos - 1]!

			pos--
		}

		topScores[pos] = score
		topIndices[pos] = index
	}

	return filled
}

function buildInt8RBQ1Payload(
	headerBytes: Uint8Array<ArrayBuffer>,
	headerByteLength: number,
	recordIDs: ArrayLike<number>,
	vectors: ReadonlyArray<ArrayLike<number>>,
	dim: number
): Uint8Array<ArrayBuffer> {
	const recordCount = recordIDs.length
	const recordIDsOffset = headerByteLength
	const scalesOffset = alignRaBitQ16(recordIDsOffset + recordCount * 4)
	const codesOffset = alignRaBitQ16(scalesOffset + recordCount * 4)
	const totalBytes = alignRaBitQ16(codesOffset + recordCount * dim)

	const out = new Uint8Array(new ArrayBuffer(totalBytes))
	const view = new DataView(out.buffer)
	const int8Codes = new Int8Array(out.buffer, codesOffset, recordCount * dim)
	const unitBuf = new Float32Array(dim)

	out.set(headerBytes, 0)

	for (let i = 0; i < recordCount; i++) {
		const id = recordIDs[i]!

		if (!Number.isInteger(id) || id < 0 || id > 0xff_ff_ff_ff) {
			throw new RaBitQFormatError(`recordIDs[${i}] (${id}) must be a uint32 integer`)
		}

		const vec = vectors[i]!

		if (vec.length !== dim) {
			throw new RaBitQFormatError(`vector ${i} has length ${vec.length}; expected ${dim}`)
		}

		view.setUint32(recordIDsOffset + i * 4, id >>> 0, true)
		normalizeVector(vec, unitBuf)

		let maxAbs = 0

		for (let j = 0; j < dim; j++) {
			const a = Math.abs(unitBuf[j]!)

			if (a > maxAbs) {
				maxAbs = a
			}
		}

		const scale = maxAbs > MIN_QUANT_EPS ? maxAbs / INT8_MAX : 0

		view.setFloat32(scalesOffset + i * 4, scale, true)

		if (scale > 0) {
			const invScale = 1 / scale
			const base = i * dim

			for (let j = 0; j < dim; j++) {
				const qVal = Math.round(unitBuf[j]! * invScale)

				int8Codes[base + j] = qVal < INT8_MIN ? INT8_MIN : qVal > INT8_MAX ? INT8_MAX : qVal
			}
		}
	}

	return out
}

/**
 * Builds a compact, 16-byte-aligned, version-bound `RBQ1` binary index buffer from `opts`.
 *
 * @public
 */
export function buildRaBitQIndex(opts: BuildRaBitQIndexOpts): Uint8Array<ArrayBuffer> {
	const { recordIDs, vectors, rotation, bitDepth } = opts

	assertValidBitDepth(bitDepth)

	const recordCount = recordIDs.length

	if (vectors.length !== recordCount) {
		throw new RaBitQFormatError(`recordIDs length (${recordCount}) does not match vectors length (${vectors.length})`)
	}

	const dim = rotation.dim

	const { bytes: headerBytes, headerByteLength } = encodeRaBitQHeader({
		encoderVersion: opts.encoderVersion,
		normalizerVersion: opts.normalizerVersion,
		rotationSeedHash: rotation.seedHash,
		bitDepth,
		dim,
		recordCount,
		sourceSnapshotHash: opts.sourceSnapshotHash,
		flags: 0,
	})

	if (bitDepth === INT8_BIT_DEPTH) {
		return buildInt8RBQ1Payload(headerBytes, headerByteLength, recordIDs, vectors, dim)
	}

	// Normalize and rotate all database vectors first so we can compute the exact rotated centroid.
	const rotated = new Float32Array(recordCount * dim)
	const centroid = new Float32Array(dim)
	const unitBuf = new Float32Array(dim)
	const rotBuf = new Float32Array(dim)

	for (let i = 0; i < recordCount; i++) {
		const vec = vectors[i]!

		if (vec.length !== dim) {
			throw new RaBitQFormatError(`vector ${i} has length ${vec.length}; expected ${dim}`)
		}

		normalizeVector(vec, unitBuf)
		rotateVector(rotation, unitBuf, rotBuf)
		rotated.set(rotBuf, i * dim)

		for (let j = 0; j < dim; j++) {
			centroid[j]! += rotBuf[j]!
		}
	}

	if (recordCount > 0) {
		const invCount = 1 / recordCount

		for (let j = 0; j < dim; j++) {
			centroid[j]! *= invCount
		}
	}

	const bytesPerCode = raBitQCodeBytesPerRecord(dim, bitDepth)
	const centroidOffset = headerByteLength
	const recordIDsOffset = alignRaBitQ16(centroidOffset + dim * 4)
	const centroidDotsOffset = alignRaBitQ16(recordIDsOffset + recordCount * 4)
	const factorsOffset = alignRaBitQ16(centroidDotsOffset + recordCount * 4)
	const codesOffset = alignRaBitQ16(factorsOffset + recordCount * 4)
	const totalBytes = alignRaBitQ16(codesOffset + recordCount * bytesPerCode)

	const out = new Uint8Array(new ArrayBuffer(totalBytes))
	const view = new DataView(out.buffer)

	out.set(headerBytes, 0)

	for (let j = 0; j < dim; j++) {
		view.setFloat32(centroidOffset + j * 4, centroid[j]!, true)
	}

	const residual = new Float32Array(dim)
	const unitResidual = new Float32Array(dim)
	const unpackedCodes = new Uint8Array(dim)

	for (let i = 0; i < recordCount; i++) {
		const id = recordIDs[i]!

		if (!Number.isInteger(id) || id < 0 || id > 0xff_ff_ff_ff) {
			throw new RaBitQFormatError(`recordIDs[${i}] (${id}) must be a uint32 integer`)
		}

		view.setUint32(recordIDsOffset + i * 4, id >>> 0, true)

		const base = i * dim
		let normSq = 0
		let centroidDot = 0

		for (let j = 0; j < dim; j++) {
			const r = rotated[base + j]! - centroid[j]!

			residual[j] = r
			normSq += r * r
			centroidDot += centroid[j]! * r
		}

		view.setFloat32(centroidDotsOffset + i * 4, centroidDot, true)

		if (normSq <= MIN_NORM_SQ) {
			view.setFloat32(factorsOffset + i * 4, 0, true)
			unpackedCodes.fill(0)
			packCodes(unpackedCodes, bitDepth, out, codesOffset + i * bytesPerCode)

			continue
		}

		const residualNorm = Math.sqrt(normSq)
		const invNorm = 1 / residualNorm

		for (let j = 0; j < dim; j++) {
			unitResidual[j] = residual[j]! * invNorm
		}

		const codeDot = quantizeUnitResidual(unitResidual, bitDepth, unpackedCodes)
		const factor = codeDot > MIN_QUANT_EPS ? residualNorm / codeDot : 0

		view.setFloat32(factorsOffset + i * 4, factor, true)
		packCodes(unpackedCodes, bitDepth, out, codesOffset + i * bytesPerCode)
	}

	return out
}

function readLittleEndianFloat32Slice(bytes: Uint8Array, offset: number, count: number): Float32Array {
	const view = new DataView(bytes.buffer, bytes.byteOffset + offset, count * 4)
	const arr = new Float32Array(count)

	for (let i = 0; i < count; i++) {
		arr[i] = view.getFloat32(i * 4, true)
	}

	return arr
}

function readLittleEndianUint32Slice(bytes: Uint8Array, offset: number, count: number): Uint32Array {
	const view = new DataView(bytes.buffer, bytes.byteOffset + offset, count * 4)
	const arr = new Uint32Array(count)

	for (let i = 0; i < count; i++) {
		arr[i] = view.getUint32(i * 4, true)
	}

	return arr
}

/**
 * Opens an `RBQ1` binary index, validating both container framing and version-binding header fields.
 *
 * Throws {@link RaBitQHeaderMismatchError} if any bound field (`encoderVersion`, `normalizerVersion`,
 * `rotationSeedHash`, `bitDepth`, `sourceSnapshotHash`, or `dim`) differs from `expected` or `rotation`.
 *
 * @public
 */
export function openRaBitQIndex(
	bytes: Uint8Array,
	expected: RaBitQExpectedBinding,
	rotation: RaBitQRotation
): RaBitQIndex {
	const header = readRaBitQHeader(bytes)

	assertRaBitQHeaderMatches(header, expected)

	if (rotation.seedHash !== header.rotationSeedHash || rotation.dim !== header.dim) {
		const mismatches: Array<{ field: "rotationSeedHash" | "dim"; expected: string | number; actual: string | number }> =
			[]

		if (rotation.seedHash !== header.rotationSeedHash) {
			mismatches.push({
				field: "rotationSeedHash",
				expected: rotation.seedHash,
				actual: header.rotationSeedHash,
			})
		}

		if (rotation.dim !== header.dim) {
			mismatches.push({
				field: "dim",
				expected: rotation.dim,
				actual: header.dim,
			})
		}

		throw new RaBitQHeaderMismatchError(
			header,
			{ ...expected, rotationSeedHash: rotation.seedHash, dim: rotation.dim },
			mismatches
		)
	}

	const { dim, recordCount, bitDepth, headerByteLength } = header

	if (bitDepth === INT8_BIT_DEPTH) {
		const recordIDsOffset = headerByteLength
		const scalesOffset = alignRaBitQ16(recordIDsOffset + recordCount * 4)
		const codesOffset = alignRaBitQ16(scalesOffset + recordCount * 4)
		const requiredBytes = codesOffset + recordCount * dim

		if (bytes.byteLength < requiredBytes) {
			throw new RaBitQFormatError(
				`RaBitQ payload truncated: buffer has ${bytes.byteLength} bytes, requires at least ${requiredBytes}`
			)
		}

		const recordIDs = readLittleEndianUint32Slice(bytes, recordIDsOffset, recordCount)
		const scales = readLittleEndianFloat32Slice(bytes, scalesOffset, recordCount)
		const int8Codes = new Int8Array(bytes.buffer, bytes.byteOffset + codesOffset, recordCount * dim)
		const queryUnit = new Float32Array(dim)

		return {
			header,
			byteLength: bytes.byteLength,
			search(query: ArrayLike<number>, k: number): RaBitQSearchHit[] {
				if (query.length !== dim) {
					throw new RangeError(`query length ${query.length} does not match index dim ${dim}`)
				}

				if (recordCount === 0 || k <= 0) {
					return []
				}

				const limit = Math.min(Math.floor(k), recordCount)

				normalizeVector(query, queryUnit)

				const topScores = new Float64Array(limit)
				const topIndices = new Int32Array(limit)
				let filled = 0

				for (let i = 0; i < recordCount; i++) {
					const codeBase = i * dim
					let dot = 0

					for (let j = 0; j < dim; j++) {
						dot += queryUnit[j]! * int8Codes[codeBase + j]!
					}

					filled = insertTopK(topScores, topIndices, filled, limit, scales[i]! * dot, i)
				}

				const hits: RaBitQSearchHit[] = new Array(filled)

				for (let i = 0; i < filled; i++) {
					const idx = topIndices[i]!

					hits[i] = {
						recordID: recordIDs[idx]!,
						score: topScores[i]!,
						index: idx,
					}
				}

				return hits
			},
		}
	}

	const bytesPerCode = raBitQCodeBytesPerRecord(dim, bitDepth)
	const centroidOffset = headerByteLength
	const recordIDsOffset = alignRaBitQ16(centroidOffset + dim * 4)
	const centroidDotsOffset = alignRaBitQ16(recordIDsOffset + recordCount * 4)
	const factorsOffset = alignRaBitQ16(centroidDotsOffset + recordCount * 4)
	const codesOffset = alignRaBitQ16(factorsOffset + recordCount * 4)
	const requiredBytes = codesOffset + recordCount * bytesPerCode

	if (bytes.byteLength < requiredBytes) {
		throw new RaBitQFormatError(
			`RaBitQ payload truncated: buffer has ${bytes.byteLength} bytes, requires at least ${requiredBytes}`
		)
	}

	const centroid = readLittleEndianFloat32Slice(bytes, centroidOffset, dim)
	const recordIDs = readLittleEndianUint32Slice(bytes, recordIDsOffset, recordCount)
	const centroidDots = readLittleEndianFloat32Slice(bytes, centroidDotsOffset, recordCount)
	const factors = readLittleEndianFloat32Slice(bytes, factorsOffset, recordCount)
	const codes = bytes.subarray(codesOffset, codesOffset + recordCount * bytesPerCode)

	const queryUnit = new Float32Array(dim)
	const queryRotated = new Float32Array(dim)
	const queryResidual = new Float32Array(dim)

	return {
		header,
		byteLength: bytes.byteLength,
		search(query: ArrayLike<number>, k: number): RaBitQSearchHit[] {
			if (query.length !== dim) {
				throw new RangeError(`query length ${query.length} does not match index dim ${dim}`)
			}

			if (recordCount === 0 || k <= 0) {
				return []
			}

			const limit = Math.min(Math.floor(k), recordCount)

			normalizeVector(query, queryUnit)
			rotateVector(rotation, queryUnit, queryRotated)

			let queryCentroidDot = 0

			for (let j = 0; j < dim; j++) {
				const qVal = queryRotated[j]!
				const cVal = centroid[j]!

				queryCentroidDot += qVal * cVal
				queryResidual[j] = qVal - cVal
			}

			const lut = buildQueryLUT(queryResidual, bitDepth)

			// Maintain a compact sorted top-K buffer without allocating a full-corpus object array.
			const topScores = new Float64Array(limit)
			const topIndices = new Int32Array(limit)
			let filled = 0

			for (let i = 0; i < recordCount; i++) {
				const codeBase = i * bytesPerCode
				let dot = 0

				for (let b = 0; b < bytesPerCode; b++) {
					dot += lut[(b << 8) | codes[codeBase + b]!]!
				}

				const score = queryCentroidDot + centroidDots[i]! + factors[i]! * dot

				filled = insertTopK(topScores, topIndices, filled, limit, score, i)
			}

			const hits: RaBitQSearchHit[] = new Array(filled)

			for (let i = 0; i < filled; i++) {
				const idx = topIndices[i]!

				hits[i] = {
					recordID: recordIDs[idx]!,
					score: topScores[i]!,
					index: idx,
				}
			}

			return hits
		},
	}
}
