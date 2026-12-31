// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Version-bound binary header codec (`RBQ1`) and mismatch errors for RaBitQ indexes.
 *
 * Every blob binds encoder, normalizer, rotation hash, bit depth, dim, and snapshot.
 * Readers validate those fields before scoring so incompatible indexes fall back.
 * Imports no `node:` modules.
 */

/**
 * Four-byte ASCII magic prefix identifying a Mailwoman RaBitQ binary index (`RBQ1`).
 *
 * @public
 */
export const RABITQ_MAGIC = "RBQ1"

/**
 * Binary container format version implemented by this codec.
 *
 * @public
 */
export const RABITQ_FORMAT_VERSION = 1

/**
 * Fixed 32-byte header prefix preceding variable-length UTF-8 metadata strings.
 *
 * @public
 */
export const RABITQ_FIXED_HEADER_BYTES = 32

/**
 * Supported bit depths for `RBQ1` indexes (`1`/`2`/`4`-bit RaBitQ and `8`-bit `int8`).
 *
 * @public
 */
export type RaBitQBitDepth = 1 | 2 | 4 | 8

const VALID_BIT_DEPTHS = new Set<number>([1, 2, 4, 8])
const SHA256_HEX_RE = /^[0-9a-f]{64}$/u
const MAX_METADATA_STRING_BYTES = 65_535

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder("utf-8", { fatal: true })

/**
 * Parsed version-binding metadata stored in the header of an `RBQ1` binary index.
 *
 * @public
 */
export interface RaBitQHeader {
	readonly magic: typeof RABITQ_MAGIC
	readonly formatVersion: number
	readonly encoderVersion: string
	readonly normalizerVersion: string
	readonly rotationSeedHash: string
	readonly bitDepth: RaBitQBitDepth
	readonly dim: number
	readonly recordCount: number
	readonly sourceSnapshotHash: string
	readonly flags: number
	readonly headerByteLength: number
}

/**
 * Expected runtime version binding checked when opening an `RBQ1` binary index.
 *
 * @public
 */
export interface RaBitQExpectedBinding {
	readonly encoderVersion: string
	readonly normalizerVersion: string
	readonly rotationSeedHash: string
	readonly bitDepth: RaBitQBitDepth
	readonly sourceSnapshotHash: string
	readonly dim?: number
}

/**
 * Header field name that failed version-binding validation.
 *
 * @public
 */
export type RaBitQHeaderMismatchField =
	| "encoderVersion"
	| "normalizerVersion"
	| "rotationSeedHash"
	| "bitDepth"
	| "sourceSnapshotHash"
	| "dim"

/**
 * One mismatched field comparing an `RBQ1` header against the caller's expected binding.
 *
 * @public
 */
export interface RaBitQHeaderMismatchDetail {
	readonly field: RaBitQHeaderMismatchField
	readonly expected: string | number
	readonly actual: string | number
}

/**
 * Error raised when a serialized `RBQ1` binary buffer is truncated or structurally invalid.
 *
 * @public
 */
export class RaBitQFormatError extends Error {
	public override readonly name: string = "RaBitQFormatError"

	constructor(message: string) {
		super(message)
	}
}

/**
 * Typed error raised when an `RBQ1` binary index header disagrees with the caller's expected binding.
 *
 * Callers catch this error to fall back to deterministic retrieval instead of scoring incompatible vectors.
 *
 * @public
 */
export class RaBitQHeaderMismatchError extends Error {
	public override readonly name = "RaBitQHeaderMismatchError"
	public readonly mismatches: readonly RaBitQHeaderMismatchDetail[]
	public readonly actualHeader: RaBitQHeader
	public readonly expectedBinding: RaBitQExpectedBinding

	constructor(
		actualHeader: RaBitQHeader,
		expectedBinding: RaBitQExpectedBinding,
		mismatches: readonly RaBitQHeaderMismatchDetail[]
	) {
		const summary = mismatches.map((m) => `${m.field} (expected ${m.expected}, got ${m.actual})`).join("; ")

		super(`RaBitQ header binding mismatch: ${summary}`)

		this.mismatches = Object.freeze([...mismatches])
		this.actualHeader = actualHeader
		this.expectedBinding = expectedBinding
	}
}

/**
 * Rounds `value` upward to the next 16-byte alignment boundary.
 */
export function alignRaBitQ16(value: number): number {
	return (value + 15) & ~15
}

/**
 * Returns the byte width of one bit-packed RaBitQ code for `dim` and `bitDepth`.
 *
 * @public
 */
