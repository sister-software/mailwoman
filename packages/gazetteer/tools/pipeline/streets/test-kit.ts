// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Synthetic ESRI Shapefile, dBASE, GeoPackage WKB, and candidate gazetteer builders for street tests.
 */

import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"

const SHP_POLYLINE_2D = 3
const EWKB_Z_FLAG = 0x80_00_00_00
const EWKB_SRID_FLAG = 0x20_00_00_00

export interface SyntheticDBFField {
	name: string
	type: "C" | "N"
	length: number
}

export interface SyntheticDBFRow {
	values: Readonly<Record<string, string | Buffer>>
	deleted?: boolean
}

export function encodeSyntheticDBF(
	fields: readonly SyntheticDBFField[],
	rows: readonly SyntheticDBFRow[],
	options: { encoding?: BufferEncoding; languageDriverID?: number } = {}
): Buffer {
	const encoding = options.encoding ?? "utf8"
	const headerLength = 32 + fields.length * 32 + 1
	const recordLength = 1 + fields.reduce((sum, field) => sum + field.length, 0)
	const buffer = Buffer.alloc(headerLength + rows.length * recordLength + 1, 0x20)

	buffer[0] = 0x03
	buffer.writeUInt32LE(rows.length, 4)
	buffer.writeUInt16LE(headerLength, 8)
	buffer.writeUInt16LE(recordLength, 10)
	buffer[29] = options.languageDriverID ?? 0

	let offset = 32

	for (const field of fields) {
		buffer.fill(0, offset, offset + 32)
		buffer.write(field.name.slice(0, 10), offset, "ascii")
		buffer[offset + 11] = field.type.charCodeAt(0)
		buffer[offset + 16] = field.length
		offset += 32
	}

	buffer[offset] = 0x0d

	for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
		const row = rows[rowIndex]!
		const recordStart = headerLength + rowIndex * recordLength

		buffer[recordStart] = row.deleted ? 0x2a : 0x20

		let fieldOffset = 1

		for (const field of fields) {
			const raw = row.values[field.name]

			if (Buffer.isBuffer(raw)) {
				raw.copy(buffer, recordStart + fieldOffset, 0, Math.min(raw.byteLength, field.length))
			} else if (typeof raw === "string") {
				const encoded = Buffer.from(raw, encoding)

				encoded.copy(buffer, recordStart + fieldOffset, 0, Math.min(encoded.byteLength, field.length))
			}

			fieldOffset += field.length
		}
	}

	buffer[buffer.byteLength - 1] = 0x1a

	return buffer
}

export function encodeSyntheticPolylineSHP(
	shapes: ReadonlyArray<ReadonlyArray<readonly [lon: number, lat: number]> | null>,
	shapeType: 3 | 13 | 23 = 3
): Buffer {
	const chunks: Buffer[] = []
	let minX = Infinity
	let minY = Infinity
	let maxX = -Infinity
	let maxY = -Infinity

	for (let index = 0; index < shapes.length; index++) {
		const points = shapes[index]

		if (!points || !points.length) {
			const rec = Buffer.alloc(12)

			rec.writeInt32BE(index + 1, 0)
			rec.writeInt32BE(2, 4)
			rec.writeInt32LE(0, 8)
			chunks.push(rec)

			continue
		}

		let x0 = Infinity
		let y0 = Infinity
		let x1 = -Infinity
		let y1 = -Infinity

		for (const [lon, lat] of points) {
			x0 = Math.min(x0, lon)
			y0 = Math.min(y0, lat)
			x1 = Math.max(x1, lon)
			y1 = Math.max(y1, lat)
		}

		minX = Math.min(minX, x0)
		minY = Math.min(minY, y0)
		maxX = Math.max(maxX, x1)
		maxY = Math.max(maxY, y1)

		const extraBytes = shapeType === SHP_POLYLINE_2D ? 0 : (2 + points.length) * 8
		const contentBytes = 4 + 32 + 4 + 4 + 4 + points.length * 16 + extraBytes
		const rec = Buffer.alloc(8 + contentBytes)

		rec.writeInt32BE(index + 1, 0)
		rec.writeInt32BE(contentBytes / 2, 4)
		rec.writeInt32LE(shapeType, 8)
		rec.writeDoubleLE(x0, 12)
		rec.writeDoubleLE(y0, 20)
		rec.writeDoubleLE(x1, 28)
		rec.writeDoubleLE(y1, 36)
		rec.writeInt32LE(1, 44)
		rec.writeInt32LE(points.length, 48)
		rec.writeInt32LE(0, 52)

		for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
			const [lon, lat] = points[pointIndex]!

			rec.writeDoubleLE(lon, 56 + pointIndex * 16)
			rec.writeDoubleLE(lat, 56 + pointIndex * 16 + 8)
		}

		chunks.push(rec)
	}

	const bodyLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
	const header = Buffer.alloc(100)

	header.writeInt32BE(9994, 0)
	header.writeInt32BE((100 + bodyLength) / 2, 24)
	header.writeInt32LE(1000, 28)
	header.writeInt32LE(shapeType, 32)
	header.writeDoubleLE(Number.isFinite(minX) ? minX : 0, 36)
	header.writeDoubleLE(Number.isFinite(minY) ? minY : 0, 44)
	header.writeDoubleLE(Number.isFinite(maxX) ? maxX : 0, 52)
	header.writeDoubleLE(Number.isFinite(maxY) ? maxY : 0, 60)

	return Buffer.concat([header, ...chunks])
}

