// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact versioned binary metadata sidecar (`RBM1`) paired with dense-ordinal `RBQ1` indexes.
 *
 * Maps each dense 32-bit ordinal (`0..N-1`) stored inside an `RBQ1` blob to its
 * full namespaced record identifier, display name, country, parent identifier,
 * placetype, coordinates, population, and source lineage.
 * Imports no `node:` modules so it runs in Node, Cloudflare Workers, and browsers.
 */

import { hexOf, sha256Bytes } from "@mailwoman/license/crypto/digest"

import { RaBitQFormatError } from "#rabitq/format"

/**
 * Four-byte ASCII magic prefix identifying a Mailwoman RaBitQ metadata sidecar (`RBM1`).
 *
 * @public
 */
export const RABITQ_SIDECAR_MAGIC = "RBM1"

/**
 * Binary sidecar container format version implemented by this codec.
 *
 * @public
 */
export const RABITQ_SIDECAR_FORMAT_VERSION = 1

const SIDECAR_FIXED_HEADER_BYTES = 20
const MAX_STRING_BYTES = 65_535
const NULL_STRING_INDEX = 0xff_ff_ff_ff
const SHA256_HEX_RE = /^[0-9a-f]{64}$/u

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder("utf-8", { fatal: true })

/**
 * Metadata record bound to one dense `0..N-1` ordinal inside an `RBQ1` vector index.
 *
 * @public
 */
export interface RaBitQMetadataRecord {
	readonly ordinal: number
	readonly fullID: string
	readonly name: string
	readonly country: string | null
	readonly parentID: string | null
	readonly placetype: string | null
	readonly lat: number | null
	readonly lon: number | null
	readonly population: number | null
	readonly sourceLineage: string
}

/**
 * Parsed header metadata from an `RBM1` binary sidecar buffer.
 *
 * @public
 */
export interface RaBitQMetadataSidecarHeader {
	readonly magic: typeof RABITQ_SIDECAR_MAGIC
	readonly formatVersion: number
	readonly recordCount: number
	readonly flags: number
	readonly stringTableCount: number
	readonly sourceSnapshotHash: string
	readonly byteLength: number
}

/**
 * Decoded and validated dense-ordinal metadata sidecar.
 *
 * @public
 */
export interface RaBitQMetadataSidecar {
	readonly header: RaBitQMetadataSidecarHeader
	readonly records: readonly RaBitQMetadataRecord[]
	getByOrdinal(ordinal: number): RaBitQMetadataRecord | null
}

/**
 * Expected binding verified when opening an `RBM1` metadata sidecar against a manifest or `RBQ1` header.
 *
 * @public
 */
export interface RaBitQSidecarExpectedBinding {
	readonly recordCount?: number
	readonly sourceSnapshotHash?: string
	readonly expectedSHA256?: string
}

/**
 * Error raised when an `RBM1` metadata sidecar is missing, corrupted, misordered,
 * duplicated, or hash-mismatched.
 *
 * Extends {@link RaBitQFormatError} so callers that degrade on index format
 * errors handle sidecar failures too.
 *
 * @public
 */
export class RaBitQSidecarError extends RaBitQFormatError {
	public override readonly name = "RaBitQSidecarError"

	constructor(message: string) {
		super(message)
	}
}

function encodeLengthPrefixedString(label: string, value: string): Uint8Array {
	const bytes = utf8Encoder.encode(value)

	if (bytes.byteLength > MAX_STRING_BYTES) {
		throw new RaBitQSidecarError(`RaBitQ sidecar field ${label} exceeds ${MAX_STRING_BYTES} UTF-8 bytes`)
	}

	return bytes
}

function validateNullableFinite(label: string, value: number | null): number {
	if (value == null) return Number.NaN

	if (!Number.isFinite(value)) {
		throw new RaBitQSidecarError(`RaBitQ sidecar field ${label} must be finite or null; received ${value}`)
	}

	return value
}

