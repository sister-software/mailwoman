// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Ranked prefix autocomplete over `candidate.db`, shared by Cloudflare Workers
 *   (`RangeDatabase`) and native Node SQLite readers.
 *
 *   Eliminates alphabetical pre-ranking truncation by reading `candidate_prefix`
 *   when present, or prominent `candidate_del1` keys (`del_key = name_key`) on
 *   existing `candidate.db` builds, attaching `candidate_ancestor` parent labels,
 *   applying `candidate_del1` 1-edit typo recovery, and ranking with viewport bias.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import {
	REGION_AND_COARSER_PLACETYPES,
	SUB_LOCALITY_PLACETYPES,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import { oneEditDistance } from "@mailwoman/match/comparators"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { del1Keys } from "#candidate/del1/keys"
import { normalizeLocalityForKey } from "#labels/street/normalize"

/**
 * Minimal async SQL runner satisfied by both `RangeDatabase` and wrapped `DatabaseClient`.
 */
export interface CandidateAutocompleteRunner {
	query<Row>(sql: string, params?: readonly (string | number | null)[]): Promise<Row[]>
}

/**
 * One ranked place or postcode autocomplete match returned from `candidate.db`.
 */
export interface CandidateAutocompleteMatch {
	id: number
	name: string
	value: string
	label: string
	subtitle: string
	placetype: string
	country: string
	lat: number
	lon: number
	rank: number
	matchedAlias?: string
	isTypoFallback?: boolean
}

/**
 * Options for {@linkcode CandidateDatabaseAutocomplete.suggest}.
 */
export interface CandidateAutocompleteQueryOptions {
	limit?: number
	near?: { lat: number; lon: number }
	zoom?: number
	country?: string
	/**
	 * When true, restrict candidates to `placetype = 'postalcode'`.
	 */
	onlyPostcodes?: boolean
}

interface CandidateRow {
	name_key: string
	spr_id: number
	name: string | null
	country_id: number
	placetype_id: number
	neg_rank: number
	latitude: number | null
	longitude: number | null
	is_primary: number | null
	name_role?: string | null
	name_kind?: string | null
}

interface PrefixTableRow {
	spr_id: number
	name: string
	matched_name: string | null
	parent_label: string
	placetype_id: number
	country_id: number
	neg_rank: number
	latitude: number
	longitude: number
}

interface AncestorRow {
	spr_id: number
	parent_name: string
	parent_placetype_id: number
}

interface CandidateMeta {
	countries: Map<number, string>
	placetypes: Map<number, string>
	postcodePlacetypeID: number | null
	hasPrefixTable: boolean
	hasDel1Table: boolean
	hasAncestorTable: boolean
	hasNameRoleColumn: boolean
}

/**
 * Pure-data cache holding static `candidate.db` lookup dictionaries and schema flags
 * across request-scoped {@linkcode CandidateDatabaseAutocomplete} instances.
 */
export interface CandidateAutocompleteMetadataCache {
	meta?: CandidateMeta
}

/**
 * Options for {@linkcode CandidateDatabaseAutocomplete}.
 */
export interface CandidateDatabaseAutocompleteOptions {
	/**
	 * Optional isolate-level cache so repeated requests skip probing static code tables and schema flags.
	 */
	metadataCache?: CandidateAutocompleteMetadataCache
	/**
	 * Maximum concurrent `candidate_ancestor` queries issued in parallel per batch.
	 *
	 * Local native SQLite keeps `1` (single `IN (...)` query).
	 * Byte-range R2 readers pass `4` so scattered `spr_id` chunks fetch concurrently.
	 *
	 * @defaultValue `1`
	 */
	ancestorParallelism?: number
}

const DEFAULT_LIMIT = 8
const DIRECT_PREFIX_SCAN_LIMIT = 200
const DEL1_PROMINENT_KEY_LIMIT = 2400
const IN_CHUNK_SIZE = 400
const TYPO_KEY_LIMIT = 40
const TYPO_EXACT_SKIP_FLOOR = 3
const ANCESTOR_FIRST_BATCH_BUFFER = 2
const PREFIX_TABLE_MAX_KEY_LENGTH = 4
const PROMINENT_PREFIX_MIN_RANK = 4
const CO_LOCATED_LOCALADMIN_MAX_KM = 5
const ZOOM_WORLD_MAX = 4
const ZOOM_REGION_MAX = 8
const ZOOM_METRO_MAX = 12
const NON_ASCII_RE = /[^\u0020-\u007E]/u

function viewportScaleKm(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return 250

	if (zoom <= ZOOM_WORLD_MAX) return 2000

	if (zoom <= ZOOM_REGION_MAX) return 200

	if (zoom <= ZOOM_METRO_MAX) return 50

	return 10
}

function viewportProximityWeight(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return 1.8

	if (zoom <= ZOOM_WORLD_MAX) return 1

	if (zoom <= ZOOM_REGION_MAX) return 1.8

	if (zoom <= ZOOM_METRO_MAX) return 2.8

	return 3.5
}

function isReadableAlias(row: CandidateRow, queryKey: string): boolean {
	if (row.is_primary === 1) return true

	if (row.name_role === "foreign-script") return true

	if (row.name_kind === "preferred" || row.name_kind === "exonym") return true

	// Allow an alias when the place's own display name shares the folded prefix,
	// avoiding opaque historical aliases ("Bali" for "Pari", "Oregon" for "New").
	const displayKey = row.name ? normalizeLocalityForKey(row.name) : ""

	if (displayKey && displayKey.startsWith(queryKey)) return true

	// Non-ASCII queries (CJK, Arabic, Cyrillic) match native-script aliases on fixtures without `name_role`.
	if (NON_ASCII_RE.test(queryKey)) return true

	return false
}

function formatDisambiguatedLabel(options: {
	name: string
	matchedAlias?: string
	parentLabel: string
	country: string
	placetype: string
	disambiguatePlacetype: boolean
}): { label: string; subtitle: string } {
	const { name, matchedAlias, parentLabel, country, placetype, disambiguatePlacetype } = options
	const primary = matchedAlias && matchedAlias.toLowerCase() !== name.toLowerCase() ? `${name} (${matchedAlias})` : name
	const context = parentLabel || (placetype !== "country" ? country : "")
	const suffix = disambiguatePlacetype && placetype ? ` (${placetype})` : ""
	const label = context ? `${primary}, ${context}${suffix}` : `${primary}${suffix}`
	const subtitle = context ? (placetype ? `${placetype} · ${context}` : context) : placetype

	return { label, subtitle }
}

/**
 * Ranked, parent-disambiguated prefix autocomplete over `candidate.db`.
 */
export class CandidateDatabaseAutocomplete {
	readonly #runner: CandidateAutocompleteRunner
	readonly #metadataCache: CandidateAutocompleteMetadataCache
	readonly #ancestorParallelism: number

	readonly #meta = memoizeResettable(async (): Promise<CandidateMeta> => {
		if (this.#metadataCache.meta) return this.#metadataCache.meta

		const [countriesRows, placetypesRows, tablesRows, columnRows] = await Promise.all([
			this.#runner.query<{ id: number; code: string }>("SELECT id, code FROM country_codes"),
			this.#runner.query<{ id: number; placetype: string }>("SELECT id, placetype FROM placetype_codes"),
			this.#runner.query<{ name: string }>(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('candidate_prefix', 'candidate_del1', 'candidate_ancestor')"
			),
			this.#runner.query<{ name: string }>("SELECT name FROM pragma_table_info('candidate')"),
		])

		const countries = new Map(countriesRows.map((row) => [Number(row.id), String(row.code).toUpperCase()]))
		const placetypes = new Map(placetypesRows.map((row) => [Number(row.id), String(row.placetype)]))
		const tables = new Set(tablesRows.map((row) => row.name))
		const columns = new Set(columnRows.map((row) => row.name))

		let postcodePlacetypeID: number | null = null

		for (const [id, placetype] of placetypes) {
			if (placetype === "postalcode") {
				postcodePlacetypeID = id

				break
			}
		}

		const meta: CandidateMeta = {
			countries,
			placetypes,
			postcodePlacetypeID,
			hasPrefixTable: tables.has("candidate_prefix"),
			hasDel1Table: tables.has("candidate_del1"),
			hasAncestorTable: tables.has("candidate_ancestor"),
			hasNameRoleColumn: columns.has("name_role") && columns.has("name_kind"),
		}

		this.#metadataCache.meta = meta

		return meta
	})

	constructor(runner: CandidateAutocompleteRunner, options: CandidateDatabaseAutocompleteOptions = {}) {
		this.#runner = runner
		this.#metadataCache = options.metadataCache ?? {}
		this.#ancestorParallelism = Math.max(1, Math.trunc(options.ancestorParallelism ?? 1))
	}

	async suggest(query: string, options: CandidateAutocompleteQueryOptions = {}): Promise<CandidateAutocompleteMatch[]> {
		const rawTrimmed = query.trim()
		const key = normalizeLocalityForKey(rawTrimmed)

		if (!key) return []

		const limit = Math.max(1, Math.min(25, Math.trunc(options.limit ?? DEFAULT_LIMIT)))
		const meta = await this.#meta()
		const targetCountry = options.country?.trim().toUpperCase() || null

		// 1. Fast path: `candidate_prefix` (1 contiguous range read ordered by `neg_rank ASC`).
		if (!options.onlyPostcodes && meta.hasPrefixTable && Array.from(key).length <= PREFIX_TABLE_MAX_KEY_LENGTH) {
			const prefixRows = await this.#runner.query<PrefixTableRow>(
				"SELECT spr_id, name, matched_name, parent_label, placetype_id, country_id, neg_rank, latitude, longitude " +
					"FROM candidate_prefix WHERE prefix = ? ORDER BY neg_rank ASC LIMIT ?",
				[key, Math.max(24, limit * 3)]
			)

			if (prefixRows.length) {
				return this.#rankPrefixRows(prefixRows, rawTrimmed, key, meta, { ...options, limit, targetCountry })
			}
		}

		const selectCols = meta.hasNameRoleColumn
			? "name_key, spr_id, name, country_id, placetype_id, neg_rank, latitude, longitude, is_primary, name_role, name_kind"
			: "name_key, spr_id, name, country_id, placetype_id, neg_rank, latitude, longitude, is_primary"

		const postcodeClause =
			options.onlyPostcodes && meta.postcodePlacetypeID !== null
				? ` AND placetype_id = ${meta.postcodePlacetypeID}`
				: ""

		const collected: Array<{ row: CandidateRow; isTypoFallback: boolean }> = []

		// 2. Exact `name_key` match (covers "東京", "11755", "Paris", "New York" in one seek).
		const exactRows = await this.#runner.query<CandidateRow>(
			`SELECT ${selectCols} FROM candidate WHERE name_key = ?${postcodeClause} ORDER BY neg_rank ASC LIMIT 40`,
			[key]
		)

		const exactIDs = new Set<number>()

		for (const row of exactRows) {
			if (isReadableAlias(row, key)) {
				exactIDs.add(Number(row.spr_id))
				collected.push({ row, isTypoFallback: false })
			}
		}

		// 3. Prominent-place prefix keys via `candidate_del1` (`del_key = name_key`) when present,
		//    avoiding alphabetical truncation on existing `candidate.db` builds lacking `candidate_prefix`.
		const isNumericOnly = /^\d[\d\s-]*$/u.test(key)

		if (!options.onlyPostcodes && !isNumericOnly && meta.hasDel1Table && Array.from(key).length >= 2) {
			const prominentKeys = await this.#runner.query<{ name_key: string }>(
				"SELECT name_key FROM candidate_del1 WHERE del_key >= ? AND del_key < ? AND del_key = name_key LIMIT ?",
				[key, `${key}\uFFFD`, DEL1_PROMINENT_KEY_LIMIT]
			)

			// Step 2 already fetched exact `name_key = key` rows, so skip re-querying `key` here.
			const uniqueKeys = [...new Set(prominentKeys.map((entry) => entry.name_key))].filter(
				(candidateKey) => candidateKey !== key
			)

			if (uniqueKeys.length) {
				for (let i = 0; i < uniqueKeys.length; i += IN_CHUNK_SIZE) {
					const chunk = uniqueKeys.slice(i, i + IN_CHUNK_SIZE)
					const placeholders = chunk.map(() => "?").join(", ")

					const rows = await this.#runner.query<CandidateRow>(
						`SELECT ${selectCols} FROM candidate WHERE name_key IN (${placeholders}) AND is_primary = 1`,
						chunk
					)

					for (const row of rows) {
						collected.push({ row, isTypoFallback: false })
					}
				}
			}
		}

		// 4. Direct bounded prefix scan fallback for postcodes, non-Latin scripts, and small towns.
		// Runs when prominent keys yielded fewer than `limit` distinct places.
		const distinctSoFar = new Set(collected.map((item) => Number(item.row.spr_id))).size

		if (options.onlyPostcodes || isNumericOnly || distinctSoFar < limit) {
			const rangeRows = await this.#runner.query<CandidateRow>(
				`SELECT ${selectCols} FROM candidate WHERE name_key >= ? AND name_key < ?${postcodeClause} ORDER BY name_key ASC, neg_rank ASC LIMIT ?`,
				[key, `${key}\uFFFD`, DIRECT_PREFIX_SCAN_LIMIT]
			)

			for (const row of rangeRows) {
				if (options.onlyPostcodes || isReadableAlias(row, key)) {
					collected.push({ row, isTypoFallback: false })
				}
			}
		}

		// 5. SymSpell 1-edit typo fallback via `candidate_del1` when no prominent hit matched.
		// Triggers below rank 4 (population ~10,000) so typos like "Londn" recover London.
		let bestPrefixRank = Number.NEGATIVE_INFINITY

		for (const item of collected) {
			const rank = -Number(item.row.neg_rank)

			if (rank > bestPrefixRank) {
				bestPrefixRank = rank
			}
		}

		const skipTypoForExactMatches = exactIDs.size >= Math.min(limit, TYPO_EXACT_SKIP_FLOOR)

		if (
			!options.onlyPostcodes &&
			meta.hasDel1Table &&
			bestPrefixRank < PROMINENT_PREFIX_MIN_RANK &&
			!skipTypoForExactMatches
		) {
			const deletes = del1Keys(key)

			if (deletes.length) {
				const placeholders = deletes.map(() => "?").join(", ")

				const delRows = await this.#runner.query<{ name_key: string }>(
					`SELECT DISTINCT name_key FROM candidate_del1 WHERE del_key IN (${placeholders}) LIMIT ?`,
					[...deletes, TYPO_KEY_LIMIT]
				)

				const matchingKeys = delRows
					.map((entry) => entry.name_key)
					.filter((candidateKey) => candidateKey !== key && oneEditDistance(key, candidateKey) <= 1)

				if (matchingKeys.length) {
					const keyPlaceholders = matchingKeys.map(() => "?").join(", ")

					const typoCandidates = await this.#runner.query<CandidateRow>(
						`SELECT ${selectCols} FROM candidate WHERE name_key IN (${keyPlaceholders}) AND is_primary = 1 ORDER BY neg_rank ASC LIMIT 40`,
						matchingKeys
					)

					for (const row of typoCandidates) {
						collected.push({ row, isTypoFallback: true })
					}
				}
			}
		}

		if (!collected.length) return []

		return this.#scoreAndDecorate(collected, rawTrimmed, key, meta, { ...options, limit, targetCountry })
	}

	async #scoreAndDecorate(
		items: ReadonlyArray<{ row: CandidateRow; isTypoFallback: boolean }>,
		rawQuery: string,
		queryKey: string,
		meta: CandidateMeta,
		options: CandidateAutocompleteQueryOptions & { limit: number; targetCountry: string | null }
	): Promise<CandidateAutocompleteMatch[]> {
		const scaleKm = viewportScaleKm(options.zoom)
		const proximityWeight = viewportProximityWeight(options.zoom)

		// Keep the strongest scoring row per `spr_id` so alternate spellings of one place never take two slots.
		const bestByID = new Map<
			number,
			{
				row: CandidateRow
				score: number
				isTypoFallback: boolean
				matchedAlias?: string
			}
		>()

		for (const { row, isTypoFallback } of items) {
			if (row.latitude == null || row.longitude == null) continue

			const sprID = Number(row.spr_id)
			const name = String(row.name ?? "").trim()

			if (!name) continue

			const country = meta.countries.get(Number(row.country_id)) ?? ""
			const placetype = meta.placetypes.get(Number(row.placetype_id)) ?? ""
			const lat = Number(row.latitude)
			const lon = Number(row.longitude)
			const prominence = -Number(row.neg_rank)

			let score = prominence

			if (row.name_key === queryKey) {
				score += 0.65
			} else if (row.name_key.startsWith(`${queryKey} `)) {
				score += 0.25
			}

			if (row.is_primary === 1) {
				score += 0.4
			} else if (row.name_role !== "foreign-script" && row.name_kind !== "preferred") {
				score -= 0.75
			}

			// Prefer populated localities over matching counties or localadmins at equal rank.
			if (placetype === "locality") {
				score += 0.2
			} else if (placetype === "county" || placetype === "localadmin") {
				score -= 0.15
			}

			if (isTypoFallback) {
				score -= 1
			}

			if (options.targetCountry && country === options.targetCountry) {
				score += 1
			}

			if (options.near) {
				const distKm = haversine(options.near.lat, options.near.lon, lat, lon)
				const decay = 1 / (1 + distKm / scaleKm)

				// Postcodes share neg_rank = 0, so viewport proximity decides them strongly.
				const weight = placetype === "postalcode" ? Math.max(4, proximityWeight * 1.6) : proximityWeight

				score += decay * weight
			}

			const primaryFold = normalizeLocalityForKey(name)

			const matchedAlias =
				row.is_primary !== 1 && row.name_key !== primaryFold
					? NON_ASCII_RE.test(rawQuery) && row.name_key.startsWith(queryKey)
						? row.name_key
						: undefined
					: undefined

			const existing = bestByID.get(sprID)

			if (!existing || score > existing.score) {
				bestByID.set(sprID, {
					row,
					score,
					isTypoFallback,
					...(matchedAlias ? { matchedAlias } : {}),
				})
			}
		}

		const sorted = [...bestByID.values()].toSorted(
			(a, b) => b.score - a.score || a.row.name_key.localeCompare(b.row.name_key)
		)

		// Suppress co-located `localadmin` twins within 5 km of a higher-ranked locality
		// with the same name and country before loading `candidate_ancestor` rows.
		const poolLimit = Math.max(options.limit * 3, 24)
		const ranked: typeof sorted = []

		for (const item of sorted) {
			const name = String(item.row.name ?? "")
			const country = meta.countries.get(Number(item.row.country_id)) ?? ""
			const placetype = meta.placetypes.get(Number(item.row.placetype_id)) ?? ""

			if (
				placetype === "localadmin" &&
				ranked.some(
					(prev) =>
						String(prev.row.name ?? "").toLowerCase() === name.toLowerCase() &&
						(meta.countries.get(Number(prev.row.country_id)) ?? "") === country &&
						(meta.placetypes.get(Number(prev.row.placetype_id)) ?? "") === "locality" &&
						haversine(
							Number(item.row.latitude),
							Number(item.row.longitude),
							Number(prev.row.latitude),
							Number(prev.row.longitude)
						) < CO_LOCATED_LOCALADMIN_MAX_KM
				)
			) {
				continue
			}

			ranked.push(item)

			if (ranked.length >= poolLimit) break
		}

		// Fetch `candidate_ancestor` rows in two incremental batches so common queries
		// without duplicate render keys only seek `limit + 2` IDs instead of all 24.
		const deduped: Array<{
			item: (typeof ranked)[number]
			sprID: number
			name: string
			country: string
			placetype: string
			parentLabel: string
		}> = []

		const seenRenderKeys = new Set<string>()
		const firstBatchEnd = Math.min(ranked.length, options.limit + ANCESTOR_FIRST_BATCH_BUFFER)

		const batches: Array<typeof ranked> =
			firstBatchEnd < ranked.length ? [ranked.slice(0, firstBatchEnd), ranked.slice(firstBatchEnd)] : [ranked]

		for (const batch of batches) {
			if (deduped.length >= options.limit) break

			const ancestorsByID = await this.#loadAncestors(
				batch.map((item) => Number(item.row.spr_id)),
				meta
			)

			for (const item of batch) {
				const sprID = Number(item.row.spr_id)
				const name = String(item.row.name ?? "")
				const country = meta.countries.get(Number(item.row.country_id)) ?? ""
				const placetype = meta.placetypes.get(Number(item.row.placetype_id)) ?? ""
				const parentLabel = this.#parentLabelFor(ancestorsByID.get(sprID) ?? [], name, placetype, country, meta)
				const renderKey = `${name.toLowerCase()}\u0000${parentLabel.toLowerCase()}\u0000${country}\u0000${placetype}`

				if (seenRenderKeys.has(renderKey)) continue

				seenRenderKeys.add(renderKey)
				deduped.push({ item, sprID, name, country, placetype, parentLabel })

				if (deduped.length >= options.limit) break
			}
		}

		// Detect name+country collisions among the winning results (such as New York locality, region, county)
		// so colliding entries always include their placetype in the display label.
		const nameCountryCounts = new Map<string, number>()

		for (const entry of deduped) {
			const bucket = `${entry.name.toLowerCase()}\u0000${entry.country}`

			nameCountryCounts.set(bucket, (nameCountryCounts.get(bucket) ?? 0) + 1)
		}

		return deduped.map(({ item, sprID, name, country, placetype, parentLabel }) => {
			const bucket = `${name.toLowerCase()}\u0000${country}`
			const disambiguatePlacetype = (nameCountryCounts.get(bucket) ?? 0) > 1

			const { label, subtitle } = formatDisambiguatedLabel({
				name,
				matchedAlias: item.matchedAlias,
				parentLabel,
				country,
				placetype,
				disambiguatePlacetype,
			})

			return {
				id: sprID,
				name,
				value: name,
				label,
				subtitle,
				placetype,
				country,
				lat: Number(item.row.latitude),
				lon: Number(item.row.longitude),
				rank: item.score,
				...(item.matchedAlias ? { matchedAlias: item.matchedAlias } : {}),
				...(item.isTypoFallback ? { isTypoFallback: true } : {}),
			}
		})
	}

	#rankPrefixRows(
		rows: readonly PrefixTableRow[],
		rawQuery: string,
		queryKey: string,
		meta: CandidateMeta,
		options: CandidateAutocompleteQueryOptions & { limit: number; targetCountry: string | null }
	): CandidateAutocompleteMatch[] {
		const scaleKm = viewportScaleKm(options.zoom)
		const proximityWeight = viewportProximityWeight(options.zoom)

		const scored = rows.map((row) => {
			const country = meta.countries.get(Number(row.country_id)) ?? ""
			const placetype = meta.placetypes.get(Number(row.placetype_id)) ?? ""
			let score = -Number(row.neg_rank)

			if (normalizeLocalityForKey(row.name) === queryKey) {
				score += 0.65
			}

			if (placetype === "locality") {
				score += 0.2
			}

			if (options.targetCountry && country === options.targetCountry) {
				score += 1
			}

			if (options.near) {
				const distKm = haversine(options.near.lat, options.near.lon, Number(row.latitude), Number(row.longitude))

				score += (1 / (1 + distKm / scaleKm)) * proximityWeight
			}

			return { row, country, placetype, score }
		})

		const top = scored.toSorted((a, b) => b.score - a.score).slice(0, options.limit)
		const nameCountryCounts = new Map<string, number>()

		for (const item of top) {
			const bucket = `${item.row.name.toLowerCase()}\u0000${item.country}`

			nameCountryCounts.set(bucket, (nameCountryCounts.get(bucket) ?? 0) + 1)
		}

		return top.map(({ row, country, placetype, score }) => {
			const matchedAlias = row.matched_name && NON_ASCII_RE.test(rawQuery) ? String(row.matched_name) : undefined

			const bucket = `${row.name.toLowerCase()}\u0000${country}`

			const { label, subtitle } = formatDisambiguatedLabel({
				name: row.name,
				matchedAlias,
				parentLabel: row.parent_label,
				country,
				placetype,
				disambiguatePlacetype: (nameCountryCounts.get(bucket) ?? 0) > 1,
			})

			return {
				id: Number(row.spr_id),
				name: row.name,
				value: row.name,
				label,
				subtitle,
				placetype,
				country,
				lat: Number(row.latitude),
				lon: Number(row.longitude),
				rank: score,
				...(matchedAlias ? { matchedAlias } : {}),
			}
		})
	}

	async #loadAncestors(sprIDs: readonly number[], meta: CandidateMeta): Promise<Map<number, AncestorRow[]>> {
		const byID = new Map<number, AncestorRow[]>()

		if (!meta.hasAncestorTable || !sprIDs.length) return byID

		const fetchGroup = async (group: readonly number[]): Promise<AncestorRow[]> => {
			const placeholders = group.map(() => "?").join(", ")

			return this.#runner.query<AncestorRow>(
				`SELECT spr_id, parent_name, parent_placetype_id FROM candidate_ancestor WHERE spr_id IN (${placeholders}) AND is_primary = 1 ORDER BY spr_id, depth ASC`,
				group
			)
		}

		let rows: AncestorRow[]

		if (this.#ancestorParallelism > 1 && sprIDs.length > 1) {
			const laneCount = Math.min(this.#ancestorParallelism, sprIDs.length)
			const groups: number[][] = Array.from({ length: laneCount }, () => [])

			for (const [index, id] of sprIDs.entries()) {
				groups[index % laneCount]!.push(id)
			}

			const results = await Promise.all(groups.map((group) => fetchGroup(group)))

			rows = results.flat()
		} else {
			rows = await fetchGroup(sprIDs)
		}

		for (const row of rows) {
			const id = Number(row.spr_id)
			const list = byID.get(id)

			if (list) {
				list.push(row)
			} else {
				byID.set(id, [row])
			}
		}

		return byID
	}

	#parentLabelFor(
		ancestors: readonly AncestorRow[],
		placeName: string,
		placetype: string,
		country: string,
		meta: CandidateMeta
	): string {
		const rawParts: string[] = []

		for (const ancestor of ancestors) {
			const ancestorType = meta.placetypes.get(Number(ancestor.parent_placetype_id)) ?? ""

			const include =
				(ancestorType === "locality" && SUB_LOCALITY_PLACETYPES.has(placetype)) ||
				(ancestorType !== "country" && REGION_AND_COARSER_PLACETYPES.has(ancestorType))

			if (include && ancestor.parent_name && !rawParts.includes(ancestor.parent_name)) {
				rawParts.push(ancestor.parent_name)
			}
		}

		// Drop a duplicate region matching `placeName` when a distinct admin ancestor exists.
		// Keep New York as the parent of New York City because it is the sole state ancestor.
		const lowerPlace = placeName.toLowerCase()
		const hasDistinctAdmin = rawParts.some((part) => part.toLowerCase() !== lowerPlace)
		const parts = hasDistinctAdmin ? rawParts.filter((part) => part.toLowerCase() !== lowerPlace) : rawParts

		if (country && placetype !== "country" && !parts.includes(country)) {
			parts.push(country)
		}

		return parts.join(", ")
	}
}
