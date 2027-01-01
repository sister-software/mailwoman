// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure-TypeScript ESRI Shapefile (`.shp` + `.dbf` + `.cpg`) polyline streaming reader.
 *
 * Reads PolyLine (3), PolyLineZ (13), and PolyLineM (23) records without external GIS binaries.
 * Decodes DBF text attributes using `.cpg` sidecars or adapter-configured legacy encodings
 * including UTF-8, Windows-1252, CP950 (Big5), and Shift-JIS (CP932).
 */

import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { decodeBytes } from "@mailwoman/platform-node/fs/streams"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { LatLon } from "@mailwoman/spatial/position"
import { resolvePath, type PathBuilderLike } from "path-ts"

import { isValidWGS84Point, type CoordinateTransform, type PolylineSummary } from "#tools/pipeline/streets/geometry"

/**
 * Big-endian ESRI shapefile magic code stored at byte 0 of every `.shp` header.
 */
export const SHP_FILE_CODE = 9994

/**
 * Byte length of the fixed ESRI `.shp` file header.
 */
export const SHP_HEADER_BYTES = 100

/**
 * Marker byte (`0x2A`) at offset 0 of a soft-deleted record in a dBASE `.dbf` table.
 */
export const DBF_DELETED_FLAG = 0x2a

/**
 * Fixed byte prefix of an ESRI PolyLine record: shapeType (4), bbox (32), numParts (4), numPoints (4).
 */
const SHP_POLYLINE_HEADER_BYTES = 44
const DBF_HEADER_BYTES = 32
const DBF_FIELD_BYTES = 32
const DBF_HEADER_TERMINATOR = 0x0d

const POLYLINE_SHAPE_TYPES = new Set([3, 13, 23])

const UTF8_DECODER = new TextDecoder("utf-8")

/**
 * Byte-range decoder for one dBASE `.dbf` attribute table.
 */
export type DBFDecoder = (bytes: Uint8Array) => string

/**
 * Single column descriptor parsed from a dBASE `.dbf` header.
 */
export interface DBFField {
	name: string
	offset: number
	length: number
}

/**
 * Parsed metadata and decoder for one dBASE `.dbf` file.
 */
export interface ParsedDBF {
	numRecords: number
	headerLength: number
	recordLength: number
	languageDriverID: number
	fields: ReadonlyMap<string, DBFField>
	decode: DBFDecoder
}

/**
 * One paired geometry and attribute record yielded by {@link streamShapefileRecords}.
 */
export interface ShapefileRecord {
	properties: Readonly<Record<string, string>>
	geometry: PolylineSummary | null
}

/**
 * Options for {@link streamShapefileRecords}.
 */
export interface StreamShapefileOptions {
	/**
	 * Fallback text encoding when no `.cpg` sidecar file is present beside the `.dbf`.
	 */
	defaultEncoding?: string
	/**
	 * Optional coordinate transform from source `(x, y)` to WGS84 `(lat, lon)`.
	 */
	transform?: CoordinateTransform
	/**
	 * Optional uppercase attribute whitelist limiting decoded columns per row.
	 */
	fields?: ReadonlySet<string>
}

const DBF_LDID_ENCODINGS: ReadonlyMap<number, string> = new Map([
	[0x03, "win1252"],
	[0x57, "win1252"],
	[0x58, "win1252"],
	[0x59, "win1252"],
	[0x78, "cp950"],
	[0x7a, "gb18030"],
	[0x7b, "cp932"],
])

/**
 * Resolves a `.cpg` or adapter encoding label to a byte-range decoder.
 *
 * Uses `TextDecoder("utf-8")` on UTF-8 inputs.
 * Legacy encodings such as Windows-1252, CP950/Big5, and Shift-JIS/CP932 decode
 * through `iconv-lite` via `decodeBytes`.
 */
