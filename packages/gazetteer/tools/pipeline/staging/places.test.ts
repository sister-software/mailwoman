// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode } from "@mailwoman/core/decoder"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { readLayerCoverage, readLayerManifest } from "@mailwoman/core/layers"
import { escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { LandmarkSqliteLookup } from "@mailwoman/resolver-wof-sqlite/landmark"
import { applyLandmark } from "@mailwoman/resolver/resolve/landmark"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import { buildOSMPlacesFromStaging, type StagingOSMPlacesDatabase } from "#tools/pipeline/staging/places"

describe("buildOSMPlacesFromStaging", () => {
	it("builds LandmarkSqliteLookup-readable places-osm.db with concorded_wof_id, wikidata, manifest, and coverage", async () => {
		await using dir = await temporaryDirectory("staging-places-")
		const stagingDir = dir.path("staging")
		const poiDir = stagingDir("kind=poi", "country=lu")
		const placeDir = stagingDir("kind=place", "country=lu")

		await makeDirectories(poiDir)
		await makeDirectories(placeDir)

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
					sha256: "f".repeat(64),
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
				totals: { rows: 3, files: 2, bytes: 300 },
				by_kind: { place: { rows: 2, files: 1, bytes: 150 }, poi: { rows: 1, files: 1, bytes: 150 } },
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
						('way', 9382820::BIGINT, 'LU', 'Stade Josy Barthel', 'leisure:stadium', 'leisure=stadium', 'Q726761', NULL::VARCHAR,
							49.6155, 6.1097, 0::UBIGINT, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR,
							'{"name":"Stade Josy Barthel","name:de":"Josy-Barthel-Stadion","wikidata":"Q726761"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, name, category, primary_tag, wikidata, brand_wikidata,
						lat, lon, h3_res9, addr_housenumber, addr_street, addr_postcode, addr_city, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(poiDir("part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)

			await duckdb.run(`
				COPY (
					SELECT * FROM (VALUES
						('node', 313117723::BIGINT, 'LU', 'village', NULL::VARCHAR, NULL::VARCHAR, 'Oberwampach', 'Q2691679', 245::BIGINT,
							50.0147, 5.8600, 5.8600, 50.0147, 5.8600, 50.0147, 0::UBIGINT,
							'{"name":"Oberwampach","place":"village","wikidata":"Q2691679"}',
							[101811727::BIGINT], 'boundary', 1745986855::BIGINT, 'wikidata'),
						('way', 555::BIGINT, 'LU', 'islet', NULL::VARCHAR, NULL::VARCHAR, 'Insel am Sauer', NULL::VARCHAR, NULL::BIGINT,
							49.8100, 6.4200, 6.4200, 49.8100, 6.4200, 49.8100, 0::UBIGINT,
							'{"name":"Insel am Sauer","place":"islet"}',
							[101811727::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR)
					) AS t(
						element_type, element_id, country, place, admin_level, boundary, name, wikidata, population,
						lat, lon, bbox_w, bbox_s, bbox_e, bbox_n, h3_res9, tags_json,
						wof_ids, wof_basis, concorded_wof_id, concordance_basis
					)
				) TO '${escapeSQLString(placeDir("part-00000.parquet").toString())}' (FORMAT PARQUET)
			`)
		}

		const out = dir.path("places-osm.db")

		const result = await buildOSMPlacesFromStaging({
			stagingDir,
			out,
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			duckdb: { threads: 1 },
			outcomes: null,
		})

		expect(result).toMatchObject({
			landmarkEntities: 3,
			landmarkNameRows: 4,
			concordanceRows: 3,
			concordedWOFCount: 1,
			countries: { LU: 3 },
		})

		using lookup = new LandmarkSqliteLookup(out, "openstreetmap")

		expect(lookup.release).toBe("2026-12-03")

		const stadiumHits = lookup.find("Josy-Barthel-Stadion")

		expect(stadiumHits).toHaveLength(1)

		expect(stadiumHits[0]).toMatchObject({
			qid: "osm:W9382820",
			name: "Stade Josy Barthel",
			kind: "venue",
			country: "LU",
			release: "2026-12-03",
		})

		// Settlement rows index with kind="settlement" and join concorded_wof_id from osm_place_concordance.
		const villageHits = lookup.find("Oberwampach")

		expect(villageHits).toHaveLength(1)

		expect(villageHits[0]).toMatchObject({
			qid: "osm:N313117723",
			name: "Oberwampach",
			kind: "settlement",
			country: "LU",
			concordedWOFID: 1_745_986_855,
			release: "2026-12-03",
		})

		// Default registers-first applyLandmark ignores settlement rows so WOF keeps ownership.
		const defaultRoots: AddressNode[] = [
			{ tag: "locality", value: "Oberwampach", start: 0, end: 11, confidence: 1, children: [] },
		]

		await applyLandmark(defaultRoots, "Oberwampach", lookup)
		expect(defaultRoots[0]!.placeID).toBeUndefined()

		// Under osm-first, applyLandmark resolves the concorded WOF ID, attaches WOF ancestors, and stamps release.
		const wofOberwampach = {
			id: 1_745_986_855,
			name: "Oberwampach",
			placetype: "locality",
			country: "LU",
			lat: 50.0146,
			lon: 5.8601,
			parent_id: 85_633_275,
			score: 3.1,
			prominence: 3.1,
			population: 245,
			referential: 3.1,
			encyclopedic: 0.2,
			importance: 0.2,
			exactMatch: true,
		}

		const osmFirstRoots: AddressNode[] = [
			{ tag: "locality", value: "Oberwampach", start: 0, end: 11, confidence: 1, children: [] },
		]

		await applyLandmark(osmFirstRoots, "Oberwampach", lookup, null, {
			backend: {
				findPlace: async () => [],
				place: (id: number) => (id === wofOberwampach.id ? wofOberwampach : null),
				ancestors: (id: number | string) =>
					Number(id) === wofOberwampach.id ? [{ id: 85_633_275, placetype: "country", name: "Luxembourg" }] : [],
			},
			order: "osm-first",
			includeAncestors: true,
		})

		expect(osmFirstRoots[0]!.placeID).toBe("wof:1745986855")
		expect(osmFirstRoots[0]!.lat).toBe(wofOberwampach.lat)

		expect(osmFirstRoots[0]!.metadata?.["place_corroboration"]).toMatchObject({
			status: "corroborated",
			primary: { source: { source: "gazetteer:wof", release: null } },
			secondary: { source: { source: "openstreetmap:lu", release: "2026-12-03" } },
		})

		expect(lookup.find("Insel am Sauer")).toHaveLength(1)

		using db = new DatabaseClient<StagingOSMPlacesDatabase>(out, { readOnly: true })

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-places",
			tier: "build-local",
			license: "ODbL-1.0",
			source: "openstreetmap:lu",
			sourceFilename: "luxembourg-latest.osm.pbf",
			sourceSHA256: "f".repeat(64),
		})

		const concorded = db
			.prepare(
				"SELECT qid, concorded_wof_id, concordance_basis, wikidata, wof_ids_json FROM osm_place_concordance WHERE concorded_wof_id IS NOT NULL"
			)
			.all()

		expect(concorded).toEqual([
			{
				qid: "osm:N313117723",
				concorded_wof_id: 1_745_986_855,
				concordance_basis: "wikidata",
				wikidata: "Q2691679",
				wof_ids_json: "[101811727]",
			},
		])

		const cell = shortCellToInt(cellToParent(latLngToCell(49.6155, 6.1097, 9), 6))
		const coverage = await readLayerCoverage(db, cell)

		expect(coverage).toMatchObject({ h3Cell: cell, basis: "source_present" })
	})
})
