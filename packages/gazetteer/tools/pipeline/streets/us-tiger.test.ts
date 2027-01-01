// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { buildStreetTable } from "#tools/pipeline/streets"
import {
	encodeSyntheticDBF,
	encodeSyntheticPolylineSHP,
	type SyntheticDBFField,
} from "#tools/pipeline/streets/test-kit"
import {
	discoverTIGERStatePartitions,
	readTIGEREdges,
	tigerStreetLayerManifest,
	type TIGERReadStats,
} from "#tools/pipeline/streets/us-tiger"

const EDGES_FIELDS: readonly SyntheticDBFField[] = [
	{ name: "TLID", type: "N", length: 10 },
	{ name: "FULLNAME", type: "C", length: 40 },
	{ name: "ROADFLG", type: "C", length: 1 },
	{ name: "TNIDF", type: "N", length: 10 },
	{ name: "TNIDT", type: "N", length: 10 },
]

const FEATNAMES_FIELDS: readonly SyntheticDBFField[] = [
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

		const dbf = encodeSyntheticDBF(
			EDGES_FIELDS,
			[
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
			],
			{ encoding: "latin1" }
		)

		const featnames = encodeSyntheticDBF(
			FEATNAMES_FIELDS,
			[
				{ values: { TLID: "114239480", FULLNAME: "Dietz Ave" } },
				{ values: { TLID: "114239480", FULLNAME: "County Rd 16" } },
				{ values: { TLID: "114239777", FULLNAME: "Hawkins Ave" } },
			],
			{ encoding: "latin1" }
		)

		await Promise.all([
			writeLocalFile(encodeSyntheticPolylineSHP(shapes), shpPath),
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
