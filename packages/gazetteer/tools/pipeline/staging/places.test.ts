// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerCoverage, readLayerManifest } from "@mailwoman/core/layers"
import {
	admittedOutcomeIDs,
	OutcomeRequestError,
	type OutcomeMembership,
	type OutcomeVocabularyLike,
	type ResolveOutcome,
} from "@mailwoman/core/resolver/outcome"
import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { STAGING_MANIFEST_FILE } from "@mailwoman/osm/tools/staging/manifest"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { createWOFResolver } from "@mailwoman/resolver"
import {
	createLandmarkTables,
	LandmarkSqliteLookup,
	type LandmarkDatabase,
} from "@mailwoman/resolver-wof-sqlite/landmark"
import { landmarkNameKey } from "@mailwoman/resolver-wof-sqlite/landmark/rows"
import { readOutcomeManifest, writeOutcomeDefaults } from "@mailwoman/resolver-wof-sqlite/outcome/schema"
import { applyLandmark } from "@mailwoman/resolver/resolve/landmark"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import {
	assertionsForOSMPlace,
	buildOSMPlacesFromStaging,
	type StagingOSMPlacesDatabase,
} from "#tools/pipeline/staging/places"
import { createOutcomeEvidenceTable } from "#whosonfirst/outcomes/evidence"
import type { CompiledOutcomeSpec, OutcomeDefinition, OutcomeSpecPin } from "#whosonfirst/outcomes/spec"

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

		// Without outcome tables, an outcome query on LandmarkSqliteLookup is refused with missing table names.
		expect(lookup.missingOutcomeTables()).toEqual(["outcome_default", "record_outcome"])

		expect(() => lookup.find("Stade Josy Barthel", { vocabulary: SYNTHETIC_VOCABULARY, admit: null })).toThrow(
			OutcomeRequestError
		)
	})

	it("writes outcome_default, outcome_manifest, and record_outcome tables readable by LandmarkSqliteLookup and the resolver", async () => {
		await using dir = await temporaryDirectory("staging-places-outcomes-")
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
				totals: { rows: 6, files: 2, bytes: 600 },
				by_kind: { place: { rows: 3, files: 1, bytes: 300 }, poi: { rows: 3, files: 1, bytes: 300 } },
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
							'{"name":"Stade Josy Barthel","leisure":"stadium","wikidata":"Q726761"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 2001::BIGINT, 'LU', 'Parc Central', 'leisure:park', 'leisure=park', NULL::VARCHAR, NULL::VARCHAR,
							49.6120, 6.1280, 0::UBIGINT, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR,
							'{"name":"Parc Central","leisure":"park","tourism":"attraction","addr:housenumber":"12"}',
							[101751765::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('node', 2002::BIGINT, 'LU', 'Phare du Nord', 'man_made:lighthouse', 'man_made=lighthouse', NULL::VARCHAR, NULL::VARCHAR,
							49.6200, 6.1400, 0::UBIGINT, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR, NULL::VARCHAR,
							'{"name":"Phare du Nord","man_made":"lighthouse"}',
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
						('node', 313117724::BIGINT, 'LU', 'municipality', NULL::VARCHAR, NULL::VARCHAR, 'Wincrange', NULL::VARCHAR, 4800::BIGINT,
							50.0500, 5.9100, 5.9100, 50.0500, 5.9100, 50.0500, 0::UBIGINT,
							'{"name":"Wincrange","place":"municipality"}',
							[101811727::BIGINT], 'boundary', NULL::BIGINT, NULL::VARCHAR),
						('way', 555::BIGINT, 'LU', 'islet', NULL::VARCHAR, NULL::VARCHAR, 'Sauer Island', NULL::VARCHAR, NULL::BIGINT,
							49.8100, 6.4200, 6.4200, 49.8100, 6.4200, 49.8100, 0::UBIGINT,
							'{"name":"Sauer Island","place":"islet"}',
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
			outcomes: { spec: SYNTHETIC_OUTCOME_SPEC, pin: SYNTHETIC_OUTCOME_PIN },
		})

		expect(result).toMatchObject({
			landmarkEntities: 6,
			outcomeDefaultRows: 2,
			outcomeRows: 7,
			outcomeRevision: SYNTHETIC_OUTCOME_PIN.revision,
		})

		using db = new DatabaseClient<StagingOSMPlacesDatabase>(out, { readOnly: true })

		expect(readOutcomeManifest(db)).toEqual(SYNTHETIC_OUTCOME_PIN)

		using osmLookup = new LandmarkSqliteLookup(out, "openstreetmap")

		expect(osmLookup.missingOutcomeTables()).toEqual([])

		// Stadium reads venue.stadium + venue default and exposes osm_place_concordance.wikidata.
		const stadiumHits = osmLookup.find("Stade Josy Barthel", {
			vocabulary: SYNTHETIC_VOCABULARY,
			admit: admittedOutcomeIDs(["venue.stadium"], SYNTHETIC_VOCABULARY),
		})

		expect(stadiumHits).toHaveLength(1)
		expect(stadiumHits[0]!.wikidata).toBe("Q726761")
		expect(stadiumHits[0]!.outcomes?.map((m) => m.outcome)).toEqual(["venue", "venue.stadium"])

		// Park with secondary tourism=attraction asserts landmark alongside venue.park, never address.
		const parkHits = osmLookup.find("Parc Central", {
			vocabulary: SYNTHETIC_VOCABULARY,
			admit: admittedOutcomeIDs(["landmark"], SYNTHETIC_VOCABULARY),
		})

		expect(parkHits).toHaveLength(1)
		expect(parkHits[0]!.outcomes?.map((m) => m.outcome)).toEqual(["landmark", "venue", "venue.park"])

		// Unmapped venue class falls back to venue.
		const lighthouseHits = osmLookup.find("Phare du Nord", {
			vocabulary: SYNTHETIC_VOCABULARY,
			admit: admittedOutcomeIDs(["venue"], SYNTHETIC_VOCABULARY),
		})

		expect(lighthouseHits).toHaveLength(1)
		expect(lighthouseHits[0]!.outcomes?.map((m) => m.outcome)).toEqual(["venue"])

		// place=islet satisfies natural and natural.island filter in SQL.
		const isletHits = osmLookup.find("Sauer Island", {
			vocabulary: SYNTHETIC_VOCABULARY,
			admit: admittedOutcomeIDs(["natural"], SYNTHETIC_VOCABULARY),
		})

		expect(isletHits).toHaveLength(1)
		expect(isletHits[0]!.outcomes?.map((m) => m.outcome)).toEqual(["natural.island", "venue"])

		// Non-matching filter excludes rows inside SQL.
		expect(
			osmLookup.find("Sauer Island", {
				vocabulary: SYNTHETIC_VOCABULARY,
				admit: admittedOutcomeIDs(["transit"], SYNTHETIC_VOCABULARY),
			})
		).toEqual([])

		// Settlement rows hold place.locality (mapped) or place (unmapped fallback), never empty sets.
		const villageHits = osmLookup.find("Oberwampach", {
			vocabulary: SYNTHETIC_VOCABULARY,
			admit: admittedOutcomeIDs(["place.locality"], SYNTHETIC_VOCABULARY),
		})

		expect(villageHits).toHaveLength(1)
		expect(villageHits[0]!.wikidata).toBe("Q2691679")

		expect(villageHits[0]!.outcomes).toEqual([
			{ outcome: "place.locality", contested: false, sources: ["openstreetmap:asserted"] },
		])

		const municipalityHits = osmLookup.find("Wincrange", {
			vocabulary: SYNTHETIC_VOCABULARY,
			admit: admittedOutcomeIDs(["place"], SYNTHETIC_VOCABULARY),
		})

		expect(municipalityHits).toHaveLength(1)

		expect(municipalityHits[0]!.outcomes).toEqual([
			{ outcome: "place", contested: false, sources: ["openstreetmap:asserted"] },
		])

		// End-to-end resolver integration: cross-layer Wikidata deduplication and outcomeHint promotion.
		const landmarksDBPath = dir.path("landmarks.db")

		{
			using ldb = new DatabaseClient<LandmarkDatabase>(landmarksDBPath)

			await createLandmarkTables(ldb)
			await writeOutcomeDefaults(ldb, SYNTHETIC_OUTCOME_SPEC, SYNTHETIC_OUTCOME_PIN, "qid")

			await ldb
				.insertInto("landmark_name")
				.values({
					name_key: landmarkNameKey("Stade Josy Barthel"),
					qid: "Q726761",
					name: "Stade Josy Barthel",
					kind: "venue",
					country: "LU",
					latitude: 49.6155,
					longitude: 6.1097,
					sitelinks: 25,
					code: null,
					is_primary: 1,
					importance: null,
					h3_cell: null,
				})
				.execute()

			ldb
				.prepare("INSERT INTO record_outcome (qid, outcome_id, contested) VALUES (?, ?, ?)")
				.run("Q726761", outcomeID("landmark"), 0)
		}

		using landmarksLookup = new LandmarkSqliteLookup(landmarksDBPath, "landmarks")

		const stubBackend = {
			missingOutcomeTables: () => [],
			findPlace: async ({ text }: { text: string }) =>
				text === "Sauer Island"
					? [
							{
								id: 900_001,
								name: "Sauer Island",
								placetype: "locality",
								country: "LU",
								lat: 49.81,
								lon: 6.42,
								parent_id: null,
								score: 4,
								prominence: 4,
								population: 5000,
								referential: 4,
								encyclopedic: 0.4,
								importance: 0.4,
								exactMatch: true,
								outcomes: [{ outcome: "place.locality", contested: false, sources: ["candidate:default"] }],
							},
						]
					: [],
		}

		const resolver = createWOFResolver(stubBackend)

		const hintOutcome: ResolveOutcome = {
			vocabulary: SYNTHETIC_VOCABULARY,
			hint: "natural.island",
			filter: null,
			headOrder: null,
		}

		const isletTree: AddressTree = {
			raw: "Sauer Island",
			roots: [{ tag: "locality", value: "Sauer Island", start: 0, end: 12, confidence: 0.9, children: [] }],
		}

		const resolvedIslet = await resolver.resolveTree(isletTree, {
			landmarks: landmarksLookup,
			osmPlaces: osmLookup,
			writtenInput: "Sauer Island",
			outcome: hintOutcome,
		})

		expect(resolvedIslet.roots[0]!.placeID).toBe("openstreetmap:W555")

		expect(
			((resolvedIslet.roots[0]!.metadata?.["outcomes"] ?? []) as OutcomeMembership[]).map((m) => m.outcome)
		).toContain("natural.island")

		// Shared Wikidata item Q726761 merges landmarks.db and places-osm.db into one candidate with combined sources.
		const stadiumOutcome: ResolveOutcome = {
			vocabulary: SYNTHETIC_VOCABULARY,
			hint: null,
			filter: ["venue.stadium"],
			headOrder: null,
		}

		const stadiumTree: AddressTree = {
			raw: "Stade Josy Barthel",
			roots: [{ tag: "locality", value: "Stade Josy Barthel", start: 0, end: 18, confidence: 0.9, children: [] }],
		}

		const resolvedStadium = await resolver.resolveTree(stadiumTree, {
			landmarks: landmarksLookup,
			osmPlaces: osmLookup,
			writtenInput: "Stade Josy Barthel",
			outcome: { ...stadiumOutcome, filter: ["venue"] },
		})

		expect(resolvedStadium.roots[0]!.placeID).toBe("wikidata:Q726761")
		expect(resolvedStadium.roots[0]!.alternatives ?? []).toEqual([])

		const mergedOutcomes = (resolvedStadium.roots[0]!.metadata?.["outcomes"] ?? []) as OutcomeMembership[]

		expect(mergedOutcomes.find((m) => m.outcome === "landmark")?.sources).toEqual(["landmarks:asserted"])
		expect(mergedOutcomes.find((m) => m.outcome === "venue.stadium")?.sources).toEqual(["openstreetmap:asserted"])
	})
})

