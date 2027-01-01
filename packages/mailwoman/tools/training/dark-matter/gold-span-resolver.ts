// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Universal gold-span geographic resolver for dark-matter sidecar builds.
 *
 * Resolves labeled `(postcode, district, locality, subregion, region)` spans from corpus
 * parquets against WOF `candidate.db`, GeoNames postal tables, and national address DB postcode
 * and locality centroids without requiring upstream surrogate IDs or country-specific branching.
 *
 * Rows under `admin-span-only-legal` provenance resolve strictly through WOF admin centroids
 * and never consult national address DBs or restricted publisher coordinate files.
 */

import { CoordinateProvenance } from "@mailwoman/corpus/registers"
import { sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { composeCandidateKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"
import { TSVSpliterator } from "spliterator"

import {
	type AddressRegionArtifacts,
	parseWGS84Coords,
	readAddressIndex,
	resolveVolumePath,
} from "#tools/training/dark-matter/registers"
import {
	cleanPostcode,
	DISTRICT_PLACETYPES,
	type GoldSpanFields,
	LOCALITY_PLACETYPES,
	lookupNameVariants,
	normalizeLookupPostcode,
	pickBestWOFCandidate,
	postcodeLookupKeys,
	REGION_PLACETYPES,
	SUBREGION_PLACETYPES,
	type WOFCandidateRow,
} from "#tools/training/dark-matter/span-extract"

/**
 * Maximum entries retained in each in-memory lookup cache before eviction.
 */
const MAX_CACHE_ENTRIES = 500_000

/**
 * Maximum rows inspected per undisambiguated WOF `candidate` query.
 */
const MAX_WOF_SCAN_ROWS = 256

/**
 * Minimum tab-separated columns required in a GeoNames postal dump row (indexes 0..10 include lat and lon).
 */
const GEONAMES_POSTAL_MIN_COLUMNS = 11

/**
 * Maximum GeoNames postal country files eagerly warmed during resolver open (for small test fixtures).
 */
const MAX_EAGER_GEONAMES_FILES = 16

/**
 * Granularity stage at which {@link GoldSpanResolver.resolve} matched a coordinate centroid.
 */
export type GoldSpanMatchLevel =
	| "postcode-wof"
	| "postcode-geonames"
	| "postcode-address-db"
	| "district-wof"
	| "locality-wof"
	| "locality-address-db"
	| "subregion-wof"
	| "region-wof"

/**
 * One resolved coordinate centroid returned by {@link GoldSpanResolver.resolve}.
 */
export interface GoldSpanResolution {
	readonly lat: number
	readonly lon: number
	readonly population: number | null
	readonly level: GoldSpanMatchLevel
}

/**
 * Filesystem inputs for {@link openGoldSpanResolver}.
 */
export interface GoldSpanResolverOptions {
	readonly candidateDBPath?: PathBuilderLike | null
	readonly addressesDir?: PathBuilderLike | null
	readonly geonamesPostalDir?: PathBuilderLike | null
}

/**
 * Reusable, disposable geographic centroid resolver for labeled corpus spans.
 */
export interface GoldSpanResolver extends Disposable {
	readonly resolve: (fields: GoldSpanFields, provenance: CoordinateProvenance) => GoldSpanResolution | null
	readonly sourcesUsed: () => readonly string[]
}

interface CentroidPoint {
	readonly lat: number
	readonly lon: number
}

interface CountryAddressCentroids {
	readonly postcodes: Map<string, CentroidPoint>
	readonly localities: Map<string, CentroidPoint>
}

function loadLookupDBScopeCentroids(
	dbPath: string,
	postcodes: Map<string, CentroidPoint>,
	localities: Map<string, CentroidPoint>
): boolean {
	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })
	let loaded = false

	if (sqliteHasTable(db, "street_postcode")) {
		loaded = true

		const stmt = db.prepare(
			"SELECT scope, SUM(lat * points) / SUM(points) AS lat, SUM(lon * points) / SUM(points) AS lon FROM street_postcode GROUP BY scope"
		)

		for (const row of stmt.iterate() as Iterable<{ scope: string; lat: number; lon: number }>) {
			const coords = parseWGS84Coords(row.lat, row.lon)

			if (!coords) continue

			const rawScope = String(row.scope).toLowerCase()

			if (rawScope && !postcodes.has(rawScope)) {
				postcodes.set(rawScope, coords)
			}

			const norm = normalizeLookupPostcode(rawScope)

			if (norm && !postcodes.has(norm)) {
				postcodes.set(norm, coords)
			}
		}
	}

	if (sqliteHasTable(db, "street_locality")) {
		loaded = true

		const stmt = db.prepare(
			"SELECT scope, SUM(lat * points) / SUM(points) AS lat, SUM(lon * points) / SUM(points) AS lon FROM street_locality GROUP BY scope"
		)

		for (const row of stmt.iterate() as Iterable<{ scope: string; lat: number; lon: number }>) {
			const coords = parseWGS84Coords(row.lat, row.lon)

			if (!coords) continue

			const scope = String(row.scope)

			if (scope && !localities.has(scope)) {
				localities.set(scope, coords)
			}
		}
	}

	return loaded
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
	if (map.size >= MAX_CACHE_ENTRIES) {
		map.clear()
	}

	map.set(key, value)
}

