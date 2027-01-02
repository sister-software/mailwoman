// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build `localities-fr-ban.db` — French communes missing from Who's On First
 *   (post-2016 communes nouvelles, hyphenated spellings, and overseas DOM-TOM communes),
 *   derived from France's Base Adresse Nationale (BAN) département CSV dumps.
 *
 *   Who's On First predates post-2016 French commune mergers
 *   (280+ communes nouvelles including `Évry-Courcouronnes`, `Montaigu-Vendée`,
 *   `Lamballe-Armor`, `Oullins-Pierre-Bénite`, `Ancenis-Saint-Géréon`, `Valserhône`,
 *   `Château-Gontier-sur-Mayenne`, `Belleville-en-Beaujolais`) and ceased overseas `localadmin`
 *   communes (`Saint-Denis`, `Les Avirons`, `Cilaos`, `Les Trois-Bassins`, `Sainte-Rose` in La Réunion;
 *   `Trois-Rivières` in Guadeloupe; `Gros-Morne`, `Sainte-Luce`, `Les Anses-d'Arlet` in Martinique)
 *   without creating current territory-scoped replacements.
 *
 *   Source and license: BAN département dumps (`$MAILWOMAN_CACHE_ROOT/sources/ban/adresses-<dept>.csv`),
 *   published under Licence Ouverte / Etalab 2.0 (`etalab-2.0`, attribution only without share-alike),
 *   so the built artifact declares tier `shipped`.
 *
 *   Shape: one `spr` row (`placetype = 'locality'`) per BAN commune whose `(country, name_key)`
 *   has no current non-deprecated WOF locality-group record within 50 km in the admin database.
 *   Each commune takes a deterministic id from `FR_BAN_LOCALITY_ID_BASE` via
 *   `frBANCommuneID(code_insee)`, stores the median address point as its centroid and p5–p95
 *   as its bounding box, and records its parent WOF département or territory `region` in
 *   `ancestors` so `buildCandidateTable` stamps the region scope and full ancestor closure.
 *
 *   Run: mailwoman gazetteer build fr-communes [--csv-dir <dir>] [--depts <list>]
 *   [--admin <path>] [--out <path>]
 */

