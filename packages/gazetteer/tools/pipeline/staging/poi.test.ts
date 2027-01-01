// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerCoverage, readLayerManifest } from "@mailwoman/core/layers"
import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { POILookup, type POIDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import { buildPOIFromStaging } from "#tools/pipeline/staging/poi"

describe("buildPOIFromStaging", () => {
	it("maps OSM tags to taxonomy categories, writes pre-assigned wof_ids into poi_place, and seals manifest + coverage", async () => {
		await using dir = await temporaryDirectory("staging-poi-")
		const stagingDir = dir.path("staging")
		const poiDir = stagingDir("kind=poi", "country=lu")

		await makeDirectories(poiDir)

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
					sha256: "e".repeat(64),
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
				totals: { rows: 2, files: 1, bytes: 200 },
				by_kind: { poi: { rows: 2, files: 1, bytes: 200 } },
				by_country: {},
				transforms: ["single-pass hrt-osm pass1+pass2 raw OSM extraction"],
			},
			stagingDir(STAGING_MANIFEST_FILE)
		)

		{
			using duckdb = await openDuckDB({ threads: 1 })

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('node', 10::BIGINT, 'LU', 'Café de Paris', 'amenity:cafe', 'amenity=cafe', NULL::VARCHAR, NULL::VARCHAR,
							49.6115, 6.1315, 0::UBIGINT, '12', 'Place d''Armes', '1136', 'Luxembourg', '{}',
							[101751765::BIGINT, 85685827::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('node', 11::BIGINT, 'LU', 'TotalEnergies', 'amenity:fuel', 'amenity=fuel', NULL::VARCHAR, 'Q154037',
							49.6120, 6.1320, 0::UBIGINT, '6', 'Op der Haart', '9999', 'Wemperhardt', '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, category, primary_tag, wikidata, brand_wikidata,
						lat, lon, h3_res9, addr_housenumber, addr_street, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(poiDir("part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)
		}

		const out = dir.path("poi-osm.db")

		const result = await buildPOIFromStaging({
			stagingDir,
			out,
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
			outcomes: null,
		})

		expect(result).toMatchObject({
			rows: 2,
			skipped: 0,
			categories: 2,
			wofLinks: 3,
			countries: { LU: 2 },
			byCategory: { cafe: 1, gas_station: 1 },
		})

		using lookup = new POILookup({ databasePath: out })

		const cafes = lookup.search({
			categoryIDs: ["cafe"],
			center: { latitude: 49.6115, longitude: 6.1315 },
			limit: 5,
		})

		expect(cafes).toHaveLength(1)
		expect(cafes[0]).toMatchObject({ name: "Café de Paris", categoryID: "cafe", street: "12 Place d'Armes" })

		using db = new DatabaseClient<POIDatabase>(out, { readOnly: true })

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-poi-lu",
			tier: "build-local",
			license: "ODbL-1.0",
			source: "openstreetmap:lu",
			sourceFilename: "luxembourg-latest.osm.pbf",
			sourceSHA256: "e".repeat(64),
		})

		const cell = shortCellToInt(cellToParent(latLngToCell(49.6115, 6.1315, 9), 6))
		const coverage = await readLayerCoverage(db, cell)

		expect(coverage).toMatchObject({ h3Cell: cell, basis: "source_present", observedRows: 2 })

		const places = db.prepare("SELECT rowid_key, place_id FROM poi_place ORDER BY rowid_key, place_id").all()

		expect(places).toHaveLength(3)
	})
})
