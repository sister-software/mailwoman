// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { readLayerCoverage, readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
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
})
