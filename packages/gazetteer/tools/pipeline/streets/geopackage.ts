// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure-TypeScript GeoPackage (`.gpkg`) SQLite polyline streaming reader.
 *
 * Discovers feature tables from `gpkg_contents` and `gpkg_geometry_columns` via `node:sqlite`.
 * Decodes GeoPackage StandardBinary (`GP`) + WKB `LineString` and `MultiLineString`
 * blobs without spawning GDAL or `ogr2ogr`.
 */

import { DatabaseClient } from "@mailwoman/sqlite/client"
import { quoteSQLIdentifier } from "@mailwoman/sqlite/pragmas"
import { resolvePath, type PathBuilderLike } from "path-ts"

import {
	summarizePolylineParts,
	type CoordinateTransform,
	type PolylineSummary,
	type VectorFeatureRecord,
} from "#tools/pipeline/streets/geometry"

const GPKG_MAGIC_G = 0x47
const GPKG_MAGIC_P = 0x50
const GPKG_HEADER_BASE_BYTES = 8
const GPKG_ENVELOPE_BYTES = [0, 32, 48, 48, 64] as const

const WKB_LINESTRING = 2
const WKB_MULTILINESTRING = 5
const EWKB_Z_FLAG = 0x80_00_00_00
const EWKB_M_FLAG = 0x40_00_00_00
const EWKB_SRID_FLAG = 0x20_00_00_00
const EWKB_BASE_TYPE_MASK = 0x0f_ff_ff_ff
const ISO_WKB_Z_DIMENSION = 1
const ISO_WKB_M_DIMENSION = 2
const ISO_WKB_ZM_DIMENSION = 3

interface GeoPackageDatabase {
	gpkg_contents: {
		table_name: string
		data_type: string
	}
	gpkg_geometry_columns: {
		table_name: string
		column_name: string
	}
}

interface WKBReadState {
	buffer: Buffer
	offset: number
}

function readUInt32(state: WKBReadState, littleEndian: boolean): number | null {
	if (state.offset + 4 > state.buffer.byteLength) return null

	const value = littleEndian ? state.buffer.readUInt32LE(state.offset) : state.buffer.readUInt32BE(state.offset)

	state.offset += 4

	return value
}

function readFloat64(state: WKBReadState, littleEndian: boolean): number | null {
	if (state.offset + 8 > state.buffer.byteLength) return null

	const value = littleEndian ? state.buffer.readDoubleLE(state.offset) : state.buffer.readDoubleBE(state.offset)

	state.offset += 8

	return value
}

function decodeWKBHeader(state: WKBReadState): {
	littleEndian: boolean
	baseType: number
	pointStrideDoubles: number
} | null {
	if (state.offset + 5 > state.buffer.byteLength) return null

	const byteOrder = state.buffer[state.offset]!

	state.offset += 1

	if (byteOrder !== 0 && byteOrder !== 1) return null

	const littleEndian = byteOrder === 1
	const rawType = readUInt32(state, littleEndian)

	if (rawType == null) return null

	let hasZ = false
	let hasM = false
	let hasSRID = false
	let baseType = rawType

	if ((rawType & (EWKB_Z_FLAG | EWKB_M_FLAG | EWKB_SRID_FLAG)) !== 0) {
		hasZ = (rawType & EWKB_Z_FLAG) !== 0
		hasM = (rawType & EWKB_M_FLAG) !== 0
		hasSRID = (rawType & EWKB_SRID_FLAG) !== 0
		baseType = rawType & EWKB_BASE_TYPE_MASK
	} else if (rawType >= 1000) {
		const dimensionCode = Math.floor(rawType / 1000)

		hasZ = dimensionCode === ISO_WKB_Z_DIMENSION || dimensionCode === ISO_WKB_ZM_DIMENSION
		hasM = dimensionCode === ISO_WKB_M_DIMENSION || dimensionCode === ISO_WKB_ZM_DIMENSION
		baseType = rawType % 1000
	}

	if (hasSRID) {
		const srid = readUInt32(state, littleEndian)

		if (srid == null) return null
	}

	return {
		littleEndian,
		baseType,
		pointStrideDoubles: 2 + (hasZ ? 1 : 0) + (hasM ? 1 : 0),
	}
}

function readLineStringVertices(
	state: WKBReadState,
	littleEndian: boolean,
	pointStrideDoubles: number
): Array<readonly [number, number]> | null {
	const count = readUInt32(state, littleEndian)

	if (count == null || count < 2) return null

	const bytesNeeded = count * pointStrideDoubles * 8

	if (state.offset + bytesNeeded > state.buffer.byteLength) return null

	const vertices: Array<readonly [number, number]> = []
	const extraBytes = (pointStrideDoubles - 2) * 8

	for (let index = 0; index < count; index++) {
		const x = readFloat64(state, littleEndian)
		const y = readFloat64(state, littleEndian)

		if (x == null || y == null) return null

		state.offset += extraBytes
		vertices.push([x, y])
	}

	return vertices
}

