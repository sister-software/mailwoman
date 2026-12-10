// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalFile } from "@mailwoman/core/fs/writers"
import { LayerTier, readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { buildStreetTable } from "#tools/pipeline/streets"
import {
	discoverTIGERStatePartitions,
	readTIGEREdges,
	tigerStreetLayerManifest,
	type TIGERReadStats,
} from "#tools/pipeline/streets/us-tiger"

interface SyntheticField {
	name: string
	type: "C" | "N"
	length: number
}

function encodeDBF(
	fields: readonly SyntheticField[],
	rows: ReadonlyArray<{ values: Readonly<Record<string, string>>; deleted?: boolean }>
): Buffer {
	const headerLength = 32 + fields.length * 32 + 1
	const recordLength = 1 + fields.reduce((sum, field) => sum + field.length, 0)
	const buffer = Buffer.alloc(headerLength + rows.length * recordLength + 1, 0x20)

	buffer[0] = 0x03
	buffer.writeUInt32LE(rows.length, 4)
	buffer.writeUInt16LE(headerLength, 8)
	buffer.writeUInt16LE(recordLength, 10)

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
			const value = (row.values[field.name] ?? "").slice(0, field.length)

			buffer.write(value, recordStart + fieldOffset, field.length, "latin1")
			fieldOffset += field.length
		}
	}

	buffer[buffer.byteLength - 1] = 0x1a

	return buffer
}

function encodePolylineSHP(shapes: ReadonlyArray<ReadonlyArray<readonly [lon: number, lat: number]> | null>): Buffer {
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

		const contentBytes = 4 + 32 + 4 + 4 + 4 + points.length * 16
		const rec = Buffer.alloc(8 + contentBytes)

		rec.writeInt32BE(index + 1, 0)
		rec.writeInt32BE(contentBytes / 2, 4)
		rec.writeInt32LE(3, 8)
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
	header.writeInt32LE(3, 32)
	header.writeDoubleLE(Number.isFinite(minX) ? minX : 0, 36)
	header.writeDoubleLE(Number.isFinite(minY) ? minY : 0, 44)
	header.writeDoubleLE(Number.isFinite(maxX) ? maxX : 0, 52)
	header.writeDoubleLE(Number.isFinite(maxY) ? maxY : 0, 60)

	return Buffer.concat([header, ...chunks])
}

const EDGES_FIELDS: readonly SyntheticField[] = [
	{ name: "TLID", type: "N", length: 10 },
	{ name: "FULLNAME", type: "C", length: 40 },
	{ name: "ROADFLG", type: "C", length: 1 },
	{ name: "TNIDF", type: "N", length: 10 },
	{ name: "TNIDT", type: "N", length: 10 },
]

const FEATNAMES_FIELDS: readonly SyntheticField[] = [
	{ name: "TLID", type: "N", length: 10 },
	{ name: "FULLNAME", type: "C", length: 40 },
]