export function encodeWKBLineString(
	points: ReadonlyArray<readonly [lon: number, lat: number]>,
	options: { littleEndian?: boolean; hasZ?: boolean; srid?: number } = {}
): Buffer {
	const le = options.littleEndian ?? true
	const hasZ = options.hasZ ?? false
	const srid = options.srid
	const stride = hasZ ? 3 : 2
	const headerSize = 1 + 4 + (typeof srid === "number" ? 4 : 0) + 4
	const buf = Buffer.alloc(headerSize + points.length * stride * 8)

	let offset = 0

	buf[offset] = le ? 1 : 0
	offset += 1

	let typeCode = hasZ ? 1002 : 2

	if (typeof srid === "number") {
		typeCode = 2 | (hasZ ? EWKB_Z_FLAG : 0) | EWKB_SRID_FLAG
	}

	if (le) {
		buf.writeUInt32LE(typeCode >>> 0, offset)
	} else {
		buf.writeUInt32BE(typeCode >>> 0, offset)
	}

	offset += 4

	if (typeof srid === "number") {
		if (le) {
			buf.writeUInt32LE(srid, offset)
		} else {
			buf.writeUInt32BE(srid, offset)
		}

		offset += 4
	}

	if (le) {
		buf.writeUInt32LE(points.length, offset)
	} else {
		buf.writeUInt32BE(points.length, offset)
	}

	offset += 4

	for (const [lon, lat] of points) {
		if (le) {
			buf.writeDoubleLE(lon, offset)
			buf.writeDoubleLE(lat, offset + 8)
		} else {
			buf.writeDoubleBE(lon, offset)
			buf.writeDoubleBE(lat, offset + 8)
		}

		offset += 16

		if (hasZ) {
			if (le) {
				buf.writeDoubleLE(10, offset)
			} else {
				buf.writeDoubleBE(10, offset)
			}

			offset += 8
		}
	}

	return buf
}

export function encodeWKBMultiLineString(
	lines: ReadonlyArray<ReadonlyArray<readonly [lon: number, lat: number]>>,
	options: { littleEndian?: boolean } = {}
): Buffer {
	const le = options.littleEndian ?? true
	const header = Buffer.alloc(9)

	header[0] = le ? 1 : 0

	if (le) {
		header.writeUInt32LE(5, 1)
		header.writeUInt32LE(lines.length, 5)
	} else {
		header.writeUInt32BE(5, 1)
		header.writeUInt32BE(lines.length, 5)
	}

	return Buffer.concat([header, ...lines.map((line) => encodeWKBLineString(line, { littleEndian: le }))])
}

export function wrapGeoPackageBlob(wkb: Buffer, options: { withEnvelope?: boolean; empty?: boolean } = {}): Buffer {
	const withEnvelope = options.withEnvelope ?? false
	const empty = options.empty ?? false
	const flags = 0x01 | (withEnvelope ? 0x02 : 0x00) | (empty ? 0x10 : 0x00)
	const headerSize = 8 + (withEnvelope ? 32 : 0)
	const header = Buffer.alloc(headerSize)

	header[0] = 0x47
	header[1] = 0x50
	header[2] = 0
	header[3] = flags
	header.writeInt32LE(4326, 4)

	return empty ? header : Buffer.concat([header, wkb])
}

export function makeSyntheticCandidateDB(
	path: string,
	rows: ReadonlyArray<[id: number, country: string, minLat: number, maxLat: number, minLon: number, maxLon: number]>
): void {
	using db = new DatabaseClient<CandidateDatabase>(path)

	db.exec(
		`CREATE TABLE placetype_codes (id INTEGER, placetype TEXT);
		 CREATE TABLE country_codes (id INTEGER, code TEXT);
		 CREATE TABLE candidate (spr_id INTEGER, placetype_id INTEGER, country_id INTEGER, is_primary INTEGER,
		   min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL);
		 INSERT INTO placetype_codes VALUES (1, 'locality');`
	)

	const countries = [...new Set(rows.map((row) => row[1]))]

	countries.forEach((country, index) => {
		db.prepare("INSERT INTO country_codes VALUES (?, ?)").run(index + 1, country)
	})

	for (const [id, country, minLat, maxLat, minLon, maxLon] of rows) {
		const countryID = countries.indexOf(country) + 1

		db.prepare("INSERT INTO candidate VALUES (?, 1, ?, 1, ?, ?, ?, ?)").run(
			id,
			countryID,
			minLat,
			maxLat,
			minLon,
			maxLon
		)
	}
}