/**
 * Computes the lowercase 64-character hex SHA-256 digest of a serialized `RBM1` sidecar buffer.
 *
 * @public
 */
export async function computeRaBitQSidecarSHA256(bytes: Uint8Array): Promise<string> {
	const buf: Uint8Array<ArrayBuffer> =
		bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
			? (bytes as Uint8Array<ArrayBuffer>)
			: new Uint8Array(bytes)

	return hexOf(await sha256Bytes(buf))
}

/**
 * Encodes dense `0..N-1` metadata records into a compact versioned `RBM1` binary sidecar.
 *
 * Rejects missing, duplicated, or out-of-order ordinals, duplicate `fullID` entries,
 * and empty `fullID`, `name`, or `sourceLineage` fields before writing any bytes.
 *
 * @public
 */
export function encodeRaBitQMetadataSidecar(opts: {
	readonly records: readonly RaBitQMetadataRecord[]
	readonly sourceSnapshotHash: string
}): Uint8Array<ArrayBuffer> {
	const { records, sourceSnapshotHash } = opts

	if (!sourceSnapshotHash || !sourceSnapshotHash.trim()) {
		throw new RaBitQSidecarError("RaBitQ sidecar sourceSnapshotHash must be a non-empty string")
	}

	const snapshotBytes = encodeLengthPrefixedString("sourceSnapshotHash", sourceSnapshotHash)
	const stringTable: string[] = []
	const stringTableBytes: Uint8Array[] = []
	const stringIndex = new Map<string, number>()

	const internNullable = (label: string, value: string | null): number => {
		if (value == null) return NULL_STRING_INDEX

		const existing = stringIndex.get(value)

		if (existing != null) return existing

		const encoded = encodeLengthPrefixedString(label, value)
		const idx = stringTable.length

		stringTable.push(value)
		stringTableBytes.push(encoded)
		stringIndex.set(value, idx)

		return idx
	}

	const seenFullIDs = new Set<string>()

	const prepared: Array<{
		readonly ordinal: number
		readonly fullIDBytes: Uint8Array
		readonly nameBytes: Uint8Array
		readonly countryIdx: number
		readonly parentIDIdx: number
		readonly placetypeIdx: number
		readonly sourceLineageIdx: number
		readonly lat: number
		readonly lon: number
		readonly population: number
	}> = new Array(records.length)

	let recordsByteLength = 0

	for (let i = 0; i < records.length; i++) {
		const record = records[i]!

		if (!Number.isInteger(record.ordinal) || record.ordinal !== i) {
			throw new RaBitQSidecarError(
				`RaBitQ sidecar ordinal mismatch at position ${i}: expected dense ordinal ${i}, received ${record.ordinal}`
			)
		}

		if (!record.fullID || !record.fullID.trim()) {
			throw new RaBitQSidecarError(`RaBitQ sidecar record ${i} has empty fullID`)
		}

		if (seenFullIDs.has(record.fullID)) {
			throw new RaBitQSidecarError(`RaBitQ sidecar contains duplicate fullID "${record.fullID}" at ordinal ${i}`)
		}

		seenFullIDs.add(record.fullID)

		if (!record.name || !record.name.trim()) {
			throw new RaBitQSidecarError(`RaBitQ sidecar record ${i} ("${record.fullID}") has empty name`)
		}

		if (!record.sourceLineage || !record.sourceLineage.trim()) {
			throw new RaBitQSidecarError(`RaBitQ sidecar record ${i} ("${record.fullID}") has empty sourceLineage`)
		}

		const fullIDBytes = encodeLengthPrefixedString("fullID", record.fullID)
		const nameBytes = encodeLengthPrefixedString("name", record.name)
		const countryIdx = internNullable("country", record.country)
		const parentIDIdx = internNullable("parentID", record.parentID)
		const placetypeIdx = internNullable("placetype", record.placetype)
		const sourceLineageIdx = internNullable("sourceLineage", record.sourceLineage)
		const lat = validateNullableFinite("lat", record.lat)
		const lon = validateNullableFinite("lon", record.lon)
		const population = validateNullableFinite("population", record.population)

		prepared[i] = {
			ordinal: i,
			fullIDBytes,
			nameBytes,
			countryIdx,
			parentIDIdx,
			placetypeIdx,
			sourceLineageIdx,
			lat,
			lon,
			population,
		}

		// ordinal (4) + fullID (2 + len) + name (2 + len) + 4 interned u32 indices (16) + 3 f64 numbers (24)
		recordsByteLength += 4 + 2 + fullIDBytes.byteLength + 2 + nameBytes.byteLength + 16 + 24
	}

	let stringTableByteLength = 0

	for (const entryBytes of stringTableBytes) {
		stringTableByteLength += 2 + entryBytes.byteLength
	}

	const totalBytes =
		SIDECAR_FIXED_HEADER_BYTES + 2 + snapshotBytes.byteLength + stringTableByteLength + recordsByteLength

	const out = new Uint8Array(new ArrayBuffer(totalBytes))
	const view = new DataView(out.buffer)

	out[0] = RABITQ_SIDECAR_MAGIC.charCodeAt(0)
	out[1] = RABITQ_SIDECAR_MAGIC.charCodeAt(1)
	out[2] = RABITQ_SIDECAR_MAGIC.charCodeAt(2)
	out[3] = RABITQ_SIDECAR_MAGIC.charCodeAt(3)
	view.setUint32(4, RABITQ_SIDECAR_FORMAT_VERSION, true)
	view.setUint32(8, records.length >>> 0, true)
	view.setUint32(12, 0, true)
	view.setUint32(16, stringTable.length >>> 0, true)

	let cursor = SIDECAR_FIXED_HEADER_BYTES

	view.setUint16(cursor, snapshotBytes.byteLength, true)
	cursor += 2
	out.set(snapshotBytes, cursor)
	cursor += snapshotBytes.byteLength

	for (const entryBytes of stringTableBytes) {
		view.setUint16(cursor, entryBytes.byteLength, true)
		cursor += 2
		out.set(entryBytes, cursor)
		cursor += entryBytes.byteLength
	}

	for (const entry of prepared) {
		view.setUint32(cursor, entry.ordinal >>> 0, true)
		cursor += 4

		view.setUint16(cursor, entry.fullIDBytes.byteLength, true)
		cursor += 2
		out.set(entry.fullIDBytes, cursor)
		cursor += entry.fullIDBytes.byteLength

		view.setUint16(cursor, entry.nameBytes.byteLength, true)
		cursor += 2
		out.set(entry.nameBytes, cursor)
		cursor += entry.nameBytes.byteLength

		view.setUint32(cursor, entry.countryIdx >>> 0, true)
		cursor += 4
		view.setUint32(cursor, entry.parentIDIdx >>> 0, true)
		cursor += 4
		view.setUint32(cursor, entry.placetypeIdx >>> 0, true)
		cursor += 4
		view.setUint32(cursor, entry.sourceLineageIdx >>> 0, true)
		cursor += 4

		view.setFloat64(cursor, entry.lat, true)
		cursor += 8
		view.setFloat64(cursor, entry.lon, true)
		cursor += 8
		view.setFloat64(cursor, entry.population, true)
		cursor += 8
	}

	return out
}