describe("US TIGER/Line street adapter", () => {
	it("filters to ROADFLG='Y' named edges, joins FEATNAMES alternates, and maps TNIDF/TNIDT crossings", async () => {
		await using directory = await temporaryDirectory("tiger-edges-")
		const shpPath = directory.path("tl_2023_36103_edges.shp")
		const dbfPath = directory.path("tl_2023_36103_edges.dbf")
		const featnamesPath = directory.path("tl_2023_36103_featnames.dbf")

		const shapes: Array<Array<[number, number]> | null> = [
			[
				[-73.119311, 40.863897],
				[-73.1194, 40.8637],
				[-73.1195, 40.8635],
			],
			[
				[-73.119311, 40.863897],
				[-73.1191, 40.8641],
			],
			[
				[-73.12, 40.865],
				[-73.121, 40.866],
			],
			[
				[-73.118, 40.862],
				[-73.117, 40.863],
			],
			[
				[-73.116, 40.861],
				[-73.115, 40.862],
			],
			[
				[-73.114, 40.86],
				[-73.113, 40.861],
			],
		]

		const dbf = encodeDBF(EDGES_FIELDS, [
			{
				values: {
					TLID: "114076917",
					FULLNAME: "Astor Ct",
					ROADFLG: "Y",
					TNIDF: "42887090",
					TNIDT: "42887091",
				},
			},
			{
				values: {
					TLID: "114239480",
					FULLNAME: "Dietz Ave",
					ROADFLG: "Y",
					TNIDF: "42887090",
					TNIDT: "42904805",
				},
			},
			{
				values: {
					TLID: "114239999",
					FULLNAME: "Long Island Rail Rd",
					ROADFLG: "N",
					TNIDF: "100",
					TNIDT: "101",
				},
			},
			{
				values: {
					TLID: "114239888",
					FULLNAME: "",
					ROADFLG: "Y",
					TNIDF: "200",
					TNIDT: "201",
				},
			},
			{
				values: {
					TLID: "114239777",
					FULLNAME: "",
					ROADFLG: "Y",
					TNIDF: "300",
					TNIDT: "301",
				},
			},
			{
				values: {
					TLID: "114239666",
					FULLNAME: "Deleted Ln",
					ROADFLG: "Y",
					TNIDF: "400",
					TNIDT: "401",
				},
				deleted: true,
			},
		])

		const featnames = encodeDBF(FEATNAMES_FIELDS, [
			{ values: { TLID: "114239480", FULLNAME: "Dietz Ave" } },
			{ values: { TLID: "114239480", FULLNAME: "County Rd 16" } },
			{ values: { TLID: "114239777", FULLNAME: "Hawkins Ave" } },
		])

		await Promise.all([
			writeLocalFile(encodePolylineSHP(shapes), shpPath),
			writeLocalFile(dbf, dbfPath),
			writeLocalFile(featnames, featnamesPath),
		])

		const stats: TIGERReadStats = {
			counties: 0,
			records: 0,
			keptEdges: 0,
			skippedNonRoad: 0,
			skippedUnnamed: 0,
			skippedGeometry: 0,
			alternateNames: 0,
		}

		const edges = await Array.fromAsync(readTIGEREdges(shpPath, { stats }))

		expect(stats).toEqual({
			counties: 1,
			records: 5,
			keptEdges: 3,
			skippedNonRoad: 1,
			skippedUnnamed: 1,
			skippedGeometry: 0,
			alternateNames: 1,
		})

		expect(edges).toHaveLength(3)

		expect(edges[0]).toMatchObject({
			name: "Astor Ct",
			startNode: "42887090",
			endNode: "42887091",
			start: { lat: 40.863897, lon: -73.119311 },
			middle: { lat: 40.8637, lon: -73.1194 },
			end: { lat: 40.8635, lon: -73.1195 },
		})

		expect(edges[0]!.meters).toBeGreaterThan(40)
		expect(edges[0]!.meters).toBeLessThan(60)

		expect(edges[1]).toMatchObject({
			name: "Dietz Ave",
			alternateName: "County Rd 16",
			startNode: "42887090",
			endNode: "42904805",
		})

		expect(edges[2]).toMatchObject({
			name: "Hawkins Ave",
			startNode: "300",
			endNode: "301",
		})

		// Build a full schema v2 street table from the streamed edges and verify crossing & manifest.
		const candidatePath = directory.path("candidate.db")

		{
			using db = new DatabaseClient<CandidateDatabase>(candidatePath)

			db.exec(
				`CREATE TABLE placetype_codes (id INTEGER, placetype TEXT);
				 CREATE TABLE country_codes (id INTEGER, code TEXT);
				 CREATE TABLE candidate (spr_id INTEGER, placetype_id INTEGER, country_id INTEGER, is_primary INTEGER,
				   min_lat REAL, max_lat REAL, min_lon REAL, max_lon REAL);
				 INSERT INTO placetype_codes VALUES (1, 'locality');
				 INSERT INTO country_codes VALUES (1, 'US');
				 INSERT INTO candidate VALUES (85978479, 1, 1, 1, 40.84, 40.89, -73.14, -73.09);`
			)
		}

		const out = directory.path("us-ny.db")

		const manifest = tigerStreetLayerManifest({
			release: "TIGER2023",
			region: "us-ny",
			buildCmd: "mailwoman gazetteer build streets --source us-tiger --subdivision US-NY",
			buildSHA: "0123456",
			createdAt: "2026-12-10T00:00:00.000Z",
		})

		const counts = await buildStreetTable({
			edges: readTIGEREdges(shpPath),
			countries: ["US"],
			candidatePath,
			manifest,
			out,
		})

		expect(counts).toMatchObject({
			edges: 3,
			streets: 3,
			crossingNodes: 1,
			crossings: 1,
		})

		{
			using db = new DatabaseClient<StreetTableDatabase & layerschemadatabase>(out, { readOnly: true })
			const stored = await readLayerManifest(db)

			expect(stored).toMatchObject({
				name: "streets-us-ny-tiger",
				version: "TIGER2023",
				tier: LayerTier.Shipped,
				license: "LicenseRef-USGov-Public-Domain",
				attribution: "U.S. Census Bureau TIGER/Line",
				source: "tiger:us",
				sourceVintage: "TIGER2023",
			})
		}

		using lookup = new StreetTableCentroidLookup(out)

		expect(lookup.findCrossings({ first: "Astor Ct", second: "Dietz Ave", places: [85_978_479] })).toMatchObject([
			{ lat: 40.863897, lon: -73.119311, nodes: 1, source: "tiger:us", release: "TIGER2023" },
		])

		expect(lookup.find({ street: "County Rd 16", places: [85_978_479] })).toMatchObject({
			source: "tiger:us",
			release: "TIGER2023",
		})
	})

	it("groups county EDGES shapefiles by US state FIPS and filters by subdivision", async () => {
		await using directory = await temporaryDirectory("tiger-partitions-")

		for (const name of [
			"tl_2023_36059_edges.shp",
			"tl_2023_36103_edges.shp",
			"tl_2023_06037_edges.shp",
			"tl_2023_72127_edges.shp",
			"tl_2023_36103_edges.dbf",
		]) {
			await writeLocalFile("", directory.path(name))
		}

		const all = await discoverTIGERStatePartitions(directory.path)

		expect(
			all.map((partition) => ({
				region: partition.region,
				subdivision: partition.subdivision,
				count: partition.counties.length,
			}))
		).toEqual([
			{ region: "us-ca", subdivision: "US-CA", count: 1 },
			{ region: "us-ny", subdivision: "US-NY", count: 2 },
			{ region: "us-pr", subdivision: "US-PR", count: 1 },
		])

		expect((await discoverTIGERStatePartitions(directory.path, { subdivision: "US-NY" })).map((p) => p.region)).toEqual(
			["us-ny"]
		)

		expect((await discoverTIGERStatePartitions(directory.path, { subdivision: "ny" })).map((p) => p.region)).toEqual([
			"us-ny",
		])

		expect((await discoverTIGERStatePartitions(directory.path, { subdivision: "36" })).map((p) => p.region)).toEqual([
			"us-ny",
		])
	})
})