export function raBitQCodeBytesPerRecord(dim: number, bitDepth: RaBitQBitDepth): number {
	return Math.ceil((dim * bitDepth) / 8)
}

/**
 * Validates that `bitDepth` is one of `1`, `2`, `4`, or `8`.
 */
export function assertValidBitDepth(bitDepth: number): asserts bitDepth is RaBitQBitDepth {
	if (!VALID_BIT_DEPTHS.has(bitDepth)) {
		throw new RaBitQFormatError(`unsupported RaBitQ bitDepth ${bitDepth}; expected 1, 2, 4, or 8`)
	}
}

function encodeMetadataString(label: string, value: string): Uint8Array {
	if (!value) {
		throw new RaBitQFormatError(`RaBitQ header field ${label} must be a non-empty string`)
	}

	const bytes = utf8Encoder.encode(value)

	if (bytes.byteLength > MAX_METADATA_STRING_BYTES) {
		throw new RaBitQFormatError(`RaBitQ header field ${label} exceeds ${MAX_METADATA_STRING_BYTES} UTF-8 bytes`)
	}

	return bytes
}

/**
 * Serializes a 16-byte-aligned `RBQ1` header block containing fixed fields and version metadata.
 */
export function encodeRaBitQHeader(header: Omit<RaBitQHeader, "magic" | "formatVersion" | "headerByteLength">): {
	bytes: Uint8Array<ArrayBuffer>
	headerByteLength: number
} {
	assertValidBitDepth(header.bitDepth)

	if (!Number.isInteger(header.dim) || header.dim < 1) {
		throw new RaBitQFormatError(`RaBitQ dim must be a positive integer; received ${header.dim}`)
	}

	if (!Number.isInteger(header.recordCount) || header.recordCount < 0) {
		throw new RaBitQFormatError(`RaBitQ recordCount must be a non-negative integer; received ${header.recordCount}`)
	}

	if (!SHA256_HEX_RE.test(header.rotationSeedHash)) {
		throw new RaBitQFormatError("RaBitQ rotationSeedHash must be a 64-character lowercase hex SHA-256 digest")
	}

	const encoderBytes = encodeMetadataString("encoderVersion", header.encoderVersion)
	const normalizerBytes = encodeMetadataString("normalizerVersion", header.normalizerVersion)
	const rotationBytes = encodeMetadataString("rotationSeedHash", header.rotationSeedHash)
	const snapshotBytes = encodeMetadataString("sourceSnapshotHash", header.sourceSnapshotHash)

	const metadataBytes =
		8 + encoderBytes.byteLength + normalizerBytes.byteLength + rotationBytes.byteLength + snapshotBytes.byteLength

	const headerByteLength = alignRaBitQ16(RABITQ_FIXED_HEADER_BYTES + metadataBytes)
	const bytes = new Uint8Array(new ArrayBuffer(headerByteLength))
	const view = new DataView(bytes.buffer)

	bytes[0] = RABITQ_MAGIC.charCodeAt(0)
	bytes[1] = RABITQ_MAGIC.charCodeAt(1)
	bytes[2] = RABITQ_MAGIC.charCodeAt(2)
	bytes[3] = RABITQ_MAGIC.charCodeAt(3)
	view.setUint32(4, RABITQ_FORMAT_VERSION, true)
	view.setUint32(8, header.bitDepth, true)
	view.setUint32(12, header.dim >>> 0, true)
	view.setUint32(16, header.recordCount >>> 0, true)
	view.setUint32(20, header.flags >>> 0, true)
	view.setUint32(24, headerByteLength >>> 0, true)
	view.setUint32(28, 0, true)

	let cursor = RABITQ_FIXED_HEADER_BYTES

	for (const fieldBytes of [encoderBytes, normalizerBytes, rotationBytes, snapshotBytes]) {
		view.setUint16(cursor, fieldBytes.byteLength, true)
		cursor += 2
		bytes.set(fieldBytes, cursor)
		cursor += fieldBytes.byteLength
	}

	return { bytes, headerByteLength }
}

/**
 * Parses and validates the `RBQ1` binary header from `bytes` without decoding the payload.
 *
 * @public
 */
