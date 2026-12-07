// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `places.csv` for `hrt`'s `places` layer from Mailwoman's Who's On First data.
 *
 *   Output rows follow `packages/hrt/crates/hrt-profile/src/layers/places.rs`.
 *   Each row stores `wikidata,minzoom,maxzoom,rankmax`.
 *
 *   Countries and `HRT_REGION_COUNTRIES` regions get span-based zooms.
 *   Localities rank by importance, population, and capital status across zooms 2 to 6.
 */

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { replaceFileAtomically, stagingSiblingPath, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { repoRootPathBuilder } from "@mailwoman/core/paths"
import { referentialFromPopulation } from "@mailwoman/core/resolver"
import {
	CAPITAL_LEVEL,
	CapitalIndex,
	type CapitalLevel,
	type CapitalPoint,
} from "@mailwoman/resolver-wof-sqlite/candidate/capitals"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { resolveImportanceForAdmin } from "@mailwoman/resolver-wof-sqlite/schema/importance-source"
import {
	loadImportanceSplit,
	type ImportanceSplit,
	type PlaceImportanceDatabase,
} from "@mailwoman/resolver-wof-sqlite/schema/place-importance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

// country-branch: mirrors hrt-profile REGION_COUNTRIES until hrt exports it.
/**
 * Countries whose states and provinces `hrt`'s `places` layer labels as `kind=region`.
 *
 * Matches `REGION_COUNTRIES` in `packages/hrt/crates/hrt-profile/src/layers/places.rs`.
 */
export const HRT_REGION_COUNTRIES: ReadonlySet<string> = new Set(["US", "CA", "BR", "IN", "CN", "AU"])

/**
 * Population thresholds matching `POPULATION_BREAKS` in `hrt-profile/src/layers/places.rs`
 * up to rank 14 (10,000,000+).
 */
const POPULATION_RANK_BREAKS = [
	0, 200, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000, 5_000_000, 10_000_000,
] as const

const MAX_LOCALITY_RANK = POPULATION_RANK_BREAKS.length

const WIKIDATA_ID_PATTERN = /^Q\d+$/

const MAX_MERCATOR_LATITUDE = 85.05112878

/**
 * Raw longitude span threshold in degrees indicating a bounding box crosses the antimeridian.
 */
const ANTIMERIDIAN_LON_SPAN_DEGREES = 200

/**
 * Maximum latitude span in degrees for an archipelago whose longitude wraps across +/-180 degrees.
 */
const ANTIMERIDIAN_MAX_LAT_SPAN_DEGREES = 20

/**
 * Geographic span and population thresholds separating country label zoom tiers (z1 to z4).
 */
const COUNTRY_ZOOM_THRESHOLDS = {
	continentalMinLatSpan: 20,
	continentalMinPopulation: 15_000_000,
	continentalSpanArea: 350,
	continentalTightMaxZoomArea: 500,
	continentalPopOverride: 120_000_000,
	continentalPopOverrideArea: 80,
	largeSpanArea: 35,
	largeTightMaxZoomArea: 70,
	largePopulation: 25_000_000,
	largePopulationMinArea: 12,
	mediumSpanArea: 4,
	mediumPopulation: 4_000_000,
	mediumEncyclopedic: 0.78,
} as const

/**
 * Geographic span and population thresholds for promoting regions to z3 to z7.
 */
const REGION_ZOOM_THRESHOLDS = {
	largeSpanArea: 20,
	largePopulation: 10_000_000,
} as const

/**
 * Maximum bounding-box area in cosine-weighted square degrees for a non-`HRT_REGION_COUNTRIES`
 * region (such as Tokyo Metropolis) to act as a city-level locality fallback.
 */
const CITY_PREFECTURE_MAX_SPAN_AREA = 2

/**
 * Prominence boosts applied to national capitals and admin-1 seats.
 *
 * Kept below the gap between a megacity (New York) and a smaller capital (Washington, D.C.)
 * so megacities win dense cells while isolated capitals (Reykjavik) win sparse cells.
 */
const NATIONAL_CAPITAL_BOOST = 0.08
const ADMIN1_CAPITAL_BOOST = 0.03

/**
 * Grid de-crowding tiers for locality promotion across zooms 2 to 6.
 *
 * Each zoom divides Web Mercator `[0, 1)^2` into `(2^zoom * subcells)^2` label cells.
 * Each cell promotes up to `maxPerCell` unassigned localities meeting `minScore`.
 */
const LOCALITY_ZOOM_TIERS = [
	{ zoom: 2, subcells: 2, maxPerCell: 1, minScore: 0.86 },
	{ zoom: 3, subcells: 2, maxPerCell: 1, minScore: 0.72 },
	{ zoom: 4, subcells: 2, maxPerCell: 1, minScore: 0.6 },
	{ zoom: 5, subcells: 2, maxPerCell: 1, minScore: 0.48 },
	{ zoom: 6, subcells: 2, maxPerCell: 2, minScore: 0.36 },
] as const

/**
 * Options for {@link buildHRTPlaces}.
 */
export interface BuildHRTPlacesOptions {
	/**
	 * Output path for the generated `places.csv`.
	 */
	out: PathBuilderLike
	/**
	 * Who's On First admin SQLite database (`spr`, `concordances`, `place_population`).
	 *
	 * @defaultValue `wofDatabasePath("admin-global-priority.db")`
	 */
	adminDB?: PathBuilderLike
	/**
	 * Importance SQLite database holding `place_importance` (`referential` and `encyclopedic`).
	 *
	 * When omitted, resolves the importance build stamped for `adminDB` via `resolveImportanceForAdmin`.
	 * Pass `false` to score from `place_population` without encyclopedic scores.
	 */
	importanceDB?: PathBuilderLike | false
	/**
	 * Path to `capitals-v1.json` for national and admin-1 capital boosting.
	 *
	 * Pass `false` to skip capital boosts.
	 *
	 * @defaultValue `<repo-root>/data/gazetteer/capitals-v1.json` when present on disk.
	 */
	capitalsPath?: PathBuilderLike | false
	onProgress?: (detail: string) => void
}

/**
 * One row emitted to `places.csv`.
 */
export interface HRTPlaceRow {
	wikidata: string
	minZoom: number
	maxZoom: number
	rankMax: number
}

/**
 * Counts and per-zoom breakdown returned by {@link buildHRTPlaces}.
 */
export interface BuildHRTPlacesResult {
	out: string
	total: number
	countries: number
	regions: number
	localities: number
	deduplicatedWikidata: number
	byMinZoom: Record<number, number>
}

interface RawPlaceRow {
	id: number
	wikidata: string
	placetype: "country" | "region" | "locality"
	name: string
	country: string
	latitude: number
	longitude: number
	min_latitude: number
	min_longitude: number
	max_latitude: number
	max_longitude: number
	population: number | null
}

interface ScoredPlace {
	id: number
	wikidata: string
	placetype: "country" | "region" | "locality"
	name: string
	country: string
	latitude: number
	longitude: number
	latSpan: number
	lonSpan: number
	spanArea: number
	population: number
	referential: number
	encyclopedic: number
	capitalLevel: number
	score: number
}

/**
 * Computes the population rank (1 to 14) matching `population_rank` in `hrt-profile/src/layers/places.rs`.
 */
export function placePopulationRank(population: number): number {
	const clamped = Math.max(0, Math.floor(population))

	for (let i = POPULATION_RANK_BREAKS.length - 1; i >= 0; i--) {
		if (clamped >= POPULATION_RANK_BREAKS[i]!) return i + 1
	}

	return 1
}

/**
 * Projects `(longitude, latitude)` in degrees into Web Mercator unit square `[0, 1)^2`.
 */
function toUnitMercator(longitude: number, latitude: number): [number, number] {
	const x = Math.min(0.9999999, Math.max(0, (longitude + 180) / 360))
	const latRad = (Math.max(-MAX_MERCATOR_LATITUDE, Math.min(MAX_MERCATOR_LATITUDE, latitude)) * Math.PI) / 180
	const y = Math.min(0.9999999, Math.max(0, (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2))

	return [x, y]
}

/**
 * Computes cosine-weighted bounding-box area while guarding against antimeridian-spanning
 * archipelagos whose raw longitude span wraps across 360 degrees.
 */
function effectiveSpan(row: RawPlaceRow): { latSpan: number; lonSpan: number; spanArea: number } {
	const latSpan = Math.max(0, row.max_latitude - row.min_latitude)
	const rawLonSpan = Math.max(0, row.max_longitude - row.min_longitude)

	// Archipelagos straddling +/-180 degrees report a raw span > 300 degrees despite a narrow latitude band.
	const lonSpan =
		rawLonSpan > ANTIMERIDIAN_LON_SPAN_DEGREES && latSpan < ANTIMERIDIAN_MAX_LAT_SPAN_DEGREES
			? Math.max(0.1, 360 - rawLonSpan)
			: rawLonSpan

	const cosLat = Math.max(0.1, Math.cos((row.latitude * Math.PI) / 180))

	return { latSpan, lonSpan, spanArea: latSpan * lonSpan * cosLat }
}

/**
 * Computes a locality's prominence score from referential, encyclopedic, and capital signals.
 */
export function localityProminenceScore(referential: number, encyclopedic: number, capitalLevel: number): number {
	const capitalBoost =
		capitalLevel >= CAPITAL_LEVEL.national
			? NATIONAL_CAPITAL_BOOST
			: capitalLevel >= CAPITAL_LEVEL.admin1
				? ADMIN1_CAPITAL_BOOST
				: 0

	return Math.max(referential, encyclopedic) * 0.55 + referential * 0.3 + encyclopedic * 0.15 + capitalBoost
}

function classifyCountryZoom(place: ScoredPlace): { minZoom: number; maxZoom: number } {
	const t = COUNTRY_ZOOM_THRESHOLDS

	const largeEnoughForContinental =
		place.latSpan >= t.continentalMinLatSpan || place.population >= t.continentalMinPopulation

	if (
		largeEnoughForContinental &&
		(place.spanArea >= t.continentalSpanArea ||
			(place.population >= t.continentalPopOverride && place.spanArea >= t.continentalPopOverrideArea))
	) {
		return { minZoom: 1, maxZoom: place.spanArea >= t.continentalTightMaxZoomArea ? 5 : 6 }
	}

	if (
		place.spanArea >= t.largeSpanArea ||
		(place.population >= t.largePopulation && place.spanArea >= t.largePopulationMinArea)
	) {
		return { minZoom: 2, maxZoom: place.spanArea >= t.largeTightMaxZoomArea ? 6 : 7 }
	}

	if (
		place.spanArea >= t.mediumSpanArea ||
		place.population >= t.mediumPopulation ||
		place.encyclopedic >= t.mediumEncyclopedic
	) {
		return { minZoom: 3, maxZoom: 8 }
	}

	return { minZoom: 4, maxZoom: 9 }
}

function classifyRegionZoom(place: ScoredPlace): { minZoom: number; maxZoom: number } {
	if (
		place.spanArea >= REGION_ZOOM_THRESHOLDS.largeSpanArea ||
		place.population >= REGION_ZOOM_THRESHOLDS.largePopulation
	) {
		return { minZoom: 3, maxZoom: 7 }
	}

	return { minZoom: 4, maxZoom: 9 }
}

function localityRankMax(place: ScoredPlace): number {
	const base =
		place.population > 0
			? placePopulationRank(place.population)
			: Math.max(1, Math.min(10, Math.round(place.encyclopedic * 10)))

	const boost = place.capitalLevel >= CAPITAL_LEVEL.national ? 1 : 0

	return Math.min(MAX_LOCALITY_RANK, base + boost)
}

const PLACETYPE_PRECEDENCE: Readonly<Record<ScoredPlace["placetype"], number>> = {
	country: 3,
	region: 2,
	locality: 1,
}

function preferPlace(existing: ScoredPlace | undefined, incoming: ScoredPlace): ScoredPlace {
	if (!existing) return incoming

	const precedenceDiff = PLACETYPE_PRECEDENCE[incoming.placetype] - PLACETYPE_PRECEDENCE[existing.placetype]

	if (precedenceDiff !== 0) return precedenceDiff > 0 ? incoming : existing

	if (incoming.score !== existing.score) return incoming.score > existing.score ? incoming : existing

	if (incoming.population !== existing.population)
		return incoming.population > existing.population ? incoming : existing

	return incoming.id < existing.id ? incoming : existing
}

/**
 * Selects curated country, region, and de-crowded locality rows from scored WOF places.
 */
export function selectHRTPlaceRows(places: readonly ScoredPlace[]): {
	rows: HRTPlaceRow[]
	countries: number
	regions: number
	localities: number
	deduplicatedWikidata: number
} {
	const byWikidata = new Map<string, ScoredPlace>()
	const localityRankByWikidata = new Map<string, number>()
	let deduplicatedWikidata = 0

	for (const place of places) {
		// Regions outside `HRT_REGION_COUNTRIES` are never labeled as regions by `places.rs`.
		// Compact city-prefectures or capitals (such as Tokyo Metropolis `Q1490`) act as locality
		// candidates, while large non-labeled provinces are skipped so they never shadow a locality.
		let effective = place

		if (place.placetype === "region" && !HRT_REGION_COUNTRIES.has(place.country)) {
			const actsAsCity = place.capitalLevel >= CAPITAL_LEVEL.admin1 || place.spanArea <= CITY_PREFECTURE_MAX_SPAN_AREA

			if (!actsAsCity) continue

			effective = { ...place, placetype: "locality" }
		}

		if (effective.placetype === "locality") {
			const rank = localityRankMax(effective)
			const prevRank = localityRankByWikidata.get(effective.wikidata)

			if (prevRank == null || rank > prevRank) {
				localityRankByWikidata.set(effective.wikidata, rank)
			}
		}

		const previous = byWikidata.get(effective.wikidata)

		if (previous) {
			deduplicatedWikidata++
		}

		byWikidata.set(effective.wikidata, preferPlace(previous, effective))
	}

	const countries: ScoredPlace[] = []
	const regions: ScoredPlace[] = []
	const localities: ScoredPlace[] = []

	for (const place of byWikidata.values()) {
		if (place.placetype === "country") {
			countries.push(place)
		} else if (place.placetype === "region") {
			regions.push(place)
		} else {
			localities.push(place)
		}
	}

	const rows: HRTPlaceRow[] = []

	for (const country of countries.toSorted((a, b) => a.wikidata.localeCompare(b.wikidata))) {
		const { minZoom, maxZoom } = classifyCountryZoom(country)

		rows.push({
			wikidata: country.wikidata,
			minZoom,
			maxZoom,
			rankMax: localityRankByWikidata.get(country.wikidata) ?? -1,
		})
	}

	for (const region of regions.toSorted((a, b) => a.wikidata.localeCompare(b.wikidata))) {
		const { minZoom, maxZoom } = classifyRegionZoom(region)

		rows.push({
			wikidata: region.wikidata,
			minZoom,
			maxZoom,
			rankMax: localityRankByWikidata.get(region.wikidata) ?? -1,
		})
	}

	// Sort descending by prominence so every zoom tier promotes the top locality per cell.
	const floorScore = LOCALITY_ZOOM_TIERS.at(-1)!.minScore

	const rankedLocalities = localities
		.filter((place) => place.score >= floorScore)
		.toSorted((a, b) => b.score - a.score || b.population - a.population || a.id - b.id)

	const assigned = new Set<string>()
	const localityRows: HRTPlaceRow[] = []

	for (const tier of LOCALITY_ZOOM_TIERS) {
		const gridWidth = (1 << tier.zoom) * tier.subcells
		const cellCounts = new Map<number, number>()

		for (const place of rankedLocalities) {
			if (place.score < tier.minScore) break

			if (assigned.has(place.wikidata)) continue

			const [wx, wy] = toUnitMercator(place.longitude, place.latitude)
			const cellX = Math.floor(wx * gridWidth)
			const cellY = Math.floor(wy * gridWidth)
			const cellKey = cellY * gridWidth + cellX
			const used = cellCounts.get(cellKey) ?? 0

			if (used >= tier.maxPerCell) continue

			cellCounts.set(cellKey, used + 1)
			assigned.add(place.wikidata)

			localityRows.push({
				wikidata: place.wikidata,
				minZoom: tier.zoom,
				maxZoom: -1,
				rankMax: localityRankMax(place),
			})
		}
	}

	localityRows.sort((a, b) => a.minZoom - b.minZoom || b.rankMax - a.rankMax || a.wikidata.localeCompare(b.wikidata))
	rows.push(...localityRows)

	return {
		rows,
		countries: countries.length,
		regions: regions.length,
		localities: localityRows.length,
		deduplicatedWikidata,
	}
}

interface NationalCapitalEntry {
	latitude: number
	longitude: number
	keys: ReadonlySet<string>
}

interface CapitalsReference {
	index: CapitalIndex
	nationalByCountry: ReadonlyMap<string, readonly NationalCapitalEntry[]>
}

async function readCapitalsReference(
	capitalsPath: BuildHRTPlacesOptions["capitalsPath"]
): Promise<CapitalsReference | null> {
	if (capitalsPath === false) return null

	const resolved = capitalsPath ?? repoRootPathBuilder("data", "gazetteer", "capitals-v1.json")

	if (!(await pathExists(resolved))) return null

	const parsed = await readLocalJSONFile<{ entries?: CapitalPoint[] }>(resolved)

	if (!parsed.entries?.length) return null

	const nationalByCountry = new Map<string, NationalCapitalEntry[]>()

	for (const entry of parsed.entries) {
		if (entry.level !== "national") continue

		const country = entry.country.toUpperCase()

		const item: NationalCapitalEntry = {
			latitude: entry.latitude,
			longitude: entry.longitude,
			keys: new Set(entry.k),
		}

		const bucket = nationalByCountry.get(country)

		if (bucket) {
			bucket.push(item)
		} else {
			nationalByCountry.set(country, [item])
		}
	}

	return {
		index: new CapitalIndex(parsed.entries),
		nationalByCountry,
	}
}

/**
 * Finds a national capital whose point lies inside a region's bounding box and matches its folded name.
 *
 * Handles city-prefecture national capitals whose polygon includes distant islands.
 * Those islands pull the WOF centroid past `CAPITAL_MATCH_RADIUS_KM` from the urban capital point.
 */
function matchNationalCapitalInBBox(
	capitals: CapitalsReference,
	name: string,
	country: string,
	row: RawPlaceRow
): NationalCapitalEntry | null {
	const bucket = capitals.nationalByCountry.get(country)

	if (!bucket?.length) return null

	const key = String(normalizeLocalityForKey(name))

	if (!key) return null

	for (const entry of bucket) {
		if (
			entry.keys.has(key) &&
			entry.latitude >= row.min_latitude &&
			entry.latitude <= row.max_latitude &&
			entry.longitude >= row.min_longitude &&
			entry.longitude <= row.max_longitude
		) {
			return entry
		}
	}

	return null
}

async function loadImportance(
	adminDB: PathBuilderLike,
	importanceDB: BuildHRTPlacesOptions["importanceDB"]
): Promise<ImportanceSplit | null> {
	if (importanceDB === false) return null

	if (importanceDB) {
		using db = new DatabaseClient<PlaceImportanceDatabase>(importanceDB, { readOnly: true })

		return loadImportanceSplit(db)
	}

	// Check if `adminDB` itself holds `place_importance` (such as an importance-enriched copy).
	{
		using db = new DatabaseClient<PlaceImportanceDatabase>(adminDB, { readOnly: true })
		const split = loadImportanceSplit(db)

		if (split.encyclopedic.size) return split
	}

	const resolved = await resolveImportanceForAdmin(adminDB)

	using impDB = new DatabaseClient<PlaceImportanceDatabase>(resolved.path, { readOnly: true })

	return loadImportanceSplit(impDB)
}

/**
 * Formats rows into the CSV layout read by `WikidataConfigs::from_csv` in `hrt-profile`.
 */
export function formatHRTPlacesCSV(rows: readonly HRTPlaceRow[]): string {
	const lines = ["wikidata,minzoom,maxzoom,rankmax"]

	for (const row of rows) {
		lines.push(`${row.wikidata},${row.minZoom},${row.maxZoom},${row.rankMax}`)
	}

	return `${lines.join("\n")}\n`
}

/**
 * Generates `places.csv` for `hrt` from Mailwoman's Who's On First admin and importance databases.
 */
export async function buildHRTPlaces(options: BuildHRTPlacesOptions): Promise<BuildHRTPlacesResult> {
	const adminDB = options.adminDB ?? wofDatabasePath("admin-global-priority.db")
	const out = PathBuilder.from(options.out).toString()

	options.onProgress?.(`loading importance scores and capitals for ${adminDB}`)

	const [importance, capitals] = await Promise.all([
		loadImportance(adminDB, options.importanceDB),
		readCapitalsReference(options.capitalsPath),
	])

	options.onProgress?.(`reading active country, region, and locality concordances from ${adminDB}`)

	const scored: ScoredPlace[] = []

	{
		using db = new DatabaseClient<WOFDatabase>(adminDB, { readOnly: true })

		const rows = db
			.prepare(
				`SELECT
					s.id AS id,
					c.other_id AS wikidata,
					s.placetype AS placetype,
					s.name AS name,
					s.country AS country,
					s.latitude AS latitude,
					s.longitude AS longitude,
					s.min_latitude AS min_latitude,
					s.min_longitude AS min_longitude,
					s.max_latitude AS max_latitude,
					s.max_longitude AS max_longitude,
					p.population AS population
				 FROM spr s
				 JOIN concordances c ON c.id = s.id AND c.other_source = 'wd:id'
				 LEFT JOIN place_population p ON p.id = s.id
				 WHERE s.is_current != 0
				   AND s.is_deprecated = 0
				   AND s.is_superseded = 0
				   AND s.is_ceased = 0
				   AND s.placetype IN ('country', 'region', 'locality')`
			)
			.iterate() as Iterable<RawPlaceRow>

		for (const row of rows) {
			const wikidata = typeof row.wikidata === "string" ? row.wikidata.trim().toUpperCase() : ""

			if (!WIKIDATA_ID_PATTERN.test(wikidata)) continue

			const id = Number(row.id)
			const country = typeof row.country === "string" ? row.country.trim().toUpperCase() : ""
			const name = typeof row.name === "string" ? row.name : ""
			const population = row.population != null && row.population > 0 ? Number(row.population) : 0

			const referential =
				importance?.referential.get(id) ?? referentialFromPopulation(population > 0 ? population : null)

			const encyclopedic = importance?.encyclopedic.get(id) ?? 0

			let latitude = row.latitude
			let longitude = row.longitude

			let capitalLevel: CapitalLevel =
				(row.placetype === "locality" || row.placetype === "region") && capitals && country && name
					? capitals.index.levelOfPlace(name, country, row.latitude, row.longitude)
					: CAPITAL_LEVEL.none

			if (
				row.placetype === "region" &&
				!HRT_REGION_COUNTRIES.has(country) &&
				capitalLevel === CAPITAL_LEVEL.none &&
				capitals &&
				country &&
				name
			) {
				const matchedNational = matchNationalCapitalInBBox(capitals, name, country, row)

				if (matchedNational) {
					capitalLevel = CAPITAL_LEVEL.national
					latitude = matchedNational.latitude
					longitude = matchedNational.longitude
				}
			}

			const { latSpan, lonSpan, spanArea } = effectiveSpan(row)
			const score = localityProminenceScore(referential, encyclopedic, capitalLevel)

			scored.push({
				id,
				wikidata,
				placetype: row.placetype,
				name,
				country,
				latitude,
				longitude,
				latSpan,
				lonSpan,
				spanArea,
				population,
				referential,
				encyclopedic,
				capitalLevel,
				score,
			})
		}
	}

	options.onProgress?.(`selecting and de-crowding ${scored.length.toLocaleString()} Wikidata-linked WOF places`)

	const selection = selectHRTPlaceRows(scored)
	const csv = formatHRTPlacesCSV(selection.rows)
	const staging = stagingSiblingPath(out)

	await writeLocalTextFile(csv, staging)
	await replaceFileAtomically(staging, out)

	const byMinZoom: Record<number, number> = {}

	for (const row of selection.rows) {
		byMinZoom[row.minZoom] = (byMinZoom[row.minZoom] ?? 0) + 1
	}

	return {
		out,
		total: selection.rows.length,
		countries: selection.countries,
		regions: selection.regions,
		localities: selection.localities,
		deduplicatedWikidata: selection.deduplicatedWikidata,
		byMinZoom,
	}
}