export function createDBFDecoder(encodingLabel: string): DBFDecoder {
	const normalized = encodingLabel
		.trim()
		.toLowerCase()
		.replaceAll(/[\s_-]+/gu, "")

	if (normalized === "utf8" || normalized === "65001" || normalized === "cp65001") {
		return (bytes) => UTF8_DECODER.decode(bytes)
	}

	if (
		normalized === "win1252" ||
		normalized === "windows1252" ||
		normalized === "cp1252" ||
		normalized === "1252" ||
		normalized === "iso88591" ||
		normalized === "latin1" ||
		normalized === "ansi"
	) {
		return (bytes) => decodeBytes(bytes, "win1252")
	}

	if (normalized === "cp950" || normalized === "950" || normalized === "big5" || normalized === "ms950") {
		return (bytes) => decodeBytes(bytes, "cp950")
	}

	if (
		normalized === "shiftjis" ||
		normalized === "sjis" ||
		normalized === "cp932" ||
		normalized === "932" ||
		normalized === "ms932" ||
		normalized === "windows31j"
	) {
		return (bytes) => decodeBytes(bytes, "cp932")
	}

	if (normalized === "gb18030" || normalized === "gbk" || normalized === "cp936" || normalized === "936") {
		return (bytes) => decodeBytes(bytes, "gb18030")
	}

	if (normalized === "eucjp") {
		return (bytes) => decodeBytes(bytes, "euc-jp")
	}

	return (bytes) => decodeBytes(bytes, encodingLabel.trim())
}

/**
 * Resolves the text decoder for a `.dbf` file by inspecting its `.cpg` sidecar first,
 * then `defaultEncoding`, then the DBF header language driver ID byte, and finally Windows-1252.
 */
export async function resolveDBFDecoder(
	dbfPath: string,
	options: { defaultEncoding?: string; dbfBuffer?: Buffer } = {}
): Promise<DBFDecoder> {
	const cpgPath = dbfPath.replace(/\.dbf$/iu, ".cpg")

	if (await pathExists(cpgPath)) {
		const raw = (await readLocalBuffer(cpgPath)).toString("ascii").trim()

		if (raw) {
			return createDBFDecoder(raw)
		}
	}

	if (options.defaultEncoding) {
		return createDBFDecoder(options.defaultEncoding)
	}

	const ldid = options.dbfBuffer && options.dbfBuffer.byteLength >= DBF_HEADER_BYTES ? options.dbfBuffer[29]! : 0
	const ldidEncoding = DBF_LDID_ENCODINGS.get(ldid)

	if (ldidEncoding) {
		return createDBFDecoder(ldidEncoding)
	}

	return createDBFDecoder("windows-1252")
}

/**
 * Parses the fixed header and uppercase column descriptors of a dBASE `.dbf` buffer.
 */
export function parseDBFHeader(buffer: Buffer, decode: DBFDecoder): ParsedDBF {
	if (buffer.byteLength < DBF_HEADER_BYTES) {
		throw new Error(`DBF header too short (${buffer.byteLength} bytes)`)
	}

	const numRecords = buffer.readUInt32LE(4)
	const headerLength = buffer.readUInt16LE(8)
	const recordLength = buffer.readUInt16LE(10)
	const languageDriverID = buffer[29]!

	if (headerLength < DBF_HEADER_BYTES || recordLength < 1) {
		throw new Error(`Invalid DBF header (headerLength=${headerLength}, recordLength=${recordLength})`)
	}

	const fields = new Map<string, DBFField>()
	let offset = DBF_HEADER_BYTES
	let fieldOffset = 1

	while (offset + DBF_FIELD_BYTES <= headerLength && buffer[offset] !== DBF_HEADER_TERMINATOR) {
		const rawName = buffer.subarray(offset, offset + 11).toString("ascii")
		const nul = rawName.indexOf("\0")
		const name = (nul === -1 ? rawName : rawName.slice(0, nul)).trim().toUpperCase()
		const length = buffer[offset + 16]!

		if (name) {
			fields.set(name, { name, offset: fieldOffset, length })
		}

		fieldOffset += length
		offset += DBF_FIELD_BYTES
	}

	return { numRecords, headerLength, recordLength, languageDriverID, fields, decode }
}

/**
 * Reads and trims one column value from a `.dbf` record buffer.
 */
export function readDBFField(
	buffer: Buffer,
	recordStart: number,
	field: DBFField | undefined,
	decode: DBFDecoder
): string {
	if (!field) return ""

	const slice = buffer.subarray(recordStart + field.offset, recordStart + field.offset + field.length)

	return decode(slice).replaceAll("\0", "").trim()
}

/**
 * Parses an ESRI PolyLine (3), PolyLineZ (13), or PolyLineM (23) record into a {@link PolylineSummary}.
 */
