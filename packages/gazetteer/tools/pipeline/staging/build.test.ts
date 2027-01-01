// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { buildFromStaging, type BuildFromStagingSummary } from "#tools/pipeline/staging/build"

describe("buildFromStaging", () => {
	it("runs all five consumers in one invocation and writes build-summary.json", async () => {
		await using dir = await temporaryDirectory("staging-orchestrator-")
		const stagingDir = dir.path("staging")

		for (const kind of ["address", "road", "poi", "place", "feature"]) {
			await makeDirectories(stagingDir(`kind=${kind}`, "country=lu"))
		}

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
					sha256: "2".repeat(64),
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
				totals: { rows: 6, files: 5, bytes: 500 },
				by_kind: {
					address: { rows: 1, files: 1, bytes: 100 },
					road: { rows: 2, files: 1, bytes: 100 },
					poi: { rows: 1, files: 1, bytes: 100 },
					place: { rows: 1, files: 1, bytes: 100 },
					feature: { rows: 1, files: 1, bytes: 100 },
				},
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
						('way', 1::BIGINT, 'polygon', 'LU', 49.6110, 6.1310, 0::UBIGINT, '12', NULL::VARCHAR, NULL::VARCHAR,
							NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, '1661', 'Luxembourg', NULL::VARCHAR, NULL::VARCHAR,
							NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, true, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, geometry_kind, country, lat, lon, h3_res9, housenumber, housename, street,
						place, unit, flats, postcode, city, suburb, subdistrict, district, province, state, country_tag,
						interpolation, name, is_building, tags_json, wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(stagingDir("kind=address", "country=lu", "part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 10::BIGINT, 'LU', 'Grand-Rue', 'residential', NULL::VARCHAR,
							49.6105, 6.1310, 49.6110, 6.1310, 49.6115, 6.1310, 111.0,
							[1::BIGINT, 2::BIGINT, 3::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 11::BIGINT, 'LU', 'Rue Philippe II', 'residential', NULL::VARCHAR,
							49.6110, 6.1310, 49.6110, 6.1320, 49.6110, 6.1330, 144.0,
							[2::BIGINT, 4::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, highway, ref_tag,
						start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m,
						node_ids, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(stagingDir("kind=road", "country=lu", "part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 20::BIGINT, 'LU', 'Parc Municipal', 'leisure:park', 'leisure=park', 'Q999', NULL::VARCHAR,
							49.6120, 6.1280, 0::UBIGINT, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR,
							'{"name":"Parc Municipal","wikidata":"Q999"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, category, primary_tag, wikidata, brand_wikidata,
						lat, lon, h3_res9, addr_housenumber, addr_street, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(stagingDir("kind=poi", "country=lu", "part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('node', 30::BIGINT, 'LU', 'city', NULL::VARCHAR, NULL::VARCHAR, 'Luxembourg', 'Q1842', 130000::BIGINT,
							49.6117, 6.1319, 6.1319, 49.6117, 6.1319, 49.6117, 0::UBIGINT,
							'{"name":"Luxembourg","place":"city","wikidata":"Q1842"}',
							[101751765::BIGINT], 'boundary', 101751765::BIGINT, 'wikidata')
					) AS t(
						element_type, element_id, country, place, admin_level, boundary, name, wikidata, population,
						lat, lon, bbox_w, bbox_s, bbox_e, bbox_n, h3_res9, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(stagingDir("kind=place", "country=lu", "part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('power', 'way', 40::BIGINT, 'polygon', 'LU', 'Poste Bertrange', 'power=substation',
							49.6100, 6.0500, 6.049, 49.609, 6.051, 49.611, 0::UBIGINT, '{"power":"substation"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						collection, element_type, element_id, geometry_kind, country, name, kind_tag,
						lat, lon, bbox_w, bbox_s, bbox_e, bbox_n, h3_res9, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(stagingDir("kind=feature", "country=lu", "part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)
		}

		const outDir = dir.path("out")

		const summary = await buildFromStaging({
			stagingDir,
			outDir,
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node packages/mailwoman/tools/dev-tools/osm/build-from-staging.run.ts",
			duckdb: { threads: 1 },
			outcomes: null,
		})

		expect(summary.address?.totalWritten).toBe(1)
		expect(summary.address?.totalRecovered).toBe(1)
		expect(summary.street?.counts.crossings).toBe(1)
		expect(summary.poi?.rows).toBe(1)
		expect(summary.power?.rows).toBe(1)
		expect(summary.places?.landmarkEntities).toBe(2)
		expect(summary.places?.concordedWOFCount).toBe(1)

		expect(await pathExists(outDir("build-summary.json"))).toBe(true)

		const written = await readLocalJSONFile<BuildFromStagingSummary>(outDir("build-summary.json"))

		expect(written.consumers).toEqual(["address", "street", "poi", "power", "places"])
	})
})
