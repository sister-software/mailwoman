// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerCoverage, readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import type { StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { RangeStreetTable } from "@mailwoman/resolver-wof-wasm/httpvfs/street/table"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import { buildStreetTableFromStaging, stagingRoadToEdge } from "#tools/pipeline/staging/streets"

describe("stagingRoadToEdge", () => {
	it("preserves interior node_ids and pre-assigned wofIDs and drops unnamed ways", () => {
		expect(
			stagingRoadToEdge({
				elementType: "way",
				elementID: 1,
				country: "LU",
				name: null,
				highway: "secondary",
				refTag: "N1",
				startLat: 49.6,
				startLon: 6.1,
				midLat: 49.61,
				midLon: 6.11,
				endLat: 49.62,
				endLon: 6.12,
				lengthM: 200,
				nodeIDs: ["10", "20"],
				addrPostcode: null,
				addrCity: null,
				tagsJSON: "{}",
				wofIDs: [101],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			})
		).toBeNull()

		const edge = stagingRoadToEdge({
			elementType: "way",
			elementID: 2,
			country: "LU",
			name: "Grand-Rue / Groussgaass",
			highway: "residential",
			refTag: null,
			startLat: 49.61,
			startLon: 6.12,
			midLat: 49.611,
			midLon: 6.125,
			endLat: 49.612,
			endLon: 6.13,
			lengthM: 350,
			nodeIDs: ["100", "200", "300", "400"],
			addrPostcode: null,
			addrCity: null,
			tagsJSON: "{}",
			wofIDs: [101_751_765],
			wofBasis: "boundary",
			concordedWOFID: null,
			concordanceBasis: null,
		})

		expect(edge).toMatchObject({
			name: "Grand-Rue",
			alternateName: "Groussgaass",
			startNode: "100",
			endNode: "400",
			interiorNodes: ["200", "300"],
			wofIDs: [101_751_765],
		})
	})
})

