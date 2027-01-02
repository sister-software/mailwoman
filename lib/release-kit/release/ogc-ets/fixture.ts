// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Seeds a temporary Mailwoman data root with synthetic CC0-1.0 candidate and admin SQLite layers.
 *
 * Used by CI OGC TEAM Engine conformance runs and container smoke checks when no full data root is mounted.
 */

import {
	createLayerManifestTable,
	LayerFreshnessPolicy,
	type layerschemadatabase,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import {
	type CandidateDatabase,
	createCandidatePostcodePlaceIndex,
	createCandidateStagingTables,
	createCandidateTable,
} from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder } from "path-ts"

/**
 * Writes synthetic candidate and admin SQLite databases under `dataRoot/db/wof`.
 */
export async function seedOGCETSFixture(dataRoot: PathBuilder): Promise<{ candidateDB: string; adminDB: string }> {
	const wofDir = dataRoot("db", "wof")
	await makeDirectories(wofDir)

	const candidateDB = wofDir("candidate.db").toString()
	const adminDB = wofDir("admin-global-priority.db").toString()
	const createdAt = isoSeconds()

	const fixturePlaces = [
		{ id: 101_748_355, name: "New York", country: "US", postcode: "10118", lat: 40.7484, lon: -73.9857 },
		{ id: 101_751_119, name: "Paris", country: "FR", postcode: "75008", lat: 48.8719, lon: 2.3168 },
		{ id: 101_748_799, name: "Berlin", country: "DE", postcode: "10117", lat: 52.52, lon: 13.405 },
		{ id: 101_748_417, name: "London", country: "GB", postcode: "SW1A 2AA", lat: 51.5034, lon: -0.1276 },
		{ id: 102_030_523, name: "Tokyo", country: "JP", postcode: "100-0005", lat: 35.6812, lon: 139.7671 },
		{ id: 101_931_627, name: "Sydney", country: "AU", postcode: "2000", lat: -33.8688, lon: 151.2093 },
	] as const

	{
		using db = new DatabaseClient<CandidateDatabase & layerschemadatabase>(candidateDB, { readOnly: false })

		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createLayerManifestTable(db)

		db.exec(
			`INSERT INTO country_codes VALUES (0, 'US'), (1, 'FR'), (2, 'DE'), (3, 'GB'), (4, 'JP'), (5, 'AU');
			INSERT INTO placetype_codes VALUES (1, 'locality'), (3, 'postalcode');`
		)

		const insert = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, is_primary) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1)"
		)

		for (const [index, place] of fixturePlaces.entries()) {
			insert.run(place.name.toLowerCase(), index, 1, -1000 + index, place.id, place.name, place.lat, place.lon)

			insert.run(
				place.postcode.toLowerCase(),
				index,
				3,
				-500 + index,
				420_000_000 + index,
				place.postcode,
				place.lat,
				place.lon
			)
		}

		await createCandidatePostcodePlaceIndex(db, 3)

		await writeLayerManifest(db, {
			name: "candidate-fixture",
			version: "2026-12-18",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "synthetic-ogc-ets-fixture",
			sourceVintage: "2026-12",
			buildCmd: "mwops release ogc-ets --fixture",
			buildSHA: "fixture",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "spr_id" },
			createdAt,
			sourceRecords: null,
		})
	}

	{
		using db = new DatabaseClient<layerschemadatabase>(adminDB, { readOnly: false })

		db.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
				latitude REAL, longitude REAL,
				min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
				is_current INTEGER, is_deprecated INTEGER
			);
			CREATE VIRTUAL TABLE place_bbox USING rtree(id, min_lat, max_lat, min_lon, max_lon);
		`)

		await createLayerManifestTable(db)

		const insertPlace = db.prepare("INSERT INTO spr VALUES (?, ?, 'locality', ?, ?, ?, ?, ?, ?, ?, 1, 0)")
		const insertExtent = db.prepare("INSERT INTO place_bbox VALUES (?, ?, ?, ?, ?)")

		for (const place of fixturePlaces) {
			insertPlace.run(
				place.id,
				place.name,
				place.country,
				place.lat,
				place.lon,
				place.lat - 0.1,
				place.lat + 0.1,
				place.lon - 0.1,
				place.lon + 0.1
			)

			insertExtent.run(place.id, place.lat - 0.1, place.lat + 0.1, place.lon - 0.1, place.lon + 0.1)
		}

		await writeLayerManifest(db, {
			name: "admin-fixture",
			version: "2026-12-18",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: "synthetic-ogc-ets-fixture",
			sourceVintage: "2026-12",
			buildCmd: "mwops release ogc-ets --fixture",
			buildSHA: "fixture",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "id" },
			createdAt,
			sourceRecords: null,
		})
	}

	return { candidateDB, adminDB }
}
