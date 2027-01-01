// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import type { StagingAddressRow } from "@mailwoman/osm/tools/staging/types"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { localAddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/local-runner"
import { AddressKeyPointLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import { parseAddressLayerManifest } from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import {
	buildKeyedOSMAddressLayersFromStaging,
	type StagingAddressRecordAdapterCounts,
	stagingAddressesToRecords,
} from "#tools/pipeline/staging/keyed-address"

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

		const logs: string[] = []

		const result = await buildKeyedOSMAddressLayersFromStaging({
			stagingDir,
			outDir,
			countries: ["de"],
			createdAt: "2026-12-05T15:00:00Z",
			buildSHA: "0000000",
			buildCmd: "vitest",
			sortThreads: 2,
			log: (line) => logs.push(line),
		})

		expect(result.release).toBe("2026-10-26")
		expect(result.countries).toHaveLength(1)
		expect(result.totalRecords).toBe(2)
		expect(result.countries[0]?.summary.keys.key_place).toBe(3)
		expect(logs.some((line) => line.includes("forms/addr="))).toBe(true)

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

		// Street-only lookup resolves via street_place using pre-assigned WOF place IDs.
		const streetByPlace = await lookup.findStreetCentroid({
			street: "Pariser Platz",
			placeIDs: [101_748_779],
		})

		expect(streetByPlace).toMatchObject({
			lat: 52.5163,
			lon: 13.3777,
			source: "openstreetmap:de",
			release: "2026-10-26",
		})
	})

	it("adapts a ten-row OSM staging fixture with addr:city, addr:suburb, and addr:place as street stand-in", async () => {
		const row = (overrides: Partial<StagingAddressRow> & Pick<StagingAddressRow, "elementID">): StagingAddressRow => ({
			elementType: "node",
			geometryKind: "node",
			country: "de",
			lat: 52.52,
			lon: 13.38,
			housenumber: "10",
			housename: null,
			street: "Friedrichstraße",
			place: null,
			unit: null,
			flats: null,
			postcode: "10117",
			city: "Berlin",
			suburb: "Mitte",
			subdistrict: null,
			district: null,
			province: null,
			state: "Berlin",
			countryTag: "DE",
			interpolation: null,
			name: null,
			isBuilding: true,
			tagsJSON: "{}",
			wofIDs: [101_748_779],
			wofBasis: "boundary",
			concordedWOFID: null,
			concordanceBasis: null,
			...overrides,
		})

		const fixture: StagingAddressRow[] = [
			row({ elementID: 1 }),
			// addr:place acts as the street stand-in when addr:street is absent.
			row({ elementID: 2, street: null, place: "Dorfplatz", city: "Walddorf", suburb: null }),
			// Both addr:street and addr:place present keeps addr:place as a locality name.
			row({ elementID: 3, street: "Hauptstraße", place: "Altstadt", city: "Walddorf", suburb: null }),
			row({ elementID: 4, housenumber: "4a", street: "Unter den Linden", suburb: "Mitte" }),
			row({ elementID: 5, street: "Kurfürstendamm", suburb: "Charlottenburg", district: "Charlottenburg-Wilmersdorf" }),
			row({ elementID: 6, street: "Torstraße", unit: "2", isBuilding: false }),
			row({ elementID: 7, street: "Karl-Marx-Allee", postcode: null, wofIDs: [85_867_277] }),
			// Three refused rows: missing housenumber, missing both street and place, non-finite coordinate.
			row({ elementID: 8, housenumber: null }),
			row({ elementID: 9, street: null, place: null }),
			row({ elementID: 10, lat: Number.NaN }),
		]

		const counts: StagingAddressRecordAdapterCounts = {
			total: 0,
			emitted: 0,
			recovered: 0,
			bilingual: 0,
			noNumber: 0,
			noStreet: 0,
			badCoord: 0,
		}

		async function* stream() {
			yield* fixture
		}

		const records = await Array.fromAsync(stagingAddressesToRecords({ country: "de", addresses: stream(), counts }))

		expect(fixture).toHaveLength(10)
		expect(counts).toMatchObject({ total: 10, emitted: 7, noNumber: 1, noStreet: 1, badCoord: 1 })
		expect(records).toHaveLength(7)

		const placeStandIn = records.find((r) => r.sourceRecordID === "node/2")

		expect(placeStandIn?.streetRaw).toBe("Dorfplatz")

		expect(placeStandIn?.names.map(({ level, value }) => `${level}:${value}`)).toEqual([
			"locality:Walddorf",
			"region:Berlin",
		])

		const streetAndPlace = records.find((r) => r.sourceRecordID === "node/3")

		expect(streetAndPlace?.streetRaw).toBe("Hauptstraße")

		expect(streetAndPlace?.names.map(({ level, value }) => `${level}:${value}`)).toEqual([
			"locality:Walddorf",
			"locality:Altstadt",
			"region:Berlin",
		])

		const berlin = records.find((r) => r.sourceRecordID === "node/1")

		expect(berlin?.names.map(({ level, value }) => `${level}:${value}`)).toEqual([
			"dependent_locality:Mitte",
			"locality:Berlin",
			"region:Berlin",
		])
	})
})