function sqliteHasTable(db: DatabaseClient<Record<string, never>>, table: string): boolean {
	const row = db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as
		| { found?: number }
		| undefined

	return row?.found === 1
}

function loadDetailDBPostcodeCentroids(dbPath: string, out: Map<string, CentroidPoint>): void {
	using db = new DatabaseClient<Record<string, never>>(dbPath, { readOnly: true })

	if (!sqliteHasTable(db, "address")) return

	const cols = (db.prepare("PRAGMA table_info(address)").all() as Array<{ name: string }>).map((c) => c.name)
	const postcodeCol = cols.find((name) => ["postcode", "postal_code"].includes(name))
	const latCol = cols.find((name) => ["lat", "latitude"].includes(name))
	const lonCol = cols.find((name) => ["lon", "longitude"].includes(name))

	if (!postcodeCol || !latCol || !lonCol) return

	const stmt = db.prepare(
		`SELECT ${postcodeCol} AS postcode, AVG(${latCol}) AS lat, AVG(${lonCol}) AS lon FROM address WHERE ${postcodeCol} IS NOT NULL AND ${postcodeCol} <> '' AND ${latCol} IS NOT NULL AND ${lonCol} IS NOT NULL GROUP BY ${postcodeCol}`
	)

	for (const row of stmt.iterate() as Iterable<{ postcode: string; lat: number; lon: number }>) {
		const coords = parseWGS84Coords(row.lat, row.lon)

		if (!coords) continue

		const norm = normalizeLookupPostcode(String(row.postcode))

		if (norm && !out.has(norm)) {
			out.set(norm, coords)
		}
	}
}

/**
 * Opens a bounded, disposable {@link GoldSpanResolver} backed by WOF `candidate.db`,
 * GeoNames postal tables, and national address DBs discovered from `<addressesDir>/index.json`.
 */
