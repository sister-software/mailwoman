// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build `localities-nz-linz.db`, the NZ suburb/locality database.
 *
 *   The candidate gazetteer contains NZ's region and major-locality tiers
 *   but no suburb tier, so `Stanmore Bay` (a ~6k-person Auckland suburb) has no row
 *   and the resolver can only mis-answer or abstain.
 *
 *   Source and license: the LINZ-derived OpenAddresses NZ countrywide extract
 *   (`$MAILWOMAN_CACHE_ROOT/sources/openaddresses/extracted/nz/countrywide.csv`), upstream LINZ
 *   "NZ Street Address" via OpenAddresses, CC-BY 4.0 with attribution to Land Information New
 *   Zealand (the same lane the country-evidence runbook already ships pair-index data from).
 *   It isn't derived from any Nominatim import, so the ODbL comparison arm stays a comparison arm.
 *
 *   The build refuses to run unless the source's MD5 sidecar matches.
 *   It stamps the source MD5 and vintage into the database's `database_meta` table
 *   so provenance travels with the artifact.
 *
 *   Shape: one `spr` row per (city, district) group.
 *   The city column is the address's suburb/locality line. 49 names span more than one district
 *   (`Hillsborough` is both an Auckland and a Christchurch suburb), so the group key is the pair.
 *
 *   Coordinates are the median address point.
 *   A few depot-coded outliers cannot move a median.
 *
 *   The bbox is the group's p5–p95 envelope.
 *   Placetype is `locality`, the tier NZ addressing uses for suburbs and bare parsed toponyms.
 *
 *   A `neighbourhood` row would be invisible to the locality filter group, and widening
 *   that group is a global ranking change this database must not smuggle in.
 *   Population is deliberately 0/unmeasured (meaning-of-zero: an address-point count isn't a population),
 *   so a database row ranks behind any populated namesake and wins only where its key is the answer.
 *
 *   Run: mailwoman gazetteer build nz-localities [--csv <countrywide.csv>] [--out <localities-nz-linz.db>]
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { NZ_LOCALITY_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { LayerTier } from "@mailwoman/license/publication"
import { md5Hex } from "@mailwoman/platform-node/crypto/hash"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile, readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { normalizeWhitespace } from "@mailwoman/sdk/strings/format"
import { isoDate } from "@mailwoman/sdk/values/time"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { CSVSpliterator } from "spliterator"

import { buildSHA, contributingLayerManifest, stampLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"

/**
 * The license grant the artifact records.
 */
const NZ_LOCALITIES_LICENSE = "CC-BY-4.0, attribution Land Information New Zealand"

/**
 * The extract's vintage, as its `database_meta` table records it.
 */
const NZ_LOCALITIES_SOURCE_VINTAGE = "2021-10-21 (extract mtime); md5-sidecar verified"

/**
 * Minimum address points a (city, district) group needs before it warrants a database row.
 *
 * Below this the "centroid" is a handful of rural delivery points and the name is as likely a farm
 * check as a locality. 5 keeps 3,000-odd real localities and drops the tail of one-off strings.
 */
const MIN_GROUP_POINTS = 5

/**
 * NZ geographic sanity envelope, WGS-84, generous around the mainland plus the Chathams
 * (~-44, -176.5) and the subantarctic islands (Campbell Island ~-52.5).
 *
 * A point outside it is source noise, such as a wrong-hemisphere or null-island row.
 */
const NZ_LAT_MIN = -53
const NZ_LAT_MAX = -29
const NZ_LON_MIN = 160
const NZ_LON_MAX = 180

export interface BuildNZLocalitiesOptions {
	/**
	 * The linz-derived OpenAddresses NZ countrywide CSV.
	 *
	 * @defaultValue `$MAILWOMAN_CACHE_ROOT/sources/openaddresses/extracted/nz/countrywide.csv`
	 */
	csvPath?: PathBuilderLike
	/**
	 * Output database.
	 *
	 * @defaultValue `<data-root>/db/wof/localities-nz-linz.db`
	 */
	out?: PathBuilderLike
}

/**
 * Title-case comparison surface for the CSV's already-title-cased city values.
 *
 * The database stores the display form verbatim and lets `normalizeLocalityForKey`
 * (at candidate-build time) own the key.
 */
function cleanName(raw: string | null): string {
	return normalizeWhitespace(raw ?? "")
}

/**
 * The p-th percentile of a sorted numeric array (nearest-rank, p in [0, 100]).
 *
 * Deliberately not `@mailwoman/core/utils`'s `percentileSorted`.
 * This copy uses the ceil-based nearest rank (`ceil(p/100 · n) − 1`) the shipped NZ
 * label points were computed with, where core floors (`floor(p/100 · n)`).
 *
 * A convention change moves a percentile by up to one member row and also moves every derived label point.
 *
 * Repo-health-ignore private-name-shadows-export -- the ceil-based nearest rank
 * the shipped NZ label points were computed with.
 * Core floors
 */
function percentileSorted(sorted: readonly number[], p: number): number {
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))

	return sorted[idx]!
}

/**
 * Build the sealed NZ locality database.
 *
 * Not re-exported from a barrel.
 * The command lazy-imports it (optional-peer discipline, same as the NL PC6 builder).
 */
export async function buildNZLocalitiesDatabase(
	opts: BuildNZLocalitiesOptions = {}
): Promise<{ out: string; inserted: number; skippedGroups: number; sourceMD5: string }> {
	const {
		unifiedSchema: { createUnifiedIndexes, createUnifiedSchema },
		resolverWofSqlite: { buildPlaceSearchFTS },
	} = await allKeyed({
		unifiedSchema: import("@mailwoman/resolver-wof-sqlite/schema/unified"),
		resolverWofSqlite: import("@mailwoman/resolver-wof-sqlite"),
	})

	const csvPath = PathBuilder.from(
		opts.csvPath ?? currentSourcePath("openaddresses", "extracted", "nz", "countrywide.csv")
	)

	const outPath = (opts.out ?? wofDatabasePath("localities-nz-linz.db")).toString()
	const tmpPath = `${outPath}.tmp`

	// Provenance check: the md5 sidecar must exist and match.
	// The provenance discipline forbids a database without a source identifier.
	const sourceMD5 = md5Hex(await readLocalBuffer(csvPath))

	const sidecar = (await readLocalTextFile(`${csvPath}.md5`)).trim().split(/\s+/)[0]

	if (sidecar !== sourceMD5) {
		throw new Error(`source md5 mismatch: computed ${sourceMD5}, sidecar ${sidecar} — re-verify the extract`)
	}

	// Pass 1: aggregate (city, district) to coordinate lists. ~2.1M rows.
	const groups = new Map<string, { city: string; district: string; lats: number[]; lons: number[] }>()
	let header: string[] | null = null

	for await (const cols of CSVSpliterator.fromAsync(csvPath, { header: false })) {
		if (!header) {
			header = cols.map((c) => String(c))

			if (header.join(",") !== "LON,LAT,NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,ID,HASH") {
				throw new Error(`unexpected CSV header: ${header.join(",")}`)
			}

			continue
		}

		const lon = Number(cols[0])
		const lat = Number(cols[1])
		const city = cleanName(cols[5] ?? null)
		const district = cleanName(cols[6] ?? null)

		if (!city || !Number.isFinite(lat) || !Number.isFinite(lon)) continue

		if (lat < NZ_LAT_MIN || lat > NZ_LAT_MAX || lon < NZ_LON_MIN || lon > NZ_LON_MAX) continue

		const key = `${city}\0${district}`
		let g = groups.get(key)

		if (!g) {
			g = { city, district, lats: [], lons: [] }
			groups.set(key, g)
		}

		g.lats.push(lat)
		g.lons.push(lon)
	}

	await removePathIfPresent(tmpPath)
	const db = new DatabaseClient<WOFDatabase>(tmpPath)
	applyBulkWritePragmas(db)
	await createUnifiedSchema(db)

	// Stamp provenance into the artifact.
	// This follows the coverage register's basis/vintage discipline.
	db.exec(`CREATE TABLE database_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`)
	const meta = db.prepare(`INSERT INTO database_meta VALUES (?, ?)`)
	meta.run("source", "LINZ NZ Street Address via OpenAddresses (nz/countrywide)")
	meta.run("license", NZ_LOCALITIES_LICENSE)
	meta.run("source_md5", sourceMD5)
	meta.run("source_vintage", NZ_LOCALITIES_SOURCE_VINTAGE)
	meta.run("min_group_points", String(MIN_GROUP_POINTS))

	const sprInsert = db.prepare(
		`INSERT OR REPLACE INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified) VALUES (?, -1, ?, 'locality', 'NZ', ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
	)

	const namesInsert = db.prepare(
		`INSERT INTO names (id, name, placetype, country, language, lastmodified) VALUES (?, ?, 'locality', 'NZ', '', 0)`
	)

	let inserted = 0
	let skippedGroups = 0
	db.exec("BEGIN")

	for (const g of [...groups.values()].toSorted(
		(a, b) => a.city.localeCompare(b.city) || a.district.localeCompare(b.district)
	)) {
		if (g.lats.length < MIN_GROUP_POINTS) {
			skippedGroups++

			continue
		}

		g.lats.sort((a, b) => a - b)
		g.lons.sort((a, b) => a - b)
		const lat = percentileSorted(g.lats, 50)
		const lon = percentileSorted(g.lons, 50)
		const id = NZ_LOCALITY_ID_BASE + inserted

		sprInsert.run(
			id,
			g.city,
			lat,
			lon,
			percentileSorted(g.lats, 5),
			percentileSorted(g.lons, 5),
			percentileSorted(g.lats, 95),
			percentileSorted(g.lons, 95)
		)

		namesInsert.run(id, g.city)

		inserted++
	}

	db.exec("COMMIT")
	await createUnifiedIndexes(db)
	buildPlaceSearchFTS(db, { drop: true })
	db.exec("ANALYZE")
	await db.destroy()

	// The layer interface's manifest, beside `database_meta` and stating the same terms.
	// The candidate build reads its tier before adding the database's rows.
	const now = new Date()

	await stampLayerManifest(
		tmpPath,
		contributingLayerManifest({
			name: "localities-nz-linz",
			version: isoDate(now),
			// CC-BY 4.0 requires attribution and has no share-alike term, so the artifact is published.
			tier: LayerTier.Shipped,
			license: NZ_LOCALITIES_LICENSE,
			attribution: "Land Information New Zealand",
			source: "LINZ NZ Street Address via OpenAddresses (nz/countrywide)",
			sourceVintage: `${NZ_LOCALITIES_SOURCE_VINTAGE} (md5 ${sourceMD5})`,
			buildCmd: "mailwoman gazetteer build nz-localities",
			buildSHA: buildSHA(repoRootPath()),
			createdAt: now.toISOString(),
			spineKeys: { wofID: "id" },
		})
	)

	await swapDatabaseIntoPlace(tmpPath, outPath)
	await sealDatabase(outPath)

	return { out: outPath, inserted, skippedGroups, sourceMD5 }
}
