// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { describe, expect, it } from "vitest"

import { buildAddressPointsFromStaging } from "#tools/pipeline/staging/address"

describe("buildAddressPointsFromStaging", () => {
	it("builds per-country address-points-<cc>-<cc>.db from Parquet partitions with global nearest-way recovery", async () => {
		await using dir = await temporaryDirectory("staging-addr-driver-")
		const stagingDir = dir.path("staging")
		const addrDir = stagingDir("kind=address", "country=lu")
		const roadDir = stagingDir("kind=road", "country=lu")

		await makeDirectories(addrDir)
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
					sha256: "c".repeat(64),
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
				totals: { rows: 3, files: 2, bytes: 200 },
				by_kind: { address: { rows: 2, files: 1, bytes: 100 }, road: { rows: 1, files: 1, bytes: 100 } },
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
						('node', 1::BIGINT, 'point', 'LU', 49.611, 6.131, 0::UBIGINT, '5', NULL::VARCHAR, 'Grand-Rue',
							NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, '1661', 'Luxembourg', NULL::VARCHAR, NULL::VARCHAR,
							NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, false, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 2::BIGINT, 'polygon', 'LU', 49.61105, 6.13105, 0::UBIGINT, '7', NULL::VARCHAR, NULL::VARCHAR,
							NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, '1661', 'Luxembourg', NULL::VARCHAR, NULL::VARCHAR,
							NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, true, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, geometry_kind, country, lat, lon, h3_res9, housenumber, housename, street,
						place, unit, flats, postcode, city, suburb, subdistrict, district, province, state, country_tag,
						interpolation, name, is_building, tags_json, wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(addrDir("part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('way', 10::BIGINT, 'LU', 'Grand-Rue', 'residential', NULL::VARCHAR,
							49.6105, 6.1310, 49.6110, 6.1310, 49.6115, 6.1310, 111.0,
							[1::BIGINT, 2::BIGINT], NULL::VARCHAR, NULL::VARCHAR, '{}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, highway, ref_tag,
						start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m,
						node_ids, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(roadDir("part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)
		}

		const outDir = dir.path("out")

		const result = await buildAddressPointsFromStaging({
			stagingDir,
			outDir,
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
		})

		expect(result.totalWritten).toBe(2)
		expect(result.totalRecovered).toBe(1)
		expect(result.countries).toHaveLength(1)
		expect(result.countries[0]!.country).toBe("LU")

		using lookup = new AddressPointSqliteLookup(result.countries[0]!.out, {
			streetLocale: streetLocaleForCountry("lu"),
			localityLevel: "finest",
		})

		expect(lookup.find({ street: "Grand-Rue", number: "7", postcode: "1661", bbox: null })).toMatchObject({
			source: "openstreetmap:lu#recovered",
		})
	})
})