const SYNTHETIC_OUTCOME_PIN: OutcomeSpecPin = {
	revision: "43fc245418e231bd0743d7d058dbf71ef98f71c5",
	sha256: "f".repeat(64),
}

const SYNTHETIC_DEFINITIONS: OutcomeDefinition[] = [
	{ "mw:id": 1, "mw:name": "address", "mw:parent": null, "mw:facet": "identity" },
	{ "mw:id": 4, "mw:name": "place", "mw:parent": null, "mw:facet": "identity" },
	{ "mw:id": 7, "mw:name": "place.locality", "mw:parent": "place", "mw:facet": "identity" },
	{ "mw:id": 13, "mw:name": "natural", "mw:parent": null, "mw:facet": "identity" },
	{ "mw:id": 16, "mw:name": "natural.island", "mw:parent": "natural", "mw:facet": "identity" },
	{ "mw:id": 19, "mw:name": "venue", "mw:parent": null, "mw:facet": "identity" },
	{ "mw:id": 20, "mw:name": "venue.park", "mw:parent": "venue", "mw:facet": "identity" },
	{ "mw:id": 23, "mw:name": "venue.stadium", "mw:parent": "venue", "mw:facet": "identity" },
	{ "mw:id": 24, "mw:name": "transit", "mw:parent": null, "mw:facet": "identity" },
	{ "mw:id": 25, "mw:name": "transit.airport", "mw:parent": "transit", "mw:facet": "identity" },
	{ "mw:id": 28, "mw:name": "landmark", "mw:parent": null, "mw:facet": "role" },
] as OutcomeDefinition[]

