// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { buildFeatureCollectionFromStaging } from "#tools/pipeline/staging/feature"

describe("buildFeatureCollectionFromStaging", () => {
	it("filters kind=feature Parquet partitions to the requested collection", async () => {
		await using dir = await temporaryDirectory("staging-feature-driver-")
		const stagingDir = dir.path("staging")
		const featureDir = stagingDir("kind=feature", "country=lu")

		await makeDirectories(featureDir)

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
					sha256: "1".repeat(64),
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
				by_kind: { feature: { rows: 2, files: 1, bytes: 200 } },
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
						('power', 'way', 1::BIGINT, 'polygon', 'LU', 'Substation A', 'power=substation',
							49.65, 6.14, 6.13, 49.64, 6.15, 49.66, 0::UBIGINT, '{"power":"substation"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('railway', 'node', 2::BIGINT, 'point', 'LU', 'Station B', 'railway=station',
							49.61, 6.16, 6.16, 49.61, 6.16, 49.61, 0::UBIGINT, '{"railway":"station"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						collection, element_type, element_id, geometry_kind, country, name, kind_tag,
						lat, lon, bbox_w, bbox_s, bbox_e, bbox_n, h3_res9, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(featureDir("part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)
		}

		const out = dir.path("power.db")

		const result = await buildFeatureCollectionFromStaging({
			stagingDir,
			collection: "power",
			out,
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
		})

		expect(result).toMatchObject({
			collection: "power",
			rows: 1,
			wofLinks: 1,
			byKindTag: { "power=substation": 1 },
			countries: { LU: 1 },
		})
	})
})
