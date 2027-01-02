// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared synthetic CC0-1.0 candidate and admin SQLite fixture builder
 * for OGC conformance runs and container smoke checks.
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
 * One synthetic place row seeded into both `candidate.db` and `admin-global-priority.db`.
 */
interface SyntheticGazetteerPlace {
	readonly id: number
	readonly name: string
	readonly country: string
	readonly postcode: string
	readonly lat: number
	readonly lon: number
}

/**
 * Options for {@link seedSyntheticGazetteerFixture}.
 */
export interface SyntheticGazetteerFixtureOptions {
	/**
	 * Subdirectory segments under `dataRoot` where the databases are created.
	 */
	readonly subdir: readonly string[]
	readonly places: readonly SyntheticGazetteerPlace[]
	readonly candidateLayerName: string
	readonly adminLayerName: string
	readonly source: string
	readonly buildCmd: string
	readonly buildSHA: string
	readonly version?: string
	readonly sourceVintage?: string
}

/**
 * Seeds synthetic `candidate.db` and `admin-global-priority.db` files under `dataRoot`.
 */
export async function seedSyntheticGazetteerFixture(
	dataRoot: PathBuilder,
	options: SyntheticGazetteerFixtureOptions
): Promise<{ candidateDB: string; adminDB: string }> {
	const wofDir = dataRoot(...options.subdir)
	await makeDirectories(wofDir)

	const candidateDB = wofDir("candidate.db").toString()
	const adminDB = wofDir("admin-global-priority.db").toString()
	const createdAt = isoSeconds()
	const version = options.version ?? "2026-12-18"
	const sourceVintage = options.sourceVintage ?? "2026-12"

	{
		using db = new DatabaseClient<CandidateDatabase & layerschemadatabase>(candidateDB, { readOnly: false })

		await createCandidateStagingTables(db)
		await createCandidateTable(db)
		await createLayerManifestTable(db)

		const countryValues = options.places.map((place, index) => `(${index}, '${place.country}')`).join(", ")

		db.exec(
			`INSERT INTO country_codes VALUES ${countryValues};
			INSERT INTO placetype_codes VALUES (1, 'locality'), (3, 'postalcode');`
		)

		const insert = db.prepare(
			"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, is_primary) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1)"
		)

		for (const [index, place] of options.places.entries()) {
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
			name: options.candidateLayerName,
			version,
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: options.source,
			sourceVintage,
			buildCmd: options.buildCmd,
			buildSHA: options.buildSHA,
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

		for (const place of options.places) {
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
			name: options.adminLayerName,
			version,
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CC0-1.0",
			attribution: null,
			source: options.source,
			sourceVintage,
			buildCmd: options.buildCmd,
			buildSHA: options.buildSHA,
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "id" },
			createdAt,
			sourceRecords: null,
		})
	}

	return { candidateDB, adminDB }
}