export function readRaBitQHeader(bytes: Uint8Array): RaBitQHeader {
	if (bytes.byteLength < RABITQ_FIXED_HEADER_BYTES) {
		throw new RaBitQFormatError(
			`RaBitQ buffer is ${bytes.byteLength} bytes; header requires at least ${RABITQ_FIXED_HEADER_BYTES}`
		)
	}

	if (
		bytes[0] !== RABITQ_MAGIC.charCodeAt(0) ||
		bytes[1] !== RABITQ_MAGIC.charCodeAt(1) ||
		bytes[2] !== RABITQ_MAGIC.charCodeAt(2) ||
		bytes[3] !== RABITQ_MAGIC.charCodeAt(3)
	) {
		throw new RaBitQFormatError("invalid RaBitQ magic header; expected RBQ1")
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const formatVersion = view.getUint32(4, true)

	if (formatVersion !== RABITQ_FORMAT_VERSION) {
		throw new RaBitQFormatError(`unsupported RaBitQ formatVersion ${formatVersion}; expected ${RABITQ_FORMAT_VERSION}`)
	}

	const rawBitDepth = view.getUint32(8, true)

	assertValidBitDepth(rawBitDepth)

	const dim = view.getUint32(12, true)
	const recordCount = view.getUint32(16, true)
	const flags = view.getUint32(20, true)
	const headerByteLength = view.getUint32(24, true)

	if (dim === 0) {
		throw new RaBitQFormatError("RaBitQ header declares dim=0")
	}

	if (
		headerByteLength < RABITQ_FIXED_HEADER_BYTES ||
		headerByteLength > bytes.byteLength ||
		headerByteLength % 16 !== 0
	) {
		throw new RaBitQFormatError(`invalid RaBitQ headerByteLength ${headerByteLength}`)
	}

	let cursor = RABITQ_FIXED_HEADER_BYTES

	const readString = (label: string): string => {
		if (cursor + 2 > headerByteLength) {
			throw new RaBitQFormatError(`RaBitQ header truncated before ${label} length`)
		}

		const len = view.getUint16(cursor, true)

		cursor += 2

		if (cursor + len > headerByteLength) {
			throw new RaBitQFormatError(`RaBitQ header truncated inside ${label}`)
		}

		const text = utf8Decoder.decode(bytes.subarray(cursor, cursor + len))

		cursor += len

		if (!text) {
			throw new RaBitQFormatError(`RaBitQ header field ${label} is empty`)
		}

		return text
	}

	const encoderVersion = readString("encoderVersion")
	const normalizerVersion = readString("normalizerVersion")
	const rotationSeedHash = readString("rotationSeedHash")
	const sourceSnapshotHash = readString("sourceSnapshotHash")

	if (!SHA256_HEX_RE.test(rotationSeedHash)) {
		throw new RaBitQFormatError("RaBitQ header rotationSeedHash is not a 64-character lowercase hex SHA-256 digest")
	}

	return {
		magic: RABITQ_MAGIC,
		formatVersion,
		encoderVersion,
		normalizerVersion,
		rotationSeedHash,
		bitDepth: rawBitDepth,
		dim,
		recordCount,
		sourceSnapshotHash,
		flags,
		headerByteLength,
	}
}

/**
 * Verifies that `header` matches every required field in `expected`, throwing
 * {@link RaBitQHeaderMismatchError} on any difference.
 *
 * @public
 */
export function assertRaBitQHeaderMatches(header: RaBitQHeader, expected: RaBitQExpectedBinding): void {
	const mismatches: RaBitQHeaderMismatchDetail[] = []

	if (header.encoderVersion !== expected.encoderVersion) {
		mismatches.push({
			field: "encoderVersion",
			expected: expected.encoderVersion,
			actual: header.encoderVersion,
		})
	}

	if (header.normalizerVersion !== expected.normalizerVersion) {
		mismatches.push({
			field: "normalizerVersion",
			expected: expected.normalizerVersion,
			actual: header.normalizerVersion,
		})
	}

	if (header.rotationSeedHash !== expected.rotationSeedHash) {
		mismatches.push({
			field: "rotationSeedHash",
			expected: expected.rotationSeedHash,
			actual: header.rotationSeedHash,
		})
	}

	if (header.bitDepth !== expected.bitDepth) {
		mismatches.push({
			field: "bitDepth",
			expected: expected.bitDepth,
			actual: header.bitDepth,
		})
	}

	if (header.sourceSnapshotHash !== expected.sourceSnapshotHash) {
		mismatches.push({
			field: "sourceSnapshotHash",
			expected: expected.sourceSnapshotHash,
			actual: header.sourceSnapshotHash,
		})
	}

	if (expected.dim != null && header.dim !== expected.dim) {
		mismatches.push({
			field: "dim",
			expected: expected.dim,
			actual: header.dim,
		})
	}

	if (mismatches.length) {
		throw new RaBitQHeaderMismatchError(header, expected, mismatches)
	}
}