export async function openGoldSpanResolver(options: GoldSpanResolverOptions): Promise<GoldSpanResolver> {
	const sourcesUsed = new Set<string>()
	let candidateDB: DatabaseClient<Record<string, never>> | null = null
	const countryCodeToID = new Map<string, number>()
	const placetypeIDToName = new Map<number, string>()
	let foldKey: (input: string) => string = (input) => normalizeLocalityForKey(input)

	let wofByKeyCountryStmt: ReturnType<DatabaseClient<Record<string, never>>["prepare"]> | null = null
	let wofByKeyCountryRegionStmt: ReturnType<DatabaseClient<Record<string, never>>["prepare"]> | null = null

	if (options.candidateDBPath != null) {
		const candidatePath = resolveVolumePath(options.candidateDBPath.toString())

		if (await pathExists(candidatePath)) {
			const db = new DatabaseClient<Record<string, never>>(candidatePath, { readOnly: true })

			if (
				sqliteHasTable(db, "candidate") &&
				sqliteHasTable(db, "country_codes") &&
				sqliteHasTable(db, "placetype_codes")
			) {
				candidateDB = db
				sourcesUsed.add(`wof-gold-span:${candidatePath}`)

				for (const row of db.prepare("SELECT id, code FROM country_codes").all() as Array<{
					id: number
					code: string
				}>) {
					countryCodeToID.set(String(row.code).toUpperCase(), Number(row.id))
				}

				for (const row of db.prepare("SELECT id, placetype FROM placetype_codes").all() as Array<{
					id: number
					placetype: string
				}>) {
					placetypeIDToName.set(Number(row.id), String(row.placetype))
				}

				if (sqliteHasTable(db, "candidate_key_fold")) {
					const folds = (db.prepare("SELECT fold FROM candidate_key_fold").all() as Array<{ fold: string }>).map((r) =>
						String(r.fold)
					)

					const applyFold = composeCandidateKeyFold(folds)

					foldKey = (input: string) => applyFold(normalizeLocalityForKey(input))
				}

				wofByKeyCountryStmt = db.prepare(
					`SELECT region_id, placetype_id, latitude, longitude, population, is_primary, neg_rank
					 FROM candidate
					 WHERE name_key = ? AND country_id = ? AND latitude IS NOT NULL AND longitude IS NOT NULL
					 LIMIT ${MAX_WOF_SCAN_ROWS}`
				)

				wofByKeyCountryRegionStmt = db.prepare(
					`SELECT region_id, placetype_id, latitude, longitude, population, is_primary, neg_rank
					 FROM candidate
					 WHERE name_key = ? AND country_id = ? AND region_id = ? AND latitude IS NOT NULL AND longitude IS NOT NULL
					 LIMIT 32`
				)
			} else {
				db[Symbol.dispose]()
			}
		}
	}

	const addressIndex: Map<string, readonly AddressRegionArtifacts[]> =
		options.addressesDir != null
			? await readAddressIndex(resolveVolumePath(options.addressesDir.toString()))
			: new Map()

	const geonamesPostalDir =
		options.geonamesPostalDir != null ? resolveVolumePath(options.geonamesPostalDir.toString()) : null

	const geonamesPostalExists = geonamesPostalDir != null && (await pathExists(geonamesPostalDir))

	const geonamesPostalByCountry = new Map<string, Map<string, CentroidPoint>>()
	const geonamesPostalPendingFiles = new Map<string, string>()

	if (geonamesPostalExists && geonamesPostalDir != null) {
		const matches = await sortedGlob(geonamesPostalDir, "[A-Z][A-Z].txt")

		for (const filePath of matches) {
			const base = filePath.split("/").pop() ?? ""
			const code = base.slice(0, 2).toUpperCase()

			geonamesPostalPendingFiles.set(code, filePath)
		}
	}

	// Aggregate national address scope centroids lazily once per country.
	// Multi-region countries then resolve in O(1) memory without per-row SQLite scans.
	const addressCentroidsByCountry = new Map<string, CountryAddressCentroids>()

	const wofCache = new Map<string, readonly WOFCandidateRow[]>()
	const wofRegionCache = new Map<string, readonly WOFCandidateRow[]>()
	const postcodeCache = new Map<string, GoldSpanResolution | null>()
	const resolutionCache = new Map<string, GoldSpanResolution | null>()

	const parseWOFRows = (rows: readonly Record<string, unknown>[]): WOFCandidateRow[] => {
		const out: WOFCandidateRow[] = []

		for (const row of rows) {
			const coords = parseWGS84Coords(row.latitude, row.longitude)

			if (!coords) continue

			const placetype = placetypeIDToName.get(Number(row.placetype_id))

			if (!placetype) continue

			const pop = row.population == null ? null : Number(row.population)
			const negRank = Number(row.neg_rank)

			out.push({
				regionID: Number(row.region_id),
				placetype,
				lat: coords.lat,
				lon: coords.lon,
				population: pop != null && Number.isFinite(pop) ? pop : null,
				isPrimary: Number(row.is_primary ?? 0) === 1,
				negRank: Number.isFinite(negRank) ? negRank : 0,
			})
		}

		return out
	}

	const queryWOF = (country: string, rawKey: string): readonly WOFCandidateRow[] => {
		if (!wofByKeyCountryStmt) return []

		const countryID = countryCodeToID.get(country)

		if (countryID == null) return []

		const folded = foldKey(rawKey)

		if (!folded) return []

		const cacheKey = `${country}\0${folded}`
		const cached = wofCache.get(cacheKey)

		if (cached != null) return cached

		let parsed = parseWOFRows(wofByKeyCountryStmt.all(folded, countryID))

		if (!parsed.length && rawKey.includes("臺")) {
			const altFolded = foldKey(rawKey.replaceAll("臺", "台"))

			if (altFolded && altFolded !== folded) {
				parsed = parseWOFRows(wofByKeyCountryStmt.all(altFolded, countryID))
			}
		}

		setBounded(wofCache, cacheKey, parsed)

		return parsed
	}

	const queryWOFInRegion = (country: string, rawKey: string, regionID: number): readonly WOFCandidateRow[] => {
		if (!wofByKeyCountryRegionStmt) return []

		const countryID = countryCodeToID.get(country)

		if (countryID == null) return []

		const folded = foldKey(rawKey)

		if (!folded) return []

		const cacheKey = `${country}\0${regionID}\0${folded}`
		const cached = wofRegionCache.get(cacheKey)

		if (cached != null) return cached

		const parsed = parseWOFRows(wofByKeyCountryRegionStmt.all(folded, countryID, regionID))

		setBounded(wofRegionCache, cacheKey, parsed)

		return parsed
	}

	const loadedGeonamesCountries = new Set<string>()

	const warmGeonamesPostalCountry = async (country: string): Promise<void> => {
		if (loadedGeonamesCountries.has(country)) return

		loadedGeonamesCountries.add(country)
		const filePath = geonamesPostalPendingFiles.get(country)

		if (!filePath) return

		const sums = new Map<string, { lat: number; lon: number; count: number }>()

		for await (const parts of TSVSpliterator.fromAsync(filePath, {
			header: false,
			enableQuoteHandling: false,
		}) as AsyncIterable<string[]>) {
			if (parts.length < GEONAMES_POSTAL_MIN_COLUMNS) continue

			const postalRaw = parts[1]
			const coords = parseWGS84Coords(parts[9], parts[10])

			if (!postalRaw || !coords) continue

			const norm = normalizeLookupPostcode(postalRaw)

			if (!norm) continue

			const prev = sums.get(norm)

			if (prev) {
				prev.lat += coords.lat
				prev.lon += coords.lon
				prev.count += 1
			} else {
				sums.set(norm, { lat: coords.lat, lon: coords.lon, count: 1 })
			}
		}

		const out = new Map<string, CentroidPoint>()

		for (const [code, acc] of sums.entries()) {
			out.set(code, { lat: acc.lat / acc.count, lon: acc.lon / acc.count })
		}

		geonamesPostalByCountry.set(country, out)
		sourcesUsed.add(`geonames-postal:${filePath}`)
	}

	const getCountryAddressCentroids = (country: string): CountryAddressCentroids => {
		const existing = addressCentroidsByCountry.get(country)

		if (existing != null) return existing

		const postcodes = new Map<string, CentroidPoint>()
		const localities = new Map<string, CentroidPoint>()
		const regions = addressIndex.get(country) ?? []

		for (const region of regions) {
			if (region.lookupPath != null) {
				if (loadLookupDBScopeCentroids(region.lookupPath, postcodes, localities)) {
					sourcesUsed.add(`address-lookup:${region.lookupPath}`)
				}

				continue
			}

			// Scan `detail.db` only when `lookup.db` is absent (such as minimal fixtures).
			if (region.detailPath != null) {
				loadDetailDBPostcodeCentroids(region.detailPath, postcodes)
				sourcesUsed.add(`address-detail-postcode:${region.detailPath}`)
			}
		}

		const centroids: CountryAddressCentroids = { postcodes, localities }

		addressCentroidsByCountry.set(country, centroids)

		return centroids
	}

	const resolvePostcodeUncached = (country: string, rawPostcode: string): GoldSpanResolution | null => {
		const keys = postcodeLookupKeys(rawPostcode)

		if (!keys.length) return null

		for (const key of keys) {
			const hits = queryWOF(country, key)
			const postalHit = hits.find((row) => row.placetype === "postalcode")

			if (postalHit) {
				return {
					lat: postalHit.lat,
					lon: postalHit.lon,
					population: postalHit.population,
					level: "postcode-wof",
				}
			}
		}

		const gnCountry = geonamesPostalByCountry.get(country)

		if (gnCountry) {
			for (const key of keys) {
				const gnHit = gnCountry.get(normalizeLookupPostcode(key))

				if (gnHit) {
					return { lat: gnHit.lat, lon: gnHit.lon, population: null, level: "postcode-geonames" }
				}
			}
		}

		const { postcodes } = getCountryAddressCentroids(country)

		if (postcodes.size) {
			const cleanedLower = cleanPostcode(rawPostcode).toLowerCase()
			const candidates = [cleanedLower, ...keys.flatMap((key) => [key.toLowerCase(), normalizeLookupPostcode(key)])]

			for (const scope of candidates) {
				if (!scope) continue

				const hit = postcodes.get(scope)

				if (hit) {
					return { lat: hit.lat, lon: hit.lon, population: null, level: "postcode-address-db" }
				}
			}
		}

		return null
	}

	const resolvePostcode = (country: string, rawPostcode: string): GoldSpanResolution | null => {
		const cacheKey = `${country}\0${rawPostcode}`

		if (postcodeCache.has(cacheKey)) {
			return postcodeCache.get(cacheKey) ?? null
		}

		const hit = resolvePostcodeUncached(country, rawPostcode)

		setBounded(postcodeCache, cacheKey, hit)

		return hit
	}

	const resolveAddressDBLocality = (country: string, candidates: readonly string[]): GoldSpanResolution | null => {
		const { localities } = getCountryAddressCentroids(country)

		if (!localities.size) return null

		for (const rawName of candidates) {
			const folded = foldKey(rawName)

			if (!folded) continue

			const hit = localities.get(folded)

			if (hit) {
				return { lat: hit.lat, lon: hit.lon, population: null, level: "locality-address-db" }
			}
		}

		return null
	}

	const queryWOFBest = (
		country: string,
		rawName: string,
		allowedPlacetypes: ReadonlySet<string>,
		mode: "district" | "locality" | "subregion" | "region",
		regionIDs: ReadonlySet<number> | null
	): WOFCandidateRow | null => {
		const hasRegionIDs = Boolean(regionIDs?.size)

		for (const variant of lookupNameVariants(rawName)) {
			const candidates = hasRegionIDs
				? [...regionIDs!].flatMap((regionID) => queryWOFInRegion(country, variant, regionID))
				: queryWOF(country, variant)

			const hit = pickBestWOFCandidate(candidates, allowedPlacetypes, mode, hasRegionIDs ? regionIDs : null)

			if (hit) return hit
		}

		return null
	}

	const resolveRegionIDs = (
		country: string,
		rawRegion: string
	): { readonly regionIDs: Set<number>; readonly bestRegion: WOFCandidateRow | null } => {
		const regionIDs = new Set<number>()
		const allRows: WOFCandidateRow[] = []

		for (const variant of lookupNameVariants(rawRegion)) {
			allRows.push(...queryWOF(country, variant))
		}

		const regionRows = allRows.filter((row) => REGION_PLACETYPES.has(row.placetype) && row.regionID > 0)

		for (const row of regionRows) {
			regionIDs.add(row.regionID)
		}

		const bestRegion =
			pickBestWOFCandidate(regionRows, REGION_PLACETYPES, "region", null) ??
			pickBestWOFCandidate(allRows, LOCALITY_PLACETYPES, "region", null)

		if (!regionIDs.size && bestRegion != null && bestRegion.regionID > 0) {
			regionIDs.add(bestRegion.regionID)
		}

		return { regionIDs, bestRegion }
	}

	const resolveUncached = (fields: GoldSpanFields, provenance: CoordinateProvenance): GoldSpanResolution | null => {
		if (provenance === CoordinateProvenance.SyntheticNoCoords) return null

		const country = fields.country.toUpperCase()

		if (!country || country === "ZZ") return null

		const allowPostcodeAndAddressDB = provenance !== CoordinateProvenance.AdminSpanOnlyLegal

		if (allowPostcodeAndAddressDB && fields.postcode) {
			const postalHit = resolvePostcode(country, fields.postcode)

			if (postalHit) return postalHit
		}

		const regionInfo = fields.region ? resolveRegionIDs(country, fields.region) : null
		const regionIDs = regionInfo?.regionIDs.size ? regionInfo.regionIDs : null

		if (fields.district) {
			let districtRegions = regionIDs

			if (!districtRegions && fields.locality) {
				const locHit = queryWOFBest(country, fields.locality, LOCALITY_PLACETYPES, "locality", null)

				if (locHit != null && locHit.regionID > 0) {
					districtRegions = new Set([locHit.regionID])
				}
			}

			const districtHit = queryWOFBest(country, fields.district, DISTRICT_PLACETYPES, "district", districtRegions)

			if (districtHit) {
				return {
					lat: districtHit.lat,
					lon: districtHit.lon,
					population: districtHit.population,
					level: "district-wof",
				}
			}
		}

		if (fields.locality) {
			const localityHit = queryWOFBest(country, fields.locality, LOCALITY_PLACETYPES, "locality", regionIDs)

			if (localityHit) {
				return {
					lat: localityHit.lat,
					lon: localityHit.lon,
					population: localityHit.population,
					level: "locality-wof",
				}
			}

			if (allowPostcodeAndAddressDB) {
				const candidates = fields.region ? [`${fields.region}${fields.locality}`, fields.locality] : [fields.locality]
				const addrLocalityHit = resolveAddressDBLocality(country, candidates)

				if (addrLocalityHit) return addrLocalityHit
			}
		}

		if (fields.subregion) {
			const subregionHit = queryWOFBest(country, fields.subregion, SUBREGION_PLACETYPES, "subregion", regionIDs)

			if (subregionHit) {
				return {
					lat: subregionHit.lat,
					lon: subregionHit.lon,
					population: subregionHit.population,
					level: "subregion-wof",
				}
			}
		}

		if (regionInfo?.bestRegion) {
			return {
				lat: regionInfo.bestRegion.lat,
				lon: regionInfo.bestRegion.lon,
				population: regionInfo.bestRegion.population,
				level: "region-wof",
			}
		}

		return null
	}

	// Small GeoNames postal directories (such as test fixtures) warm eagerly at open time.
	if (geonamesPostalPendingFiles.size && geonamesPostalPendingFiles.size <= MAX_EAGER_GEONAMES_FILES) {
		for (const code of geonamesPostalPendingFiles.keys()) {
			await warmGeonamesPostalCountry(code)
		}
	}

	const resolver: GoldSpanResolver & { warmGeonamesPostalCountries: (countries: Iterable<string>) => Promise<void> } = {
		resolve(fields: GoldSpanFields, provenance: CoordinateProvenance): GoldSpanResolution | null {
			const cacheKey = `${provenance}\0${fields.country.toUpperCase()}\0${fields.postcode ?? ""}\0${fields.district ?? ""}\0${fields.locality ?? ""}\0${fields.subregion ?? ""}\0${fields.region ?? ""}`

			if (resolutionCache.has(cacheKey)) {
				return resolutionCache.get(cacheKey) ?? null
			}

			const hit = resolveUncached(fields, provenance)

			setBounded(resolutionCache, cacheKey, hit)

			return hit
		},
		sourcesUsed(): readonly string[] {
			return [...sourcesUsed]
		},
		async warmGeonamesPostalCountries(countries: Iterable<string>): Promise<void> {
			for (const rawCode of countries) {
				const code = rawCode.toUpperCase()

				if (geonamesPostalPendingFiles.has(code)) {
					await warmGeonamesPostalCountry(code)
				}
			}
		},
		[Symbol.dispose](): void {
			candidateDB?.[Symbol.dispose]()
			addressCentroidsByCountry.clear()
		},
	}

	return resolver
}

/**
 * Warms GeoNames postal centroid tables for the listed countries when the resolver supports it.
 */
export async function warmGoldSpanGeonamesPostal(
	resolver: GoldSpanResolver,
	countries: Iterable<string>
): Promise<void> {
	const warmable = resolver as GoldSpanResolver & {
		warmGeonamesPostalCountries?: (codes: Iterable<string>) => Promise<void>
	}

	await warmable.warmGeonamesPostalCountries?.(countries)
}
