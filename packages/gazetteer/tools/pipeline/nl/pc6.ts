// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build `postalcode-nl-pc6.db`, the NL full-postcode (PC6) database.
 *
 *   WOF NL has no `postalcode` tier at all, so `1012 LG` could only resolve
 *   to the Amsterdam locality centroid.
 *   Source: the CBS "Postcode6 statistieken" GeoPackage via pdok (CC-BY 4.0, provenance in `meta`),
 *   pre-extracted to a centroid CSV with ogr2ogr:
 *
 *     ogr2ogr -f CSV pc6-centroids.csv cbs_pc6_2024.gpkg -dialect sqlite \
 *       -sql "select postcode6 AS pc6, ST_X(ST_Centroid(ST_Transform(geom, 4326))) AS lon,
 *             ST_Y(ST_Centroid(ST_Transform(geom, 4326))) AS lat from postcode6"
 *
 *   One `spr` row per PC6 (placetype `postalcode`, country NL, polygon centroid, degenerate bbox),
 *   the normalized form (`1012LG`) as `name` plus the display form (`1012 LG`) as an
 *   extra `names` row, the same convention as `ingestGeonamesPostal`.
 *   The lookup's NL PC6 ladder (`lookup.ts`: full code, joined form, then 4-digit stem)
 *   was already built and is waiting on exactly this data.
 *
 *   FTS and analyze run through the canonical `buildPlaceSearchFTS`.
 *   The artifact is built to `.tmp` and swapped into place, so the previous
 *   version moves aside and is never mutated.
 *
 *   Run: node scripts/build-postalcode-nl-pc6.ts [--csv <pc6-centroids.csv>] [--out <postalcode-nl-pc6.db>]
 */

import { isNLPostcodeKey } from "@mailwoman/codex/nl"
import { allKeyed } from "@mailwoman/core/async/promises"
import { NL_PC6_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

export interface BuildNLPC6Options {
	/**
	 * CBS PC6 centroid CSV (see the ogr2ogr extraction in the module docstring).
	 *
	 * @defaultValue `<data-root>/cbs/pc6-centroids.csv`
	 */
	csvPath?: PathBuilderLike
	/**
	 * Output database.
	 *
	 * @defaultValue `<data-root>/db/wof/postalcode-nl-pc6.db`
	 */
	out?: PathBuilderLike
}

/**
 * Build the sealed NL PC6 database.
 *
 * Not re-exported from the postcode barrel, since the command lazy-imports it
 * under the optional-peer discipline.
 */
export async function buildNLPC6Database(
	opts: BuildNLPC6Options = {}
): Promise<{ out: string; inserted: number; skipped: number }> {
	// Imported here so loading this module doesn't evaluate resolver-wof-sqlite (the gazetteer-pipeline convention).
	const {
		resolverWofSqlite: { buildPlaceSearchFTS },
		geonames: { normalizePostcodeName },
		unifiedSchema: { createUnifiedIndexes, createUnifiedSchema },
	} = await allKeyed({
		resolverWofSqlite: import("@mailwoman/resolver-wof-sqlite"),
		geonames: import("@mailwoman/resolver-wof-sqlite/geonames"),
		unifiedSchema: import("@mailwoman/resolver-wof-sqlite/schema/unified"),
	})

	const csvPath = PathBuilder.from(opts.csvPath ?? dataRootPath("cbs", "pc6-centroids.csv"))
	const outPath = (opts.out ?? wofDatabasePath("postalcode-nl-pc6.db")).toString()
	const tmpPath = `${outPath}.tmp`

	await removePathIfPresent(tmpPath)

	let inserted = 0
	let skipped = 0

	{
		using db = new DatabaseClient<WOFDatabase>(tmpPath)
		applyBulkWritePragmas(db)
		await createUnifiedSchema(db)

		const sprInsert = db.prepare(
			`INSERT OR REPLACE INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified) VALUES (?, -1, ?, 'postalcode', 'NL', ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
		)

		const namesInsert = db.prepare(
			`INSERT INTO names (id, name, placetype, country, language, lastmodified) VALUES (?, ?, 'postalcode', 'NL', '', 0)`
		)

		db.exec("BEGIN")

		// `header: false` so the header row arrives as data and can be checked.
		// A silent lon/lat swap would put every Dutch postcode in Somalia.
		let headerSeen = false

		for await (const [pc6Raw, lonS, latS] of CSVSpliterator.fromAsync(csvPath, { header: false })) {
			if (!headerSeen) {
				headerSeen = true
				const header = [pc6Raw, lonS, latS].join(",")

				if (header !== "pc6,lon,lat") throw new Error(`unexpected CSV header: ${header}`)

				continue
			}

			const pc6 = (pc6Raw ?? "").toUpperCase()
			const lon = Number(lonS)
			const lat = Number(latS)

			// The CBS file writes the key form already, without the space.
			if (!isNLPostcodeKey(pc6) || !Number.isFinite(lat) || !Number.isFinite(lon)) {
				skipped++

				continue
			}

			const name = normalizePostcodeName(pc6) // Identity for the CBS form, kept so the convention stays explicit.
			const display = `${pc6.slice(0, 4)} ${pc6.slice(4)}`
			const id = NL_PC6_ID_BASE + inserted

			sprInsert.run(id, name, lat, lon, lat, lon, lat, lon)
			namesInsert.run(id, name)

			if (display !== name) {
				namesInsert.run(id, display)
			}

			inserted++
		}

		db.exec("COMMIT")
		await createUnifiedIndexes(db)

		process.stderr.write(`spr rows: ${inserted} (skipped ${skipped}) — building place_search + place_bbox…\n`)
		buildPlaceSearchFTS(db, { drop: true })
		db.exec("ANALYZE")
	}

	// Build-on-copy: the previous version moves aside and the new artifact swaps in atomically.
	await swapDatabaseIntoPlace(tmpPath, outPath)
	// The sealed-artifact invariant: a built DB is a read-only asset from the moment it exists.
	await sealDatabase(outPath)

	return { out: outPath, inserted, skipped }
}