describe("buildStreetTableFromStaging", () => {
	it("detects T-junction crossings at interior OSM nodes, writes pre-assigned wof_ids, manifest, and coverage", async () => {
		await using dir = await temporaryDirectory("staging-streets-")
		const stagingDir = dir.path("staging")
		const roadDir = stagingDir("kind=road", "country=lu")

		await makeDirectories(roadDir)

		await writeLocalJSONFile(
			{
				schema_version: 1,
				tool: "hrt extract",
				tool_version: "0.1.0",
				git_commit: "deadbeef",
				generated_at: "2026-12-04T06:00:00Z",
				input: {
					filename: "luxembourg-latest.osm.pbf",
					path: "/tmp/luxembourg-latest.osm.pbf",
					bytes: 1234,
					sha256: "a".repeat(64),
					pbf_header: {
						bounds: [5.7, 49.4, 6.5, 50.2],
						replication_timestamp: 1_796_338_851,
						snapshot_date: "2026-12-03T23:00:51Z",
						replication_sequence_number: 1,
						replication_base_url: "https://download.geofabrik.de/europe/luxembourg/updates",
						writing_program: "osmium",
						source: null,
					},
				},
				borders: null,
				totals: { rows: 3, files: 1, bytes: 100 },
				by_kind: { road: { rows: 3, files: 1, bytes: 100 } },
				by_country: {},
				transforms: ["single-pass hrt-osm pass1+pass2 raw OSM extraction"],
			},
			stagingDir(STAGING_MANIFEST_FILE)
		)

		const parquetPath = roadDir("part-00000.parquet").toString()

		{
			using duckdb = await openDuckDB({ threads: 1 })

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 1::BIGINT, 'LU', 'Avenue de la Liberté', 'primary', NULL::VARCHAR,
							49.6000, 6.1300, 49.6050, 6.1300, 49.6100, 6.1300, 1100.0,
							[10::BIGINT, 20::BIGINT, 30::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 2::BIGINT, 'LU', 'Rue de Strasbourg', 'residential', NULL::VARCHAR,
							49.6050, 6.1300, 49.6050, 6.1320, 49.6050, 6.1340, 290.0,
							[20::BIGINT, 40::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 3::BIGINT, 'LU', NULL::VARCHAR, 'secondary', 'N2',
							49.6200, 6.1400, 49.6210, 6.1410, 49.6220, 6.1420, 250.0,
							[50::BIGINT, 60::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, highway, ref_tag,
						start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m,
						node_ids, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(parquetPath)}' (FORMAT PARQUET)
			`)
		}

		const out = dir.path("streets.db")

		const result = await buildStreetTableFromStaging({
			stagingDir,
			out,
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
		})

		expect(result.countries).toEqual({ LU: 2 })

		expect(result.counts).toMatchObject({
			edges: 2,
			streets: 2,
			streetsWithoutPlace: 0,
			crossingNodes: 1,
			crossings: 1,
			crossingPlaceRows: 1,
		})

		expect(result.counts.coverageCells).toBeGreaterThan(0)
		expect(result.bytes).toBeGreaterThan(0)

		using db = new DatabaseClient<StreetTableDatabase & layerschemadatabase>(out, { readOnly: true })

		const lookup = new RangeStreetTable({
			query: async <Row>(sql: string, parameters: readonly unknown[] = []) =>
				db.prepare(sql).all(...(parameters as string[])) as Row[],
			bytesRead: async () => 0,
		})

		// Rue de Strasbourg meets Avenue de la Liberté at interior node 20 with exact coordinate (49.6050, 6.1300).
		const crossings = await lookup.findCrossings({
			first: "Avenue de la Liberté",
			second: "Rue de Strasbourg",
			places: [101_751_765],
		})

		expect(crossings).toHaveLength(1)
		expect(crossings[0]!.lat).toBeCloseTo(49.605, 5)
		expect(crossings[0]!.lon).toBeCloseTo(6.13, 5)

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-streets-lu",
			tier: "build-local",
			license: "ODbL-1.0",
			source: "openstreetmap:lu",
			sourceFilename: "luxembourg-latest.osm.pbf",
			sourceSHA256: "a".repeat(64),
			sourceSnapshotDate: "2026-12-03",
		})

		const cell = shortCellToInt(cellToParent(latLngToCell(49.605, 6.13, 9), 6))
		const coverage = await readLayerCoverage(db, cell)

		expect(coverage).toMatchObject({ h3Cell: cell, basis: "source_present" })
		expect(coverage?.observedRows).toBeGreaterThan(0)
	})

	it("processes multiple country partitions independently into one global sealed database", async () => {
		await using dir = await temporaryDirectory("staging-streets-multi-")
		const stagingDir = dir.path("staging")
		const frDir = stagingDir("kind=road", "country=fr")
		const brDir = stagingDir("kind=road", "country=br")

		await makeDirectories(frDir)
		await makeDirectories(brDir)

		await writeLocalJSONFile(
			{
				schema_version: 1,
				tool: "hrt extract",
				tool_version: "0.1.0",
				git_commit: "deadbeef",
				generated_at: "2026-12-04T06:00:00Z",
				input: {
					filename: "planet-261026.osm.pbf",
					path: "/tmp/planet-261026.osm.pbf",
					bytes: 1234,
					sha256: "b".repeat(64),
					pbf_header: {
						bounds: [-180, -90, 180, 90],
						replication_timestamp: 1_792_976_403,
						snapshot_date: "2026-10-26T01:00:03Z",
						replication_sequence_number: null,
						replication_base_url: null,
						writing_program: "planet-dump-ng",
						source: null,
					},
				},
				borders: null,
				totals: { rows: 4, files: 2, bytes: 200 },
				by_kind: { road: { rows: 4, files: 2, bytes: 200 } },
				by_country: {},
				transforms: ["single-pass hrt-osm pass1+pass2 raw OSM extraction"],
			},
			stagingDir(STAGING_MANIFEST_FILE)
		)

		const frParquet = frDir("part-00000.parquet").toString()
		const brParquet = brDir("part-00000.parquet").toString()

		{
			using duckdb = await openDuckDB({ threads: 1 })

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 1::BIGINT, 'FR', 'Rue de Rivoli', 'primary', NULL::VARCHAR,
							48.8550, 2.3500, 48.8560, 2.3520, 48.8570, 2.3540, 350.0,
							[100::BIGINT, 200::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751119::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 2::BIGINT, 'FR', 'Rue du Louvre', 'secondary', NULL::VARCHAR,
							48.8570, 2.3540, 48.8580, 2.3540, 48.8590, 2.3540, 220.0,
							[200::BIGINT, 300::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751119::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, highway, ref_tag,
						start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m,
						node_ids, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(frParquet)}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 3::BIGINT, 'BR', 'Avenida Paulista', 'primary', NULL::VARCHAR,
							-23.5610, -46.6560, -23.5620, -46.6550, -23.5630, -46.6540, 310.0,
							[400::BIGINT, 500::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101965533::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 4::BIGINT, 'BR', 'Rua Augusta', 'secondary', NULL::VARCHAR,
							-23.5630, -46.6540, -23.5640, -46.6540, -23.5650, -46.6540, 210.0,
							[500::BIGINT, 600::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101965533::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, highway, ref_tag,
						start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m,
						node_ids, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(brParquet)}' (FORMAT PARQUET)
			`)
		}

		const seenPartitions: string[] = []
		const out = dir.path("streets.db")

		const result = await buildStreetTableFromStaging({
			stagingDir,
			out,
			createdAt: "2026-12-05T05:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
			onPartition: (country, index, total) => {
				seenPartitions.push(`${country}:${index}/${total}`)
			},
		})

		expect(seenPartitions).toEqual(["br:1/2", "fr:2/2"])
		expect(result.countries).toEqual({ BR: 2, FR: 2 })
		expect(result.counts).toMatchObject({ edges: 4, streets: 4, crossings: 2, crossingPlaceRows: 2 })

		using db = new DatabaseClient<StreetTableDatabase & layerschemadatabase>(out, { readOnly: true })

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-streets-global",
			source: "openstreetmap:planet",
			version: "2026-10-26",
			sourceSnapshotDate: "2026-10-26",
		})

		const lookup = new RangeStreetTable({
			query: async <Row>(sql: string, parameters: readonly unknown[] = []) =>
				db.prepare(sql).all(...(parameters as string[])) as Row[],
			bytesRead: async () => 0,
		})

		expect(
			(await lookup.findStreets({ street: "Rue de Rivoli", places: [101_751_119] })).map(({ name }) => name)
		).toEqual(["Rue de Rivoli"])

		expect(
			(await lookup.findStreets({ street: "Avenida Paulista", places: [101_965_533] })).map(({ name }) => name)
		).toEqual(["Avenida Paulista"])

		const frCell = shortCellToInt(cellToParent(latLngToCell(48.856, 2.352, 9), 6))
		const brCell = shortCellToInt(cellToParent(latLngToCell(-23.562, -46.655, 9), 6))

		expect(await readLayerCoverage(db, frCell)).toMatchObject({ h3Cell: frCell })
		expect(await readLayerCoverage(db, brCell)).toMatchObject({ h3Cell: brCell })
	})

	it("splits an oversized single-country partition into longitude bands when maxPartitionEdges is exceeded", async () => {
		await using dir = await temporaryDirectory("staging-streets-bands-")
		const stagingDir = dir.path("staging")
		const usDir = stagingDir("kind=road", "country=us")

		await makeDirectories(usDir)

		await writeLocalJSONFile(
			{
				schema_version: 1,
				tool: "hrt extract",
				tool_version: "0.1.0",
				git_commit: "deadbeef",
				generated_at: "2026-12-04T06:00:00Z",
				input: {
					filename: "planet-261026.osm.pbf",
					path: "/tmp/planet-261026.osm.pbf",
					bytes: 1234,
					sha256: "c".repeat(64),
					pbf_header: {
						bounds: [-180, -90, 180, 90],
						replication_timestamp: 1_792_976_403,
						snapshot_date: "2026-10-26T01:00:03Z",
						replication_sequence_number: null,
						replication_base_url: null,
						writing_program: "planet-dump-ng",
						source: null,
					},
				},
				borders: null,
				totals: { rows: 4, files: 1, bytes: 200 },
				by_kind: { road: { rows: 4, files: 1, bytes: 200 } },
				by_country: {},
				transforms: ["single-pass hrt-osm pass1+pass2 raw OSM extraction"],
			},
			stagingDir(STAGING_MANIFEST_FILE)
		)

		const usParquet = usDir("part-00000.parquet").toString()

		{
			using duckdb = await openDuckDB({ threads: 1 })

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 1::BIGINT, 'US', 'Market Street', 'primary', NULL::VARCHAR,
							37.7700, -122.4200, 37.7750, -122.4150, 37.7800, -122.4100, 500.0,
							[10::BIGINT, 20::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[85922583::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 2::BIGINT, 'US', 'Mission Street', 'secondary', NULL::VARCHAR,
							37.7800, -122.4100, 37.7820, -122.4080, 37.7840, -122.4060, 300.0,
							[20::BIGINT, 30::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[85922583::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 3::BIGINT, 'US', 'Broadway', 'primary', NULL::VARCHAR,
							40.7100, -74.0100, 40.7150, -74.0050, 40.7200, -74.0000, 600.0,
							[40::BIGINT, 50::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[85977539::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 4::BIGINT, 'US', 'Canal Street', 'secondary', NULL::VARCHAR,
							40.7200, -74.0000, 40.7200, -73.9980, 40.7200, -73.9960, 250.0,
							[50::BIGINT, 60::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[85977539::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, highway, ref_tag,
						start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m,
						node_ids, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(usParquet)}' (FORMAT PARQUET)
			`)
		}

		const out = dir.path("streets.db")

		const result = await buildStreetTableFromStaging({
			stagingDir,
			out,
			maxPartitionEdges: 2,
			createdAt: "2026-12-05T05:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
		})

		expect(result.countries).toEqual({ US: 4 })
		expect(result.counts).toMatchObject({ edges: 4, streets: 4, crossings: 2, crossingPlaceRows: 2 })

		using db = new DatabaseClient<StreetTableDatabase>(out, { readOnly: true })

		const lookup = new RangeStreetTable({
			query: async <Row>(sql: string, parameters: readonly unknown[] = []) =>
				db.prepare(sql).all(...(parameters as string[])) as Row[],
			bytesRead: async () => 0,
		})

		expect(
			await lookup.findCrossings({ first: "Market Street", second: "Mission Street", places: [85_922_583] })
		).toHaveLength(1)

		expect(
			await lookup.findCrossings({ first: "Broadway", second: "Canal Street", places: [85_977_539] })
		).toHaveLength(1)
	})
})