const SYNTHETIC_OUTCOME_SPEC: CompiledOutcomeSpec = {
	definitions: SYNTHETIC_DEFINITIONS,
	registry: SYNTHETIC_DEFINITIONS.map((d) => ({ "mw:id": d["mw:id"], "mw:name": d["mw:name"] })),
	defaults: { locality: ["place.locality"], venue: ["venue"] },
	exemptions: {},
	evidence: {
		geonames: {},
		osm: {
			"addr:housenumber=*": ["address"],
			"aeroway=aerodrome": ["transit.airport", "venue"],
			"historic=monument": ["landmark"],
			"leisure=park": ["venue.park"],
			"leisure=stadium": ["venue.stadium"],
			"place=island": ["natural.island"],
			"place=islet": ["natural.island"],
			"place=village": ["place.locality"],
			"tourism=attraction": ["landmark"],
		},
		wikidata: {},
	},
	counter_evidence: { geonames: {}, osm: {}, wikidata: {} },
}

const SYNTHETIC_VOCABULARY: readonly OutcomeVocabularyLike[] = SYNTHETIC_DEFINITIONS.map((d) => ({
	id: d["mw:id"],
	name: d["mw:name"],
	facet: d["mw:facet"],
}))

function outcomeID(name: string): number {
	return SYNTHETIC_DEFINITIONS.find((d) => d["mw:name"] === name)!["mw:id"]
}

