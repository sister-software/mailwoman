// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build the street-centroid database (`street-centroids-<cc>.db`) from the
 *   sealed BAN address-point database.
 *
 *   Each row holds one street, postcode and commune with its centroid, bounding box and point count.
 *   `StreetCentroidSqliteLookup` reads it to answer queries that have a street but no house number.
 *
 *   BAN splits Paris, Lyon and Marseille into arrondissements, but queries use the base commune.
 *   The query groups by the full locality and emits the base commune.
 *
 *   The reader's weighted average merges the rare case where two arrondissements
 *   share a street and postcode.
 *
 *   Usage:
 *     node packages/ban/out/tools/build/street-centroid-database.js
 *     node packages/ban/out/tools/build/street-centroid-database.js --country fr --out /tmp/sc-fr.db
 */

import { md5File } from "@mailwoman/core/crypto/hash"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { isDirectory, pathExists, statPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalTextFile, removePathIfPresent, makeDirectories } from "@mailwoman/core/fs/writers"
import {
	assertTierMatchesLicense,
	createLayerCoverageTable,
	createLayerManifestTable,
	type layerschemadatabase,
	LayerFreshnessPolicy,
	LayerTier,
	scriptBuildCommand,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { runIfScript } from "@mailwoman/core/scripting"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { isoSeconds } from "@mailwoman/core/utils"
import { tryParsingJSON, prettyJSON } from "@mailwoman/core/values/json"
import { foldStreetSurface } from "@mailwoman/resolver"
import type { AddressPointDatabase } from "@mailwoman/resolver-wof-sqlite/address"
import type { AddressDetailDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import {
	createStreetCentroidIndexes,
	createStreetCentroidScopeIndex,
	createStreetCentroidTable,
	STREET_CENTROID_COLUMNS,
	type StreetCentroidDatabase,
	type NameKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	stripArrondissement,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { basename, dirname, resolvePath } from "path-ts"

import { banDatabasePath } from "#paths"
import {
	certifiedCoverageCells,
	type CoveragePoint,
	STREET_CENTROID_COVERAGE_RESOLUTION,
	wholeCommunes,
} from "#sdk/coverage"
import { BAN_ATTRIBUTION, BAN_LICENSE } from "#sdk/fetch"
import { BAN_CSV_BASE, BAN_SOURCE_NAME } from "#source"
import { streetLocaleForBANCountry } from "#street-locale"

interface BuildArgs {
	country: string
	source: string
	release: string
	output: string
}

async function resolveBANSourcePath(country: string, explicitSource?: string): Promise<string> {
	if (explicitSource) {
		const resolved = resolvePath(explicitSource)

		if (await isDirectory(resolved)) {
			const detail = resolvePath(resolved, "detail.db")

			if (await pathExists(detail)) return detail
		}

		if (basename(resolved) === "lookup.db") {
			const detail = resolvePath(dirname(resolved), "detail.db")

			if (await pathExists(detail)) return detail
		}

		return resolved
	}

	const keyedDetail = resolvePath(banDatabasePath(`address-points-${country}`), "detail.db")

	if (await pathExists(keyedDetail)) return keyedDetail

	return resolvePath(banDatabasePath(`address-points-${country}.db`))
}

async function parse(): Promise<BuildArgs> {
	const { values } = parseArguments({
		options: {
			country: { type: "string" },
			source: { type: "string" },
			release: { type: "string" },
			out: { type: "string" },
		},
	})

	const country = (values.country ?? "fr").toLowerCase()
	// This call rejects an unsupported country before the caller can select incorrect street keys.
	streetLocaleForBANCountry(country)
	const source = await resolveBANSourcePath(country, values.source)

	if (!(await pathExists(source)))
		throw new Error(`sealed BAN rooftop extract not found: ${source} (build it via #1012 first)`)

	const release = values.release ?? "2026-05-18"
	const output = resolvePath(values.out ?? banDatabasePath(`street-centroids-${country}.db`))

	return { country, source, release, output }
}

/**
 * Read the md5 that the address-point build recorded for its output, or `null` when it is missing.
 */
async function sourceMD5(country: string): Promise<string | null> {
	try {
		const rec = tryParsingJSON<{ artifact?: string; md5?: string }>(
			await readLocalTextFile(banDatabasePath("ATTRIBUTION.json")),
			{}
		)

		return rec.artifact === `address-points-${country}/lookup.db` || rec.artifact === `address-points-${country}.db`
			? (rec.md5 ?? null)
			: null
	} catch {
		return null
	}
}

function firstBaseCommuneFromNames(rawNames: unknown): string {
	if (typeof rawNames !== "string" || !rawNames) return ""

	const parsed = tryParsingJSON<Array<{ level?: string; form?: string; value?: string }>>(rawNames)

	if (!Array.isArray(parsed)) return ""

	const locality =
		parsed.find((entry) => entry.level === "locality" && entry.form === "bare" && typeof entry.value === "string") ??
		parsed.find((entry) => entry.level === "locality" && typeof entry.value === "string")

	if (!locality?.value) return ""

	return stripArrondissement(normalizeLocalityForKey(locality.value))
}

async function main(): Promise<void> {
	const args = await parse()
	const source = `${BAN_SOURCE_NAME}:${args.country}`
	const tmp = `${args.output}.building-${process.pid}.db`

	await makeDirectories(dirname(args.output))

	for (const sfx of ["", "-wal", "-shm"]) {
		await removePathIfPresent(tmp + sfx)
	}

	using src = new DatabaseClient<AddressDetailDatabase & AddressPointDatabase>(args.source, { readOnly: true })
	const locale = streetLocaleForBANCountry(args.country)
	const isKeyedDetail = tableExists(src, "address")

	// SQLite passes the argument as `unknown`.
	// The value is `locality_norm`, which the schema declares a `NameKey`; the cast restores
	// that brand without applying a second normalization pass that could change the key.
	src.function("ban_base_commune", { deterministic: true }, (loc: unknown): string =>
		typeof loc === "string" && loc ? stripArrondissement(loc as NameKey) : ""
	)

	src.function("ban_street_norm", { deterministic: true }, (streetRaw: unknown): string =>
		typeof streetRaw === "string" && streetRaw ? normalizeStreetForKeyLocale(streetRaw, locale) : ""
	)

	src.function("ban_names_base_commune", { deterministic: true }, (namesJSON: unknown): string =>
		firstBaseCommuneFromNames(namesJSON)
	)

	const sourceTable = isKeyedDetail ? "address" : "address_point"
	let written = 0

	{
		using kdb = new DatabaseClient<StreetCentroidDatabase & layerschemadatabase>(tmp)
		kdb.exec("PRAGMA page_size=8192; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-1000000;")

		await createStreetCentroidTable(kdb)

		const insert = kdb.prepare(
			`INSERT INTO street_centroid VALUES (${STREET_CENTROID_COLUMNS.map(() => "?").join(", ")})`
		)

		// The point count weights the reader's average across groups, and the SELECT list
		// runs `ban_base_commune` once per group instead of once per point.
		const agg = isKeyedDetail
			? src.prepare(
					`SELECT ban_street_norm(street_raw) AS street_norm,
					        postcode,
					        ban_names_base_commune(names) AS locality_base,
					        AVG(lat) AS lat, AVG(lon) AS lon,
					        MIN(lat) AS min_lat, MAX(lat) AS max_lat, MIN(lon) AS min_lon, MAX(lon) AS max_lon,
					        COUNT(*) AS n,
					        MIN(street_raw) AS street_raw
					 FROM address
					 GROUP BY street_norm, postcode, locality_base`
				)
			: src.prepare(
					`SELECT street_norm,
					        postcode,
					        ban_base_commune(locality_norm) AS locality_base,
					        AVG(lat) AS lat, AVG(lon) AS lon,
					        MIN(lat) AS min_lat, MAX(lat) AS max_lat, MIN(lon) AS min_lon, MAX(lon) AS max_lon,
					        COUNT(*) AS n,
					        MIN(street_raw) AS street_raw
					 FROM address_point
					 GROUP BY street_norm, postcode, locality_norm`
				)

		const BATCH = 50_000

		console.error(`[ban] deriving ${args.country} street-centroid tier from ${args.source}`)

		kdb.exec("BEGIN")

		for (const row of agg.iterate() as Iterable<{
			street_norm: string
			postcode: string | null
			locality_base: string
			lat: number
			lon: number
			min_lat: number
			max_lat: number
			min_lon: number
			max_lon: number
			n: number
			street_raw: string
		}>) {
			// Values follow STREET_CENTROID_COLUMNS order.
			insert.run(
				row.street_norm,
				row.postcode,
				row.locality_base,
				row.lat,
				row.lon,
				row.min_lat,
				row.max_lat,
				row.min_lon,
				row.max_lon,
				row.n,
				row.street_raw,
				source,
				args.release,
				// The rerank folds the model's street with the same function, so the two keys compare.
				// The quote removal handles CSV rows that contain stray quotes.
				foldStreetSurface(row.street_raw.replaceAll('"', ""))
			)

			written++

			if (written % BATCH === 0) {
				kdb.exec("COMMIT")
				kdb.exec("BEGIN")

				if (written % 500_000 === 0) {
					console.error(`[ban]   ${written.toLocaleString()} streets…`)
				}
			}
		}

		kdb.exec("COMMIT")

		console.error(`[ban] indexing…`)

		await createStreetCentroidIndexes(kdb)
		await createStreetCentroidScopeIndex(kdb, streetLocaleForBANCountry(args.country), { country: args.country })

		// The layer coverage comes from BAN's certification flag, judged per commune.
		console.error(`[ban] coverage from certification (per commune, ${STREET_CENTROID_COVERAGE_RESOLUTION} cells)…`)

		const flags = new Map<string, number | null>()

		for (const row of src
			.prepare(
				`SELECT admin_code, MIN(COALESCE(certified, -1)) AS minimum FROM ${sourceTable}
				 WHERE admin_code IS NOT NULL GROUP BY admin_code`
			)
			.iterate() as Iterable<{ admin_code: string; minimum: number }>) {
			flags.set(row.admin_code, row.minimum < 0 ? null : row.minimum)
		}

		const whole = wholeCommunes(flags)

		const cells = certifiedCoverageCells(
			(function* points(): Iterable<CoveragePoint> {
				for (const row of src.prepare(`SELECT lat, lon, admin_code FROM ${sourceTable}`).iterate() as Iterable<{
					lat: number
					lon: number
					admin_code: string | null
				}>) {
					yield { lat: row.lat, lon: row.lon, adminCode: row.admin_code }
				}
			})(),
			whole
		)

		await createLayerCoverageTable(kdb)
		await createLayerManifestTable(kdb)
		await writeLayerCoverage(kdb, cells)

		// `etalab-2.0` is the SPDX identifier the obligations table knows; `BAN_LICENSE` is a display string.
		// The grant is attribution-only, so the layer is published like the situs extract it aggregates.
		const distribution = { tier: LayerTier.Shipped, license: "etalab-2.0" }

		assertTierMatchesLicense(distribution, "ban street-centroid build")

		await writeLayerManifest(kdb, {
			name: `street-centroids-${args.country}`,
			version: args.release,
			schemaVersion: 1,
			...distribution,
			attribution: BAN_ATTRIBUTION,
			source,
			sourceVintage: args.release,
			buildCmd: scriptBuildCommand(import.meta.url),
			buildSHA: await gitHead(repoRootPath(), { short: true }),
			freshnessPolicy: LayerFreshnessPolicy.VersionedRefresh,
			spineKeys: { h3: { column: "layer_coverage.h3_cell", resolution: STREET_CENTROID_COVERAGE_RESOLUTION } },
			createdAt: isoSeconds(),
			sourceRecords: null,
		})

		const designated = cells.filter((cell) => cell.basis === "designated").length

		console.error(
			`[ban]   ${whole.size.toLocaleString()} of ${flags.size.toLocaleString()} communes whole; ` +
				`${designated.toLocaleString()} of ${cells.length.toLocaleString()} cells designated`
		)

		kdb.exec("ANALYZE")
	}

	await swapDatabaseIntoPlace(tmp, args.output)
	await sealDatabase(args.output)

	const md5 = await md5File(args.output)
	const bytes = (await statPath(args.output)).size
	const srcMD5 = await sourceMD5(args.country)

	// The attribution record links this database to the address-point database it came from.
	const attributionPath = banDatabasePath(`street-centroids-${args.country}.ATTRIBUTION.json`)

	await writeLocalTextFile(
		prettyJSON({
			artifact: `street-centroids-${args.country}.db`,
			derivedFrom: {
				artifact: `address-points-${args.country}.db`,
				source,
				release: args.release,
				md5: srcMD5,
				note: `derived from ${source} release=${args.release}${srcMD5 ? ` (md5 ${srcMD5.slice(0, 8)})` : ""}`,
			},
			source,
			sourceURL: BAN_CSV_BASE,
			license: BAN_LICENSE,
			attribution: BAN_ATTRIBUTION,
			release: args.release,
			streets: written,
			bytes,
			md5,
			builtAt: new Date().toISOString(),
		}),
		attributionPath
	)

	console.error(`[ban] wrote ${attributionPath}`)

	console.error(
		`[ban] DONE ${args.output}\n` +
			`      streets (rows)                   : ${written.toLocaleString()}\n` +
			`      bytes                            : ${bytes.toLocaleString()}\n` +
			`      md5                              : ${md5}\n` +
			`      derived from                     : address-points-${args.country}.db${srcMD5 ? ` (md5 ${srcMD5.slice(0, 8)})` : ""}  release=${args.release}`
	)
}

runIfScript(import.meta, main)
