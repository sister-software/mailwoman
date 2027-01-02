// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build `localities-cz-districts.db`, the Prague municipal-district locality database.
 *
 *   The `Praha 9` pair rung needs a locality row to cohere with.
 *   WOF contains almost none of Prague's městské části, so this database supplies that half.
 *
 *   Source and license: the GeoNames CZ places file (`<data-root>/geonames/CZ.txt`, CC-BY 4.0,
 *   attribution GeoNames), keeping rows whose name matches `Praha \d+` (the 22 administrative districts)
 *   with the A-feature (administrative-division) row preferred per name.
 *   It uses the same unified-schema shape as the LINZ NZ database, so the candidate
 *   build's `localities` step consumes it as-is.
 *
 *   It also uses the same provenance discipline (`database_meta` + source MD5).
 *
 *   Run: mailwoman gazetteer build cz-districts [--source <CZ.txt>] [--out <localities-cz-districts.db>]
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { CZ_DISTRICT_ID_BASE, OVERTURE_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { LayerTier } from "@mailwoman/license/publication"
import { md5Hex } from "@mailwoman/platform-node/crypto/hash"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { getRow } from "@mailwoman/platform-node/utils/sqlite-rows"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { isoDate } from "@mailwoman/sdk/values/time"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"

import { buildSHA, contributingLayerManifest, stampLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import { DEFAULT_ADMIN_DB } from "#tools/pipeline/recipe/defaults"

/**
 * Canonical Who's On First id for Prague's region (`Hlavní město Praha`, `CZ`).
 */
const PRAGUE_REGION_WOF_ID = 85_682_437

/**
 * The license grant the artifact records.
 */
const CZ_DISTRICTS_LICENSE = "CC-BY-4.0, attribution GeoNames"

export interface BuildCZDistrictsOptions {
	/**
	 * The GeoNames CZ places file.
	 *
	 * @defaultValue `<data-root>/geonames/CZ.txt`
	 */
	sourcePath?: string
	/**
	 * Admin WOF database used to look up Prague's WOF region (`Hlavní město Praha`).
	 *
	 * Pass `false` to omit admin lookup and stamp {@link PRAGUE_REGION_WOF_ID} directly.
	 *
	 * @defaultValue `<data-root>/db/wof/admin-global-priority.db` when present on disk.
	 */
	adminPath?: string | false
	/**
	 * Output database.
	 *
	 * @defaultValue `<data-root>/db/wof/localities-cz-districts.db`
	 */
	out?: string
}

async function resolvePragueRegionID(adminPath: string | false | undefined): Promise<number> {
	if (adminPath === false) return PRAGUE_REGION_WOF_ID

	const candidatePath = adminPath ?? wofDatabasePath(DEFAULT_ADMIN_DB).toString()

	if (!(await pathExists(candidatePath))) {
		if (adminPath != null) {
			throw new Error(`buildCZDistrictsDatabase: admin database not found at ${candidatePath}`)
		}

		return PRAGUE_REGION_WOF_ID
	}

	using admin = new DatabaseClient<WOFDatabase>(candidatePath, { readOnly: true })

	const row = getRow<{ id: number }>(
		admin.prepare(
			`SELECT id FROM spr
			 WHERE country = 'CZ' AND placetype = 'region' AND is_current != 0 AND is_deprecated = 0
			   AND id < ${OVERTURE_ID_BASE}
			   AND (id = ? OR name = 'Hlavní město Praha')
			 ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, id ASC
			 LIMIT 1`
		),
		PRAGUE_REGION_WOF_ID,
		PRAGUE_REGION_WOF_ID
	)

	if (!row) {
		throw new Error(`buildCZDistrictsDatabase: Prague region (Hlavní město Praha) not found in ${candidatePath}`)
	}

	return Number(row.id)
}

/**
 * Build the sealed CZ-districts database.
 *
 * Not re-exported from a barrel.
 * The command lazy-imports it (optional-peer discipline, same as the NL PC6 and NZ builders).
 */
export async function buildCZDistrictsDatabase(
	opts: BuildCZDistrictsOptions = {}
): Promise<{ out: string; inserted: number; sourceMD5: string }> {
	const {
		unifiedSchema: { createUnifiedIndexes, createUnifiedSchema },
		resolverWofSqlite: { buildPlaceSearchFTS },
	} = await allKeyed({
		unifiedSchema: import("@mailwoman/resolver-wof-sqlite/schema/unified"),
		resolverWofSqlite: import("@mailwoman/resolver-wof-sqlite"),
	})

	const sourcePath = opts.sourcePath ?? dataRootPath("geonames", "CZ.txt")
	const outPath = opts.out ?? wofDatabasePath("localities-cz-districts.db")
	const tmpPath = `${outPath}.tmp`
	const pragueRegionID = await resolvePragueRegionID(opts.adminPath)

	const raw = await readLocalTextFile(sourcePath)
	const sourceMD5 = md5Hex(raw)

	// GeoNames places format: 0=geonameid 1=name 2=asciiname … 4=lat 5=lon 6=featureClass 7=featureCode.
	const byName = new Map<string, { name: string; lat: number; lon: number; feature: string }>()

	// oxlint-disable-next-line mailwoman/prefer-spliterator -- CZ.txt is ~3 MB and bounded (one country's places); the whole file is already resident for the md5.
	for (const line of raw.split("\n")) {
		// oxlint-disable-next-line mailwoman/prefer-spliterator -- a single bounded GeoNames row.
		const cols = line.split("\t")

		if (!/^Praha \d+$/.test(cols[1] ?? "")) continue
		const lat = Number(cols[4])
		const lon = Number(cols[5])

		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
		const row = { name: cols[1]!, lat, lon, feature: `${cols[6]}.${cols[7]}` }
		const prev = byName.get(row.name)

		// One row per district: the administrative-division row (feature A.*) wins over pplx duplicates.
		if (!prev || (row.feature.startsWith("A") && !prev.feature.startsWith("A"))) {
			byName.set(row.name, row)
		}
	}

	await removePathIfPresent(tmpPath)

	let inserted = 0

	{
		using db = new DatabaseClient<WOFDatabase>(tmpPath)
		applyBulkWritePragmas(db)
		await createUnifiedSchema(db)

		db.exec(`CREATE TABLE database_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`)
		const meta = db.prepare(`INSERT INTO database_meta VALUES (?, ?)`)
		meta.run("source", "GeoNames CZ places file (Praha district rows)")
		meta.run("license", CZ_DISTRICTS_LICENSE)
		meta.run("source_md5", sourceMD5)
		meta.run("selection", String.raw`name ~ ^Praha \d+$, A-feature preferred per name`)

		const sprInsert = db.prepare(
			`INSERT OR REPLACE INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified) VALUES (?, ?, ?, 'locality', 'CZ', ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
		)

		const namesInsert = db.prepare(
			`INSERT INTO names (id, name, placetype, country, language, lastmodified) VALUES (?, ?, 'locality', 'CZ', '', 0)`
		)

		const ancestorInsert = db.prepare(
			`INSERT INTO ancestors (id, ancestor_id, ancestor_placetype, lastmodified) VALUES (?, ?, 'region', 0)`
		)

		db.exec("BEGIN")

		for (const r of [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))) {
			const id = CZ_DISTRICT_ID_BASE + inserted
			sprInsert.run(id, pragueRegionID, r.name, r.lat, r.lon, r.lat, r.lon, r.lat, r.lon)
			namesInsert.run(id, r.name)
			ancestorInsert.run(id, pragueRegionID)

			inserted++
		}

		db.exec("COMMIT")
		await createUnifiedIndexes(db)
		buildPlaceSearchFTS(db, { drop: true })
		db.exec("ANALYZE")
	}

	// The layer interface's manifest, beside `database_meta` and stating the same terms.
	// The candidate build reads its tier before adding the database's rows.
	const now = new Date()

	await stampLayerManifest(
		tmpPath,
		contributingLayerManifest({
			name: "localities-cz-districts",
			version: isoDate(now),
			// CC-BY 4.0 requires attribution and has no share-alike term, so the artifact is published.
			tier: LayerTier.Shipped,
			license: CZ_DISTRICTS_LICENSE,
			attribution: "GeoNames",
			source: "GeoNames CZ places file (Praha district rows)",
			sourceVintage: `md5 ${sourceMD5}`,
			buildCmd: "mailwoman gazetteer build cz-districts",
			buildSHA: buildSHA(repoRootPath()),
			createdAt: now.toISOString(),
			spineKeys: { wofID: "id" },
		})
	)

	await swapDatabaseIntoPlace(tmpPath, outPath)
	await sealDatabase(outPath)

	return { out: outPath.toString(), inserted, sourceMD5 }
}