describe("assertionsForOSMPlace", () => {
	const table = createOutcomeEvidenceTable(SYNTHETIC_OUTCOME_SPEC)

	const identityKinds = new Set(
		SYNTHETIC_DEFINITIONS.filter((d) => d["mw:facet"] === "identity").map((d) => d["mw:name"])
	)

	const roleKinds = new Set(SYNTHETIC_DEFINITIONS.filter((d) => d["mw:facet"] === "role").map((d) => d["mw:name"]))

	it("maps primary tags, adds secondary role tags without addr:* pollution, and enforces identity fallbacks", () => {
		expect(
			assertionsForOSMPlace({ primaryTag: "aeroway=aerodrome", kind: "venue" }, table, identityKinds, roleKinds).map(
				(a) => a.outcome
			)
		).toEqual(["transit.airport", "venue"])

		expect(
			assertionsForOSMPlace({ primaryTag: "historic=monument", kind: "venue" }, table, identityKinds, roleKinds).map(
				(a) => a.outcome
			)
		).toEqual(["landmark", "venue"])

		expect(
			assertionsForOSMPlace(
				{
					primaryTag: "leisure=park",
					tagsJSON: '{"leisure":"park","tourism":"attraction","addr:housenumber":"10"}',
					kind: "venue",
				},
				table,
				identityKinds,
				roleKinds
			).map((a) => a.outcome)
		).toEqual(["venue.park", "landmark"])

		expect(
			assertionsForOSMPlace({ primaryTag: "place=locality", kind: "settlement" }, table, identityKinds, roleKinds).map(
				(a) => a.outcome
			)
		).toEqual(["place"])
	})
})