import { extractBANAddrPoints } from "@mailwoman/ban/sdk/extract"
import { BAN_ATTRIBUTION } from "@mailwoman/ban/sdk/fetch"
import { departementInfo } from "@mailwoman/codex/fr/departement"
import { PLACETYPE_FILTER_GROUPS } from "@mailwoman/codex/labels/placetype-map"
import { allKeyed } from "@mailwoman/core/async/promises"
import type { LayerManifest } from "@mailwoman/core/layers"
import { median, percentile } from "@mailwoman/core/math/stats"
import { frBANCommuneID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { arrondissementCity } from "@mailwoman/corpus/sdk/fr/address-records/ban"
import { countryOfInseeCode, INSEE_COUNTRIES } from "@mailwoman/corpus/sdk/fr/insee-country"
import { LayerTier } from "@mailwoman/license/publication"
import { currentSourcePath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { normalizeWhitespace } from "@mailwoman/sdk/strings/format"
import { isoDate } from "@mailwoman/sdk/values/time"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { applyBulkWritePragmas } from "@mailwoman/sqlite/pragmas"
import { sealDatabase, swapDatabaseIntoPlace } from "@mailwoman/sqlite/sealed/db"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { buildSHA, contributingLayerManifest, stampLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import {
	createDatabaseMetaTable,
	type DatabaseMetaDatabase,
	writeMetaRows,
} from "#tools/pipeline/postcode/geonames/tail"
import { DEFAULT_ADMIN_DB } from "#tools/pipeline/recipe/defaults"

/**
 * SPDX license identifier recorded for the BAN commune extract (`Licence Ouverte / Etalab 2.0`).
 */
export const FR_BAN_COMMUNES_LICENSE = "etalab-2.0"

/**
 * Maximum distance in kilometers between a BAN commune centroid and a current WOF locality-group
 * record with the same `(country, name_key)` for WOF to count as covering that commune.
 *
 * A same-name commune farther away belongs to a different département
 * (such as Beauvallon in Rhône vs Drôme, 83 km apart) and still needs its own row.
 */
export const FR_BAN_ADMIN_COVERAGE_RADIUS_KM = 50

/**
 * Maximum distance in kilometers when matching an overseas commune to a multi-region
 * territory's nearest WOF region centroid.
 */
const OVERSEAS_REGION_MAX_DISTANCE_KM = 200

/**
 * Pattern matching a French definite article at the start of a commune name, used to generate non-primary
 * article-stripped aliases (e.g. `Les Avirons` → `Avirons`, `Les Trois-Bassins` → `Trois-Bassins`).
 */
const LEADING_FRENCH_ARTICLE = /^(?:les|le|la)\s+/iu

/**
 * Minimum character length required for an article-stripped alias so short words
 * don't produce noisy cross-commune collisions.
 */
const MIN_ARTICLE_STRIPPED_ALIAS_LENGTH = 5

/**
 * One WOF `region` row loaded from the admin database for parent-scope matching.
 */
export interface FrenchAdminRegion {
	id: number
	name: string
	country: string
	lat: number
	lon: number
}

/**
 * Aggregated address-point coordinates for one BAN commune.
 */
export interface BANCommuneGroup {
	codeInsee: string
	name: string
	country: string
	points: number
	lat: number
	lon: number
	minLat: number
	minLon: number
	maxLat: number
	maxLon: number
}

/**
 * Options for {@link buildFRCommunesDatabase}.
 */
export interface BuildFRCommunesOptions {
	/**
	 * Directory holding BAN `adresses-<dept>.csv[.gz]` files.
	 *
	 * @defaultValue `$MAILWOMAN_CACHE_ROOT/sources/ban`
	 */
	csvDir?: PathBuilderLike
	/**
	 * Optional list of département codes to read (e.g. `["91", "85", "974"]`).
	 * Omit to read every département file in `csvDir`.
	 */
	depts?: readonly string[]
	/**
	 * Admin WOF database used to detect already-covered communes and resolve parent regions.
	 *
	 * @defaultValue `<data-root>/db/wof/admin-global-priority.db`
	 */
	adminPath?: PathBuilderLike
	/**
	 * Output database path.
	 *
	 * @defaultValue `<data-root>/db/wof/localities-fr-ban.db`
	 */
	out?: PathBuilderLike
	/**
	 * BAN release label recorded in the manifest and metadata.
	 *
	 * @defaultValue today's UTC ISO date
	 */
	release?: string
	/**
	 * Progress callback invoked as each build stage runs.
	 */
	onProgress?: (phase: string, message: string) => void
}

/**
 * Summary returned by {@link buildFRCommunesDatabase}.
 */
export interface BuildFRCommunesResult {
	out: string
	departmentsScanned: number
	communesScanned: number
	coveredByAdmin: number
	inserted: number
	scoped: number
	byCountry: Record<string, number>
}

/**
 * Composes the `layer_manifest` stamped onto `localities-fr-ban.db`.
 *
 * `etalab-2.0` requires attribution only without a share-alike term, so the tier is `shipped`.
 */
export function frCommunesLayerManifest(input: {
	release: string
	departmentsScanned: number
	inserted: number
	now: Date
}): LayerManifest {
	return contributingLayerManifest({
		name: "localities-fr-ban",
		version: input.release,
		tier: LayerTier.Shipped,
		license: FR_BAN_COMMUNES_LICENSE,
		attribution: BAN_ATTRIBUTION,
		source: "Base Adresse Nationale (Etalab / IGN), missing communes extract",
		sourceVintage: `ban ${input.release} (${input.departmentsScanned} départements; ${input.inserted} missing communes)`,
		buildCmd: "mailwoman gazetteer build fr-communes",
		buildSHA: buildSHA(repoRootPath()),
		createdAt: input.now.toISOString(),
		spineKeys: { wofID: "id" },
	})
}

/**
 * Generates the display name and non-primary search aliases for one French commune.
 *
 * The primary entry is the official BAN `nom_commune`.
 * Hyphenated names add a space-separated alias so queries typed without hyphens match
 * the same key, and names opening with a French definite article (`Le`, `La`, `Les`) add
 * the article-stripped form when the stem is at least five characters long.
 */
export function frenchCommuneNameVariants(name: string): string[] {
	const primary = normalizeWhitespace(name)

	if (!primary) return []

	const variants: string[] = [primary]
	const seenKeys = new Set<string>([normalizeLocalityForKey(primary)])

	const add = (candidate: string): void => {
		const cleaned = normalizeWhitespace(candidate)

		if (!cleaned) return

		const key = normalizeLocalityForKey(cleaned)

		if (!key || seenKeys.has(key)) return

		seenKeys.add(key)
		variants.push(cleaned)
	}

	if (primary.includes("-")) {
		add(primary.replaceAll("-", " "))
	}

	const stripped = primary.replace(LEADING_FRENCH_ARTICLE, "")

	if (stripped !== primary && stripped.length >= MIN_ARTICLE_STRIPPED_ALIAS_LENGTH) {
		add(stripped)

		if (stripped.includes("-")) {
			add(stripped.replaceAll("-", " "))
		}
	}

	return variants
}

/**
 * Resolves a BAN commune to its parent WOF `region` id from the loaded admin regions.
 *
 * Metropolitan communes (`FR`) match their département's WOF `region` via `FR_DEPARTEMENTS`.
 * Single-region overseas territories (`GP`, `MQ`, `GF`, `RE`) take that territory's one region.
 *
 * Multi-region overseas territories (`YT`, `PM`, `NC`, `PF`, `WF`) match by commune name first,
 * then by nearest region centroid within {@link OVERSEAS_REGION_MAX_DISTANCE_KM}.
 */
export function matchFrenchAdminRegion(
	commune: Pick<BANCommuneGroup, "codeInsee" | "name" | "country" | "lat" | "lon">,
	regions: readonly FrenchAdminRegion[]
): number | null {
	const inCountry = regions.filter((region) => region.country === commune.country)

	if (!inCountry.length) return null

	if (commune.country === "FR") {
		const deptCode = commune.codeInsee.trim().slice(0, 2).toUpperCase()
		const dept = departementInfo(deptCode)

		if (!dept) return null

		const wanted = normalizeLocalityForKey(dept.name)
		const wantedSpaced = wanted.replaceAll("-", " ")

		for (const region of inCountry) {
			const key = normalizeLocalityForKey(region.name)

			if (key === wanted || key.replaceAll("-", " ") === wantedSpaced) {
				return region.id
			}
		}

		return null
	}

	if (inCountry.length === 1) {
		return inCountry[0]!.id
	}

	const communeKey = normalizeLocalityForKey(commune.name)
	const communeSpaced = communeKey.replaceAll("-", " ")

	for (const region of inCountry) {
		const key = normalizeLocalityForKey(region.name)

		if (key === communeKey || key.replaceAll("-", " ") === communeSpaced) {
			return region.id
		}
	}

	let nearest: { id: number; km: number } | null = null

	for (const region of inCountry) {
		if (region.lat === 0 && region.lon === 0) continue

		const km = haversine(commune.lat, commune.lon, region.lat, region.lon)

		if (km <= OVERSEAS_REGION_MAX_DISTANCE_KM && (!nearest || km < nearest.km)) {
			nearest = { id: region.id, km }
		}
	}

	return nearest?.id ?? null
}

/**
 * Discovers BAN département CSV files in `csvDir`, preferring uncompressed `.csv`
 * over `.csv.gz` and skipping national aggregate files.
 */
async function discoverBANFiles(csvDir: string, depts: readonly string[] | undefined): Promise<Map<string, string>> {
	const byDept = new Map<string, string>()
	const wanted = depts?.length ? new Set(depts.map((dept) => dept.trim().toLowerCase())) : null

	for (const name of await Globerator.from("*", { cwd: csvDir, absolute: false }).toSorted()) {
		const match = /^adresses-(.+?)\.csv(\.gz)?$/u.exec(name)

		if (!match) continue

		const dept = match[1]!

		if (dept === "merged" || dept === "france") continue

		if (wanted && !wanted.has(dept.toLowerCase())) continue

		const filePath = resolvePath(csvDir, name)
		const existing = byDept.get(dept)

		if (!existing || (existing.endsWith(".gz") && !name.endsWith(".gz"))) {
			byDept.set(dept, filePath)
		}
	}

	return byDept
}

interface AdminCoverageIndex {
	byCountryKey: Map<string, Array<{ lat: number; lon: number }>>
	regions: FrenchAdminRegion[]
	countryIDByCode: Map<string, number>
}

/**
 * Loads current locality-group points, region rows, and country rows for all
 * INSEE jurisdictions from the admin WOF database.
 */
function loadFrenchAdminIndex(admin: DatabaseClient<WOFDatabase>): AdminCoverageIndex {
	const countryList = INSEE_COUNTRIES.map((code) => `'${code}'`).join(", ")

	const localityTypes = (PLACETYPE_FILTER_GROUPS["locality"] ?? ["locality", "borough", "localadmin"])
		.map((pt) => `'${pt}'`)
		.join(", ")

	const byCountryKey = new Map<string, Array<{ lat: number; lon: number }>>()

	const addPoint = (country: string, name: string, lat: number, lon: number): void => {
		const key = normalizeLocalityForKey(name)

		if (!key) return

		const composite = `${country}\0${key}`
		let list = byCountryKey.get(composite)

		if (!list) {
			list = []
			byCountryKey.set(composite, list)
		}

		list.push({ lat, lon })
	}

	for (const row of admin
		.prepare(
			`SELECT country, name, latitude, longitude
			 FROM spr
			 WHERE country IN (${countryList})
			   AND placetype IN (${localityTypes})
			   AND is_current != 0 AND is_deprecated = 0`
		)
		.iterate()) {
		addPoint(String(row.country), String(row.name ?? ""), Number(row.latitude), Number(row.longitude))
	}

	for (const row of admin
		.prepare(
			`SELECT s.country AS country, n.name AS name, s.latitude AS latitude, s.longitude AS longitude
			 FROM names n
			 JOIN spr s ON s.id = n.id
			 WHERE s.country IN (${countryList})
			   AND s.placetype IN (${localityTypes})
			   AND s.is_current != 0 AND s.is_deprecated = 0`
		)
		.iterate()) {
		addPoint(String(row.country), String(row.name ?? ""), Number(row.latitude), Number(row.longitude))
	}

	const regions: FrenchAdminRegion[] = []

	for (const row of admin
		.prepare(
			`SELECT id, name, country, latitude, longitude
			 FROM spr
			 WHERE country IN (${countryList})
			   AND placetype = 'region'
			   AND is_current != 0 AND is_deprecated = 0`
		)
		.iterate()) {
		regions.push({
			id: Number(row.id),
			name: String(row.name ?? ""),
			country: String(row.country),
			lat: Number(row.latitude),
			lon: Number(row.longitude),
		})
	}

	const countryIDByCode = new Map<string, number>()

	for (const row of admin
		.prepare(
			`SELECT id, country
			 FROM spr
			 WHERE country IN (${countryList})
			   AND placetype = 'country'
			   AND is_current != 0 AND is_deprecated = 0`
		)
		.iterate()) {
		const code = String(row.country)

		if (!countryIDByCode.has(code)) {
			countryIDByCode.set(code, Number(row.id))
		}
	}

	return { byCountryKey, regions, countryIDByCode }
}

/**
 * Reports whether `adminIndex` already holds a current locality-group record matching `commune`
 * by `(country, normalizeLocalityForKey(name))` within {@link FR_BAN_ADMIN_COVERAGE_RADIUS_KM}.
 */
function isCoveredByAdmin(
	commune: Pick<BANCommuneGroup, "country" | "name" | "lat" | "lon">,
	byCountryKey: ReadonlyMap<string, ReadonlyArray<{ lat: number; lon: number }>>
): boolean {
	const key = normalizeLocalityForKey(commune.name)

	if (!key) return true

	const points = byCountryKey.get(`${commune.country}\0${key}`)

	if (!points?.length) return false

	return points.some(
		(point) => haversine(commune.lat, commune.lon, point.lat, point.lon) <= FR_BAN_ADMIN_COVERAGE_RADIUS_KM
	)
}

/**
 * Streams one or more BAN département CSV files and aggregates address points by
 * `code_insee`, skipping municipal arrondissements (`Paris 3e Arrondissement`, etc.)
 * whose parent city is already a single WOF locality.
 */
async function aggregateBANCommunes(
	files: ReadonlyMap<string, string>,
	onProgress: (phase: string, message: string) => void
): Promise<BANCommuneGroup[]> {
	const accum = new Map<
		string,
		{
			codeInsee: string
			country: string
			nameCounts: Map<string, number>
			lats: number[]
			lons: number[]
		}
	>()

	const deptList = [...files.keys()].toSorted()

	for (const [index, dept] of deptList.entries()) {
		const csvPath = files.get(dept)!

		for await (const rec of extractBANAddrPoints(csvPath)) {
			const codeInsee = rec.codeInsee?.trim().toUpperCase()
			const city = rec.city ? normalizeWhitespace(rec.city) : ""

			if (!codeInsee || !city) continue

			if (arrondissementCity(city) != null) continue

			if (rec.lat === 0 && rec.lon === 0) continue

			let entry = accum.get(codeInsee)

			if (!entry) {
				entry = {
					codeInsee,
					country: countryOfInseeCode(codeInsee),
					nameCounts: new Map(),
					lats: [],
					lons: [],
				}

				accum.set(codeInsee, entry)
			}

			entry.nameCounts.set(city, (entry.nameCounts.get(city) ?? 0) + 1)
			entry.lats.push(rec.lat)
			entry.lons.push(rec.lon)
		}

		if ((index + 1) % 20 === 0 || index === deptList.length - 1) {
			onProgress(
				"scan",
				`${index + 1}/${deptList.length} départements scanned (${accum.size.toLocaleString()} communes)`
			)
		}
	}

	const groups: BANCommuneGroup[] = []

	for (const entry of accum.values()) {
		let bestName = ""
		let bestCount = -1

		for (const [candidate, count] of entry.nameCounts) {
			if (count > bestCount || (count === bestCount && candidate < bestName)) {
				bestName = candidate
				bestCount = count
			}
		}

		const sortedLats = [...entry.lats].toSorted((a, b) => a - b)
		const sortedLons = [...entry.lons].toSorted((a, b) => a - b)

		if (!sortedLats.length || !sortedLons.length) continue

		groups.push({
			codeInsee: entry.codeInsee,
			name: bestName,
			country: entry.country,
			points: sortedLats.length,
			lat: median(sortedLats) ?? sortedLats[0]!,
			lon: median(sortedLons) ?? sortedLons[0]!,
			minLat: percentile(sortedLats, 5) ?? sortedLats[0]!,
			minLon: percentile(sortedLons, 5) ?? sortedLons[0]!,
			maxLat: percentile(sortedLats, 95) ?? sortedLats.at(-1)!,
			maxLon: percentile(sortedLons, 95) ?? sortedLons.at(-1)!,
		})
	}

	return groups.toSorted((a, b) => (a.codeInsee < b.codeInsee ? -1 : a.codeInsee > b.codeInsee ? 1 : 0))
}

/**
 * Builds the sealed French BAN missing-communes locality database (`localities-fr-ban.db`).
 *
 * Lazy-imported by the CLI command to keep optional SQLite/resolver peers off `--help`.
 */
export async function buildFRCommunesDatabase(opts: BuildFRCommunesOptions = {}): Promise<BuildFRCommunesResult> {
	const progress = opts.onProgress ?? (() => {})

	const {
		unifiedSchema: { createUnifiedIndexes, createUnifiedSchema },
		resolverWofSqlite: { buildPlaceSearchFTS },
	} = await allKeyed({
		unifiedSchema: import("@mailwoman/resolver-wof-sqlite/schema/unified"),
		resolverWofSqlite: import("@mailwoman/resolver-wof-sqlite"),
	})

	const csvDir = resolvePath(opts.csvDir ?? currentSourcePath("ban"))

	if (!(await pathExists(csvDir))) {
		throw new Error(`BAN CSV directory not found: ${csvDir}`)
	}

	const adminPath = resolvePath(opts.adminPath ?? wofDatabasePath(DEFAULT_ADMIN_DB))
	const outPath = resolvePath(opts.out ?? wofDatabasePath("localities-fr-ban.db"))
	const tmpPath = `${outPath}.tmp-${process.pid}`
	const now = new Date()
	const release = opts.release ?? isoDate(now)

	const files = await discoverBANFiles(csvDir, opts.depts)

	if (!files.size) {
		throw new Error(`no BAN département CSV dumps found in ${csvDir}`)
	}

	progress("admin", `reading WOF coverage and regions from ${adminPath}`)

	let adminIndex: AdminCoverageIndex

	{
		using admin = new DatabaseClient<WOFDatabase>(adminPath, { readOnly: true })
		adminIndex = loadFrenchAdminIndex(admin)
	}

	progress("scan", `aggregating BAN communes from ${files.size} département file(s) in ${csvDir}`)
	const communes = await aggregateBANCommunes(files, progress)

	const missing = communes.filter((commune) => !isCoveredByAdmin(commune, adminIndex.byCountryKey))
	const coveredByAdmin = communes.length - missing.length

	progress(
		"filter",
		`${missing.length.toLocaleString()} missing communes (${coveredByAdmin.toLocaleString()} already covered by admin WOF)`
	)

	await makeDirectories(dirname(outPath))
	await removePathIfPresent(tmpPath)

	let inserted = 0
	let scoped = 0
	const byCountry: Record<string, number> = {}

	try {
		{
			using db = new DatabaseClient<WOFDatabase & DatabaseMetaDatabase>(tmpPath)
			applyBulkWritePragmas(db)
			await createUnifiedSchema(db)
			await createDatabaseMetaTable(db)

			await writeMetaRows(db, [
				["source", "Base Adresse Nationale (Etalab / IGN), missing communes extract"],
				["license", FR_BAN_COMMUNES_LICENSE],
				["attribution", BAN_ATTRIBUTION],
				["source_release", release],
				["departments_scanned", String(files.size)],
				["communes_scanned", String(communes.length)],
				["coverage_radius_km", String(FR_BAN_ADMIN_COVERAGE_RADIUS_KM)],
				["grouping", "code_insee; centroid = median point, bbox = p5–p95"],
			])

			const sprInsert = db.prepare(
				`INSERT OR REPLACE INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified) VALUES (?, ?, ?, 'locality', ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
			)

			const namesInsert = db.prepare(
				`INSERT INTO names (id, name, placetype, country, language, official, lastmodified) VALUES (?, ?, 'locality', ?, 'fra', ?, 0)`
			)

			const ancestorInsert = db.prepare(
				`INSERT INTO ancestors (id, ancestor_id, ancestor_placetype, lastmodified) VALUES (?, ?, ?, 0)`
			)

			db.exec("BEGIN")

			for (const commune of missing) {
				const id = frBANCommuneID(commune.codeInsee)
				const regionID = matchFrenchAdminRegion(commune, adminIndex.regions)
				const countryID = adminIndex.countryIDByCode.get(commune.country) ?? null

				sprInsert.run(
					id,
					regionID ?? countryID ?? -1,
					commune.name,
					commune.country,
					commune.lat,
					commune.lon,
					commune.minLat,
					commune.minLon,
					commune.maxLat,
					commune.maxLon
				)

				for (const [index, variant] of frenchCommuneNameVariants(commune.name).entries()) {
					namesInsert.run(id, variant, commune.country, index === 0 ? 1 : 0)
				}

				if (typeof regionID === "number") {
					ancestorInsert.run(id, regionID, "region")

					scoped++
				}

				if (typeof countryID === "number") {
					ancestorInsert.run(id, countryID, "country")
				}

				byCountry[commune.country] = (byCountry[commune.country] ?? 0) + 1

				inserted++
			}

			db.exec("COMMIT")
			await createUnifiedIndexes(db)
			buildPlaceSearchFTS(db, { drop: true })
			db.exec("ANALYZE")
		}

		await stampLayerManifest(
			tmpPath,
			frCommunesLayerManifest({ release, departmentsScanned: files.size, inserted, now })
		)

		await sealDatabase(tmpPath)
		await swapDatabaseIntoPlace(tmpPath, outPath)
	} catch (error) {
		await removePathIfPresent(tmpPath)

		throw error
	}

	return {
		out: outPath,
		departmentsScanned: files.size,
		communesScanned: communes.length,
		coveredByAdmin,
		inserted,
		scoped,
		byCountry,
	}
}
