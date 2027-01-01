// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The WOF postcode-database build (`postalcode-<cc>.db`) — ingest the country's
 *   `whosonfirst-data-postalcode-<cc>` repo and fill `(0,0)` placeholder centroids.
 *
 *   US builds use Census ZCTA and GeoNames.
 *   Other builds use GeoNames postal, admin parent-borrow, then hierarchy-ancestor fallback.
 *
 *   The build creates FTS and seals the database.
 *   Replaces the reopen-and-mutate pair (`fill-zcta-centroids.ts` / `backfill-postcode-centroids.ts`)
 *   that patched shipped databases after the fact.
 *
 *   The fills now run during the build.
 *   The artifact is read-only from the moment it exists.
 */

import { dataRootPath, wofReposPath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { removePath } from "@mailwoman/platform-node/fs/writers"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import { PathBuilder, type PathBuilderLike, resolvePathBuilder } from "path-ts"

import { ingestWOF, type IngestWOFResult } from "#tools/pipeline/admin/ingest-wof"
import { buildFTS } from "#tools/pipeline/database/fts"
import { type CentroidFillResult, fillPostcodeCentroids } from "#tools/pipeline/postcode/centroid-fills"
import {
	fillGeonamesPlaceholders,
	fillPlaceholderCentroids,
	parseGeonamesCentroids,
	parseZCTACentroids,
} from "#tools/pipeline/postcode/zcta-centroids"
import { resolveWOFRepo, wofRepoName } from "#whosonfirst"

export interface BuildPostcodeDatabaseOptions {
	/**
	 * ISO-2 country whose `whosonfirst-data-postalcode-<cc>` repo to ingest.
	 */
	country: string
	/**
	 * WOF repos root.
	 *
	 * @defaultValue `$MAILWOMAN_CACHE_ROOT/sources/wof-repos`
	 */
	reposDir?: PathBuilderLike
	/**
	 * Output artifact.
	 *
	 * @defaultValue `<data-root>/db/wof/postalcode-<cc>.rebuild.db` (staging — swap deliberately).
	 */
	out?: PathBuilderLike
	/**
	 * Census zcta Gazetteer file (US pass 1).
	 *
	 * @defaultValue `<data-root>/census/2024_Gaz_zcta_national.txt`
	 */
	zctaPath?: PathBuilderLike
	/**
	 * GeoNames postal dump dir.
	 *
	 * @defaultValue `<data-root>/geonames-postal`
	 */
	geonamesPostalDir?: PathBuilderLike
	/**
	 * Admin gazetteer for the parent/ancestor borrows.
	 *
	 * @defaultValue the live `admin-global-priority.db`.
	 */
	adminPath?: PathBuilderLike
	onPhase?: (phase: string, detail?: string) => void
}

export interface BuildPostcodeDatabaseResult {
	out: string
	postcodesIngested: number
	zctaFilled: number
	geonamesUSFilled: number
	fills: CentroidFillResult
	sealed: boolean
}

/**
 * Build one country's sealed postcode database.
 *
 * See the module docstring for the fill ladder.
 */
export async function buildPostcodeDatabase(opts: BuildPostcodeDatabaseOptions): Promise<BuildPostcodeDatabaseResult> {
	const phase = opts.onPhase ?? (() => {})
	const cc = opts.country.toLowerCase()
	const reposDir = opts.reposDir ?? wofReposPath
	const repoName = wofRepoName("postalcode", cc)
	const repoDir = await resolveWOFRepo(reposDir, repoName)
	const out = PathBuilder.from(opts.out ?? wofDatabasePath(`postalcode-${cc}.REBUILD.db`))

	if (!repoDir) {
		throw new Error(
			`buildPostcodeDatabase: no ${repoName} under ${reposDir} — ` +
				`clone it with \`mailwoman gazetteer inspect sync --countries ${cc}\``
		)
	}

	// Imported here so loading this module doesn't evaluate resolver-wof-sqlite (the gazetteer-pipeline convention).
	const { createUnifiedSchema } = await import("@mailwoman/resolver-wof-sqlite/schema/unified")

	const ingestPath = out + ".ingest"

	if (await pathExists(ingestPath)) {
		await removePath(ingestPath)
	}

	phase("staging", ingestPath)

	let geonamesUSFilled = 0
	let zctaFilled = 0

	let ingest: IngestWOFResult

	let fills: CentroidFillResult

	{
		using db = new DatabaseClient<WOFDatabase>(ingestPath)

		db.exec(`
			PRAGMA page_size = 8192;
			PRAGMA journal_mode = WAL;
			PRAGMA synchronous = NORMAL;
			PRAGMA busy_timeout = 30000;
			PRAGMA temp_store = MEMORY;
			PRAGMA cache_size = -200000;
		`)

		await createUnifiedSchema(db)

		phase("ingest", repoDir)

		ingest = await ingestWOF(db, {
			dataDir: repoDir,
			placetypes: new Set(["postalcode"]),
			onProgress: (processed, skipped, total) =>
				phase(
					"ingest",
					`${processed.toLocaleString()}/${total.toLocaleString()} (+${skipped.toLocaleString()} skipped)`
				),
		})

		phase("ingest", `${ingest.placesIngested.toLocaleString()} postcodes`)

		// US pass 1: Census zcta + GeoNames US (provenance-stamped in centroid_source. See zcta-centroids.ts).

		// country-branch: the Census ZCTA gazetteer is a US file of US ZIP codes.
		// A per-country list of centroid sources would replace the branch.
		if (cc === "us") {
			const zctaPath = opts.zctaPath ?? dataRootPath("census", "2024_Gaz_zcta_national.txt")

			if (await pathExists(zctaPath)) {
				phase("fill-zcta", `${zctaPath}`)
				zctaFilled = fillPlaceholderCentroids(db, parseZCTACentroids(await readLocalTextFile(zctaPath)))
			} else {
				phase("fill-zcta", `SKIPPED (${zctaPath} not present)`)
			}

			const usPostal = resolvePathBuilder(opts.geonamesPostalDir ?? dataRootPath("geonames-postal"), "US.txt")

			if (await pathExists(usPostal)) {
				phase("fill-geonames-us", usPostal.toString())
				geonamesUSFilled = fillGeonamesPlaceholders(db, parseGeonamesCentroids(await readLocalTextFile(usPostal)))
			}
		}

		// The general ladder (GeoNames postal → parent-borrow → ancestor fallback).
		fills = await fillPostcodeCentroids(db, {
			geonamesDir: opts.geonamesPostalDir ?? dataRootPath("geonames-postal"),
			adminPath: opts.adminPath ?? wofDatabasePath("admin-global-priority.db"),
			reposDir,
			onPhase: phase,
		})

		phase(
			"fills",
			`${fills.placedBefore.toLocaleString()} → ${fills.placedAfter.toLocaleString()} placed of ${fills.total.toLocaleString()}`
		)

		phase("freeze")
		db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
		db.exec("PRAGMA journal_mode = DELETE")
		db.exec("ANALYZE")

		phase("vacuum", out.toString())

		if (await pathExists(out)) {
			await removePath(out)
		}

		db.prepare("VACUUM INTO ?").run(out.toString())
	}

	await removePath(ingestPath)

	for (const sidecar of [ingestPath + "-wal", ingestPath + "-shm"]) {
		if (await pathExists(sidecar)) {
			await removePath(sidecar)
		}
	}

	phase("fts")

	{
		using outDB = new DatabaseClient<WOFDatabase>(out)
		await buildFTS(outDB, { onProgress: phase })
	}

	phase("seal")
	await sealDatabase(out)

	return {
		out: out.toString(),
		postcodesIngested: ingest.placesIngested,
		zctaFilled,
		geonamesUSFilled,
		fills,
		sealed: true,
	}
}