export function readShapefilePolyline(
	shpBuffer: Buffer,
	recordStart: number,
	contentBytes: number,
	transform?: CoordinateTransform
): PolylineSummary | null {
	if (contentBytes < SHP_POLYLINE_HEADER_BYTES || recordStart + contentBytes > shpBuffer.byteLength) return null

	const shapeType = shpBuffer.readInt32LE(recordStart)

	if (!POLYLINE_SHAPE_TYPES.has(shapeType)) return null

	const numParts = shpBuffer.readInt32LE(recordStart + 36)
	const numPoints = shpBuffer.readInt32LE(recordStart + 40)

	if (numParts < 1 || numPoints < 2) return null

	const partsOffset = recordStart + 44
	const pointsOffset = partsOffset + numParts * 4

	if (pointsOffset + numPoints * 16 > recordStart + contentBytes) return null

	const toWGS84: CoordinateTransform = transform ?? ((x, y) => ({ lat: y, lon: x }))

	const pointAt = (index: number): LatLon | null => {
		const offset = pointsOffset + index * 16
		const point = toWGS84(shpBuffer.readDoubleLE(offset), shpBuffer.readDoubleLE(offset + 8))

		if (!point || !isValidWGS84Point(point.lat, point.lon)) return null

		return point
	}

	let meters = 0

	for (let part = 0; part < numParts; part++) {
		const startIndex = shpBuffer.readInt32LE(partsOffset + part * 4)
		const endIndex = part + 1 < numParts ? shpBuffer.readInt32LE(partsOffset + (part + 1) * 4) : numPoints

		if (startIndex < 0 || endIndex > numPoints || startIndex >= endIndex) return null

		let previous = pointAt(startIndex)

		if (!previous) return null

		for (let pointIndex = startIndex + 1; pointIndex < endIndex; pointIndex++) {
			const current = pointAt(pointIndex)

			if (!current) return null

			meters += haversine(previous.lat, previous.lon, current.lat, current.lon, "meters")
			previous = current
		}
	}

	const start = pointAt(0)
	const middle = pointAt(Math.floor(numPoints / 2))
	const end = pointAt(numPoints - 1)

	if (!start || !middle || !end) return null

	return { start, middle, end, meters }
}

/**
 * Streams paired attribute maps and polyline summaries from one ESRI `.shp` + `.dbf` pair.
 */
export async function* streamShapefileRecords(
	shpPath: PathBuilderLike,
	options: StreamShapefileOptions = {}
): AsyncGenerator<ShapefileRecord> {
	const resolvedSHP = resolvePath(shpPath)
	const dbfPath = resolvedSHP.replace(/\.shp$/iu, ".dbf")

	if (!(await pathExists(dbfPath))) {
		throw new Error(`Missing shapefile attribute table beside ${resolvedSHP}: ${dbfPath}`)
	}

	const [shpBuffer, dbfBuffer] = await Promise.all([readLocalBuffer(resolvedSHP), readLocalBuffer(dbfPath)])

	if (shpBuffer.byteLength < SHP_HEADER_BYTES || shpBuffer.readInt32BE(0) !== SHP_FILE_CODE) {
		throw new Error(`Invalid ESRI shapefile header at ${resolvedSHP}`)
	}

	const decode = await resolveDBFDecoder(dbfPath, {
		defaultEncoding: options.defaultEncoding,
		dbfBuffer,
	})

	const dbf = parseDBFHeader(dbfBuffer, decode)

	const selectedFields = options.fields
		? [...dbf.fields.values()].filter((field) => options.fields!.has(field.name))
		: [...dbf.fields.values()]

	let shpOffset = SHP_HEADER_BYTES

	for (let recordIndex = 0; recordIndex < dbf.numRecords; recordIndex++) {
		if (shpOffset + 8 > shpBuffer.byteLength) break

		const contentBytes = shpBuffer.readInt32BE(shpOffset + 4) * 2
		const shapeStart = shpOffset + 8

		shpOffset = shapeStart + contentBytes

		const dbfRecordStart = dbf.headerLength + recordIndex * dbf.recordLength

		if (dbfRecordStart + dbf.recordLength > dbfBuffer.byteLength) break

		if (dbfBuffer[dbfRecordStart] === DBF_DELETED_FLAG) continue

		const properties: Record<string, string> = {}

		for (const field of selectedFields) {
			properties[field.name] = readDBFField(dbfBuffer, dbfRecordStart, field, dbf.decode)
		}

		const geometry = readShapefilePolyline(shpBuffer, shapeStart, contentBytes, options.transform)

		yield { properties, geometry }
	}
}
