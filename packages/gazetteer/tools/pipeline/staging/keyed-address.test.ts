// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { localAddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/local-runner"
import { AddressKeyPointLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import { parseAddressLayerManifest } from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { buildKeyedOSMAddressLayersFromStaging } from "#tools/pipeline/staging/keyed-address"

describe("buildKeyedOSMAddressLayersFromStaging", () => {
	it("builds keyed lookup.db + detail.db + manifest.json with wof_ids in key_place", async () => {
		await using dir = await temporaryDirectory("osm-address-layer-test-")
		const stagingDir = dir.path("staging")
		const outDir = dir.path("out")
		const deDir = stagingDir("kind=address", "country=de")

		await makeDirectories(deDir)

		await writeLocalJSONFile(
			{
				schema_version: 1,
				tool: "hrt extract",
				tool_version: "0.1.0",
				git_commit: "deadbeef",
				generated_at: "2026-10-26T06:00:00Z",
				input: {
					filename: "planet-261026.osm.pbf",
					path: "/tmp/planet-261026.osm.pbf",
					bytes: 1234,
					sha256: "a".repeat(64),
					pbf_header: {
						bounds: [-180, -90, 180, 90],
						replication_timestamp: 1_793_000_000,
						snapshot_date: "2026-10-26T00:00:00Z",
						replication_sequence_number: 1,
						replication_base_url: "https://planet.openstreetmap.org/replication/minute/",
						writing_program: "osmium",
						source: null,
					},
				},
				borders: null,
				totals: { rows: 2, files: 1, bytes: 100 },
				by_kind: { address: { rows: 2, files: 1, bytes: 100 } },
				by_country: {},
				transforms: ["extract kind=address from planet PBF"],
			},
			stagingDir("staging-manifest.json")
		)

		const parquetPath = deDir("part-00000.parquet").toString()

		{
			using db = await openDuckDB()

			await db.run(
				`COPY (
					SELECT * FROM (VALUES
						('way', 1001::BIGINT, 'building', 'de', 52.5208::DOUBLE, 13.3883::DOUBLE,
						 '100', NULL::VARCHAR, 'Friedrichstraße', NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR,
						 '10117', 'Berlin', 'Mitte', NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, 'Berlin', 'DE',
						 NULL::VARCHAR, NULL::VARCHAR, true, '{}', [85867277::BIGINT, 101748779::BIGINT], 'boundary',
						 NULL::BIGINT, NULL::VARCHAR),
						('node', 1002::BIGINT, 'node', 'de', 52.5163::DOUBLE, 13.3777::DOUBLE,
						 '1', NULL::VARCHAR, 'Pariser Platz', NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR,
						 NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, 'DE',
						 NULL::VARCHAR, NULL::VARCHAR, false, '{}', [101748779::BIGINT], 'boundary',
						 NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, geometry_kind, country, lat, lon,
						housenumber, housename, street, place, unit, flats,
						postcode, city, suburb, subdistrict, district, province, state, country_tag,
						interpolation, name, is_building, tags_json, wof_ids, wof_basis,
						concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(parquetPath)}' (FORMAT PARQUET)`
			)
		}

		const result = await buildKeyedOSMAddressLayersFromStaging({
			stagingDir,
			outDir,
			countries: ["de"],
			createdAt: "2026-12-05T15:00:00Z",
			buildSHA: "0000000",
			buildCmd: "vitest",
			sortThreads: 2,
		})

		expect(result.release).toBe("2026-10-26")
		expect(result.countries).toHaveLength(1)
		expect(result.totalRecords).toBe(2)
		expect(result.countries[0]?.summary.keys.key_place).toBe(3)

		const manifest = parseAddressLayerManifest(await readLocalJSONFile(outDir("de", "manifest.json")))

		expect(manifest).toMatchObject({
			country: "DE",
			version: "2026-10-26",
			regions: [
				{
					region: "de",
					subdivision: null,
					records: 2,
					lookup: { path: "de/lookup.db" },
					detail: { path: "de/detail.db" },
				},
			],
		})

		using lookupDB = new DatabaseClient<unknown>(outDir("de", "lookup.db"), { readOnly: true })
		using detailDB = new DatabaseClient<unknown>(outDir("de", "detail.db"), { readOnly: true })

		const lookup = new AddressKeyPointLookup(localAddressStatementRunner(lookupDB), {
			country: "DE",
			detail: localAddressStatementRunner(detailDB),
		})

		const byPostcode = await lookup.find({
			street: "Friedrichstraße",
			number: "100",
			postcode: "10117",
			locality: "Berlin",
			bbox: null,
		})

		expect(byPostcode).toMatchObject({
			lat: 52.5208,
			lon: 13.3883,
			source: "openstreetmap:de",
			release: "2026-10-26",
		})

		// A point without addr:postcode or addr:city answers through key_place via wof_ids.
		const byPlaceID = await lookup.find({
			street: "Pariser Platz",
			number: "1",
			placeIDs: [101_748_779],
			bbox: null,
		})

		expect(byPlaceID).toMatchObject({
			lat: 52.5163,
			lon: 13.3777,
			source: "openstreetmap:de",
			release: "2026-10-26",
		})
	})
})