/**
 * Decodes and validates an `RBM1` binary metadata sidecar synchronously.
 *
 * Rejects invalid framing, trailing or truncated bytes, mismatched record counts or snapshot
 * hashes, missing/duplicated/misordered dense ordinals, and duplicate `fullID` entries.
 *
 * @public
 */
export function decodeRaBitQMetadataSidecar(
	bytes: Uint8Array,
	expected?: Pick<RaBitQSidecarExpectedBinding, "recordCount" | "sourceSnapshotHash">
): RaBitQMetadataSidecar {
	if (bytes.byteLength < SIDECAR_FIXED_HEADER_BYTES) {
		throw new RaBitQSidecarError(
			`RaBitQ sidecar buffer is ${bytes.byteLength} bytes; header requires at least ${SIDECAR_FIXED_HEADER_BYTES}`
		)
	}

	if (
		bytes[0] !== RABITQ_SIDECAR_MAGIC.charCodeAt(0) ||
		bytes[1] !== RABITQ_SIDECAR_MAGIC.charCodeAt(1) ||
		bytes[2] !== RABITQ_SIDECAR_MAGIC.charCodeAt(2) ||
		bytes[3] !== RABITQ_SIDECAR_MAGIC.charCodeAt(3)
	) {
		throw new RaBitQSidecarError("invalid RaBitQ sidecar magic header; expected RBM1")
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const formatVersion = view.getUint32(4, true)

	if (formatVersion !== RABITQ_SIDECAR_FORMAT_VERSION) {
		throw new RaBitQSidecarError(
			`unsupported RaBitQ sidecar formatVersion ${formatVersion}; expected ${RABITQ_SIDECAR_FORMAT_VERSION}`
		)
	}

	const recordCount = view.getUint32(8, true)
	const flags = view.getUint32(12, true)
	const stringTableCount = view.getUint32(16, true)

	let cursor = SIDECAR_FIXED_HEADER_BYTES

	const readString = (label: string): string => {
		if (cursor + 2 > bytes.byteLength) {
			throw new RaBitQSidecarError(`RaBitQ sidecar truncated before ${label} length`)
		}

		const len = view.getUint16(cursor, true)

		cursor += 2

		if (cursor + len > bytes.byteLength) {
			throw new RaBitQSidecarError(`RaBitQ sidecar truncated inside ${label}`)
		}

		const text = utf8Decoder.decode(bytes.subarray(cursor, cursor + len))

		cursor += len

		return text
	}

	const sourceSnapshotHash = readString("sourceSnapshotHash")

	if (!sourceSnapshotHash) {
		throw new RaBitQSidecarError("RaBitQ sidecar header sourceSnapshotHash is empty")
	}

	if (expected?.recordCount != null && recordCount !== expected.recordCount) {
		throw new RaBitQSidecarError(
			`RaBitQ sidecar recordCount mismatch: expected ${expected.recordCount}, got ${recordCount}`
		)
	}

	if (expected?.sourceSnapshotHash != null && sourceSnapshotHash !== expected.sourceSnapshotHash) {
		throw new RaBitQSidecarError(
			`RaBitQ sidecar sourceSnapshotHash mismatch: expected ${expected.sourceSnapshotHash}, got ${sourceSnapshotHash}`
		)
	}

	const stringTable: string[] = new Array(stringTableCount)

	for (let i = 0; i < stringTableCount; i++) {
		stringTable[i] = readString(`stringTable[${i}]`)
	}

	const lookupNullable = (label: string, idx: number, ordinal: number): string | null => {
		if (idx === NULL_STRING_INDEX) return null

		if (idx >= stringTableCount) {
			throw new RaBitQSidecarError(
				`RaBitQ sidecar record ${ordinal} ${label} index ${idx} exceeds string table size ${stringTableCount}`
			)
		}

		return stringTable[idx]!
	}

	const records: RaBitQMetadataRecord[] = new Array(recordCount)
	const seenFullIDs = new Set<string>()

	for (let i = 0; i < recordCount; i++) {
		if (cursor + 4 > bytes.byteLength) {
			throw new RaBitQSidecarError(`RaBitQ sidecar truncated at record ${i} ordinal`)
		}

		const ordinal = view.getUint32(cursor, true)

		cursor += 4

		if (ordinal !== i) {
			throw new RaBitQSidecarError(`RaBitQ sidecar ordinal mismatch at position ${i}: expected ${i}, got ${ordinal}`)
		}

		const fullID = readString(`record[${i}].fullID`)

		if (!fullID || !fullID.trim()) {
			throw new RaBitQSidecarError(`RaBitQ sidecar record ${i} has empty fullID`)
		}

		if (seenFullIDs.has(fullID)) {
			throw new RaBitQSidecarError(`RaBitQ sidecar contains duplicate fullID "${fullID}" at ordinal ${i}`)
		}

		seenFullIDs.add(fullID)

		const name = readString(`record[${i}].name`)

		if (!name || !name.trim()) {
			throw new RaBitQSidecarError(`RaBitQ sidecar record ${i} ("${fullID}") has empty name`)
		}

		if (cursor + 40 > bytes.byteLength) {
			throw new RaBitQSidecarError(`RaBitQ sidecar truncated at record ${i} numeric fields`)
		}

		const countryIdx = view.getUint32(cursor, true)
		const parentIDIdx = view.getUint32(cursor + 4, true)
		const placetypeIdx = view.getUint32(cursor + 8, true)
		const sourceLineageIdx = view.getUint32(cursor + 12, true)

		cursor += 16

		const rawLat = view.getFloat64(cursor, true)
		const rawLon = view.getFloat64(cursor + 8, true)
		const rawPop = view.getFloat64(cursor + 16, true)

		cursor += 24

		const sourceLineage = lookupNullable("sourceLineage", sourceLineageIdx, i)

		if (!sourceLineage || !sourceLineage.trim()) {
			throw new RaBitQSidecarError(`RaBitQ sidecar record ${i} ("${fullID}") has missing sourceLineage`)
		}

		records[i] = {
			ordinal,
			fullID,
			name,
			country: lookupNullable("country", countryIdx, i),
			parentID: lookupNullable("parentID", parentIDIdx, i),
			placetype: lookupNullable("placetype", placetypeIdx, i),
			lat: Number.isFinite(rawLat) ? rawLat : null,
			lon: Number.isFinite(rawLon) ? rawLon : null,
			population: Number.isFinite(rawPop) ? rawPop : null,
			sourceLineage,
		}
	}

	if (cursor !== bytes.byteLength) {
		throw new RaBitQSidecarError(`RaBitQ sidecar has ${bytes.byteLength - cursor} unexpected trailing byte(s)`)
	}

	const header: RaBitQMetadataSidecarHeader = {
		magic: RABITQ_SIDECAR_MAGIC,
		formatVersion,
		recordCount,
		flags,
		stringTableCount,
		sourceSnapshotHash,
		byteLength: bytes.byteLength,
	}

	return {
		header,
		records,
		getByOrdinal(ordinal: number): RaBitQMetadataRecord | null {
			if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= records.length) {
				return null
			}

			return records[ordinal] ?? null
		},
	}
}

/**
 * Verifies the SHA-256 digest (when supplied) and decodes an `RBM1` metadata sidecar.
 *
 * @public
 */
export async function openRaBitQMetadataSidecar(
	bytes: Uint8Array,
	expected?: RaBitQSidecarExpectedBinding
): Promise<RaBitQMetadataSidecar> {
	if (expected?.expectedSHA256 != null) {
		const expectedHex = expected.expectedSHA256.trim().toLowerCase()

		if (!SHA256_HEX_RE.test(expectedHex)) {
			throw new RaBitQSidecarError(`invalid expected sidecar SHA-256 "${expected.expectedSHA256}"`)
		}

		const actualHex = await computeRaBitQSidecarSHA256(bytes)

		if (actualHex !== expectedHex) {
			throw new RaBitQSidecarError(`RaBitQ sidecar SHA-256 mismatch: expected ${expectedHex}, got ${actualHex}`)
		}
	}

	return decodeRaBitQMetadataSidecar(bytes, expected)
}