/**
 * Decodes an ISO, OGC, or EWKB `LineString` or `MultiLineString` starting at
 * `offset` into a {@link PolylineSummary}.
 */
export function parseWKBPolyline(buffer: Buffer, offset = 0, transform?: CoordinateTransform): PolylineSummary | null {
	const state: WKBReadState = { buffer, offset }
	const header = decodeWKBHeader(state)

	if (!header) return null

	if (header.baseType === WKB_LINESTRING) {
		const part = readLineStringVertices(state, header.littleEndian, header.pointStrideDoubles)

		return part ? summarizePolylineParts([part], transform) : null
	}

	if (header.baseType === WKB_MULTILINESTRING) {
		const numGeometries = readUInt32(state, header.littleEndian)

		if (numGeometries == null || numGeometries < 1) return null

		const parts: Array<Array<readonly [number, number]>> = []

		for (let index = 0; index < numGeometries; index++) {
			const childHeader = decodeWKBHeader(state)

			if (!childHeader || childHeader.baseType !== WKB_LINESTRING) return null

			const part = readLineStringVertices(state, childHeader.littleEndian, childHeader.pointStrideDoubles)

			if (part) {
				parts.push(part)
			}
		}

		return parts.length ? summarizePolylineParts(parts, transform) : null
	}

	return null
}

/**
 * Decodes an OGC GeoPackage geometry blob (`GP` header + WKB) into a {@link PolylineSummary}.
 */
export function parseGeoPackagePolyline(blob: Uint8Array, transform?: CoordinateTransform): PolylineSummary | null {
	const buffer = Buffer.isBuffer(blob) ? blob : Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength)

	if (buffer.byteLength < GPKG_HEADER_BASE_BYTES) return null

	if (buffer[0] !== GPKG_MAGIC_G || buffer[1] !== GPKG_MAGIC_P) {
		return parseWKBPolyline(buffer, 0, transform)
	}

	const flags = buffer[3]!
	const isEmpty = ((flags >> 4) & 0x01) === 1

	if (isEmpty) return null

	const envelopeIndicator = (flags >> 1) & 0x07
	const envelopeBytes = GPKG_ENVELOPE_BYTES[envelopeIndicator]

	if (envelopeBytes == null) return null

	const wkbOffset = GPKG_HEADER_BASE_BYTES + envelopeBytes

	if (wkbOffset >= buffer.byteLength) return null

	return parseWKBPolyline(buffer, wkbOffset, transform)
}

function quoteSQLiteIdentifier(identifier: string): string {
	return quoteSQLIdentifier(identifier)
}

/**
 * Streams feature rows from a GeoPackage (`.gpkg`) SQLite file as {@link VectorFeatureRecord} items.
 */
export async function* streamGeoPackageFeatures(
	gpkgPath: PathBuilderLike,
	options: { tables?: readonly string[]; transform?: CoordinateTransform } = {}
): AsyncGenerator<VectorFeatureRecord> {
	const resolved = resolvePath(gpkgPath)

	using db = new DatabaseClient<GeoPackageDatabase>(resolved, { readOnly: true })

	const declaredTables = db
		.prepare("SELECT table_name FROM gpkg_contents WHERE data_type = 'features' ORDER BY table_name")
		.all() as Array<{ table_name: string }>

	const geometryColumns = new Map<string, string>()

	for (const row of db.prepare("SELECT table_name, column_name FROM gpkg_geometry_columns").all() as Array<{
		table_name: string
		column_name: string
	}>) {
		geometryColumns.set(row.table_name, row.column_name)
	}

	const allowedTables = options.tables ? new Set(options.tables.map((name) => name.toLowerCase())) : null

	for (const { table_name: tableName } of declaredTables) {
		if (allowedTables && !allowedTables.has(tableName.toLowerCase())) continue

		const geomColumn = geometryColumns.get(tableName)

		if (!geomColumn) continue

		const statement = db.prepare(`SELECT * FROM ${quoteSQLiteIdentifier(tableName)}`)

		for (const row of statement.iterate() as Iterable<Record<string, unknown>>) {
			const rawGeometry = row[geomColumn]

			const geometry =
				rawGeometry instanceof Uint8Array ? parseGeoPackagePolyline(rawGeometry, options.transform) : null

			const properties: Record<string, unknown> = {}

			for (const [key, value] of Object.entries(row)) {
				if (key === geomColumn) continue

				properties[key] = value
			}

			yield { properties, geometry }
		}
	}
}
