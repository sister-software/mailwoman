// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expandPlacetypeFilter } from "@mailwoman/codex/labels/placetype-map"
import { allowsScriptEdit1Recovery, isShortHanJapaneseToken } from "@mailwoman/codex/names/script-folds"
import {
	isODbLSyntheticPlaceID,
	isSyntheticPostcodeID,
	ODBL_SYNTHETIC_ID_RANGES,
	populationScoreUnmeasured,
	referentialFromPopulation,
} from "@mailwoman/core/resolver"
import { isPresent } from "@mailwoman/core/values/objects"
import { jaroWinkler, levenshteinSimilarity, oneEditDistance } from "@mailwoman/match/comparators"
import { weightedEditSimilarity } from "@mailwoman/match/weighted-edit"
import {
	CANDIDATE_DEL1_MAX_LENGTH,
	CANDIDATE_DEL1_TABLE,
	del1Keys,
	firstCodePoint,
} from "@mailwoman/resolver-wof-sqlite/candidate/del1/keys"
import {
	CANDIDATE_KEY_FOLD_TABLE,
	composeCandidateKeyFold,
} from "@mailwoman/resolver-wof-sqlite/candidate/key-fold/apply"
import {
	prepareStructuredRetries,
	runStructuredRetriesAsync,
} from "@mailwoman/resolver-wof-sqlite/candidate/lookup/qualifier-retry"
import type { CandidateTable } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import {
	CANDIDATE_SKEL_MAX_MATCHED_KEYS,
	CANDIDATE_SKEL_TABLE,
	candidateSkelKey,
} from "@mailwoman/resolver-wof-sqlite/candidate/skel/keys"
import { REGION_CLASS_PLACETYPES, regionQualifierProbeKeys } from "@mailwoman/resolver-wof-sqlite/labels/region"
import { type NameKey, normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	rankByPrimaryPreference,
	type RankedRow,
	regionAliasMargin,
	RERANK_FETCH,
} from "@mailwoman/resolver-wof-sqlite/ranking/primary-preference"
import { applyProximityRerank } from "@mailwoman/resolver-wof-sqlite/ranking/proximity-rerank"
import { memoizeResettable } from "@mailwoman/sdk/async/memoize"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"

import type { MailwomanLookupLike } from "#browser-cascade"
import { type RangeDatabase, tableExists } from "#httpvfs/database"
import type { SQLValue } from "#httpvfs/worker-protocol"

type CandidateProbeRow = Pick<
	CandidateTable,
	| "spr_id"
	| "name"
	| "country_id"
	| "region_id"
	| "placetype_id"
	| "latitude"
	| "longitude"
	| "min_lat"
	| "min_lon"
	| "max_lat"
	| "max_lon"
	| "neg_rank"
> &
	Partial<Pick<CandidateTable, "population" | "is_primary" | "importance" | "name_role" | "name_script">>

const CANDIDATE_PROBE_COLUMNS =
	"spr_id, name, country_id, region_id, placetype_id, latitude, longitude, min_lat, min_lon, max_lat, max_lon, neg_rank"

const OPTIONAL_CANDIDATE_COLUMNS = ["population", "is_primary", "importance", "name_role", "name_script"] as const

const DEL1_MAX_MATCHED_KEYS = 128

const EXCLUDE_ODBL_SPR_ID_SQL = ODBL_SYNTHETIC_ID_RANGES.map(() => "NOT (spr_id >= ? AND spr_id < ?)").join(" AND ")

const EXCLUDE_ODBL_SPR_ID_PARAMS: readonly number[] = ODBL_SYNTHETIC_ID_RANGES.flatMap((range) => [
	range.base,
	range.end,
])

interface CandidateCodeMaps {
	countryToID: Map<string, number>
	idToCountry: Map<number, string>
	placetypeToID: Map<string, number>
	idToPlacetype: Map<number, string>
}

/**
 * A `WHERE` clause under construction: its conditions and their positional parameters, in order.
 */
interface Conditions {
	sql: string[]
	parameters: SQLValue[]
}

function candidateWordSimilarity(a: string, b: string): number {
	return Math.max(jaroWinkler(a, b), levenshteinSimilarity(a, b), weightedEditSimilarity(a, b))
}

/**
 * Implements the browser and Cloudflare Worker place lookup over the byte-range candidate table.
 *
 * Resolves exact queries in one B-tree probe on `name_key`, applies recorded `candidate_key_fold`
 * rules, and falls back to sorted `candidate_del1` and `candidate_skel` batches on true misses.
 * Older `candidate.db` files lacking those tables skip the missing fallback tables without throwing.
 */
export class WOFCandidateTableLookup implements MailwomanLookupLike {
	readonly #database: RangeDatabase
	readonly #ownsDatabase: boolean

	constructor(database: RangeDatabase, options: { ownsDatabase?: boolean } = {}) {
		this.#database = database
		this.#ownsDatabase = options.ownsDatabase ?? true
	}

	/**
	 * Closes the database handle when this lookup owns it.
	 *
	 * A host that shares one `RangeDatabase` across multiple wrappers constructs this
	 * lookup with `{ ownsDatabase: false }` and closes the database directly.
	 */
	close(): void {
		if (this.#ownsDatabase) {
			this.#database.close?.()
		}
	}

	readonly #postalCityPresent = memoizeResettable(() => tableExists(this.#database, "postal_city_candidate"))

	readonly #candidateAncestorPresent = memoizeResettable(() => tableExists(this.#database, "candidate_ancestor"))

	readonly #del1Present = memoizeResettable(() => tableExists(this.#database, CANDIDATE_DEL1_TABLE))

	readonly #skelPresent = memoizeResettable(() => tableExists(this.#database, CANDIDATE_SKEL_TABLE))

	readonly #queryKeyFold = memoizeResettable(async (): Promise<(key: NameKey) => NameKey> => {
		if (!(await tableExists(this.#database, CANDIDATE_KEY_FOLD_TABLE))) {
			return (key) => key
		}

		const rows = await this.#database.query<{ fold: string }>(
			`SELECT fold FROM ${CANDIDATE_KEY_FOLD_TABLE} ORDER BY fold`
		)

		return composeCandidateKeyFold(rows.map((row) => String(row.fold)))
	})

	readonly #optionalColumnSet = memoizeResettable(async (): Promise<ReadonlySet<string>> => {
		const rows = await this.#database.query<{ name: string }>("SELECT name FROM pragma_table_info('candidate')")

		return new Set(rows.map((row) => row.name))
	})

	readonly #optionalColumns = memoizeResettable(async (): Promise<string> => {
		const present = await this.#optionalColumnSet()

		return OPTIONAL_CANDIDATE_COLUMNS.filter((column) => present.has(column))
			.map((column) => `, ${column}`)
			.join("")
	})

	readonly #codeMaps = memoizeResettable(async (): Promise<CandidateCodeMaps> => {
		const [countries, placetypes] = await Promise.all([
			this.#database.query<{ id: number; code: string }>("SELECT id, code FROM country_codes"),
			this.#database.query<{ id: number; placetype: string }>("SELECT id, placetype FROM placetype_codes"),
		])

		const countryToID = new Map<string, number>()
		const idToCountry = new Map<number, string>()

		for (const row of countries) {
			const code = row.code.toUpperCase()

			countryToID.set(code, row.id)
			idToCountry.set(row.id, code)
		}

		const placetypeToID = new Map<string, number>()
		const idToPlacetype = new Map<number, string>()

		for (const row of placetypes) {
			placetypeToID.set(row.placetype, row.id)
			idToPlacetype.set(row.id, row.placetype)
		}

		return { countryToID, idToCountry, placetypeToID, idToPlacetype }
	})

	/**
	 * Fetches code tables, key folds, column metadata, and one probe during idle time.
	 */
	async warmUp(): Promise<void> {
		await Promise.all([this.#codeMaps(), this.#optionalColumns(), this.#postalCityPresent(), this.#queryKeyFold()])

		await this.#database.query("SELECT spr_id FROM candidate WHERE name_key = ? ORDER BY neg_rank ASC LIMIT 3", [
			"springfield",
		])
	}

	/**
	 * Returns the primary region ancestor name (such as `"New York"`) for `sprID`
	 * from `candidate_ancestor`, or `null` when unavailable.
	 */
	async regionNameForPlace(sprID: number): Promise<string | null> {
		if (!Number.isSafeInteger(sprID) || sprID <= 0) return null

		if (!(await this.#candidateAncestorPresent())) return null

		const { placetypeToID } = await this.#codeMaps()
		const regionPlacetypeID = placetypeToID.get("region")

		if (typeof regionPlacetypeID !== "number") return null

		const [row] = await this.#database.query<{ parent_name: string }>(
			"SELECT parent_name FROM candidate_ancestor WHERE spr_id = ? AND parent_placetype_id = ? ORDER BY depth ASC LIMIT 1",
			[sprID, regionPlacetypeID]
		)

		const name = typeof row?.parent_name === "string" ? row.parent_name.trim() : ""

		return name || null
	}

	/**
	 * Returns recorded ancestor rows for `sprID` from `candidate_ancestor`, deepest-first.
	 */
	async ancestorsForPlace(
		sprID: number
	): Promise<Array<{ id: number; name: string; placetype: string; isPrimary: boolean }>> {
		if (!Number.isSafeInteger(sprID) || sprID <= 0) return []

		if (!(await this.#candidateAncestorPresent())) return []

		const { idToPlacetype } = await this.#codeMaps()

		const rows = await this.#database.query<{
			parent_spr_id: number
			parent_placetype_id: number
			parent_name: string
			is_primary: number
		}>(
			"SELECT parent_spr_id, parent_placetype_id, parent_name, is_primary FROM candidate_ancestor WHERE spr_id = ? ORDER BY depth ASC",
			[sprID]
		)

		return rows.map((row) => ({
			id: Number(row.parent_spr_id),
			name: String(row.parent_name),
			placetype: idToPlacetype.get(Number(row.parent_placetype_id)) ?? "",
			isPrimary: Number(row.is_primary) !== 0,
		}))
	}

	async #del1MatchedNameKeys(
		nameKey: NameKey,
		hasCountryEvidence: boolean,
		queryKeyFold: (key: NameKey) => NameKey
	): Promise<string[]> {
		if (isShortHanJapaneseToken(nameKey)) return []

		const queryDelKeys = del1Keys(nameKey, CANDIDATE_DEL1_MAX_LENGTH + 1)

		if (!queryDelKeys.length) return []

		const placeholders = queryDelKeys.map(() => "?").join(", ")

		const hits = await this.#database.query<{ name_key: string }>(
			`SELECT DISTINCT name_key FROM ${CANDIDATE_DEL1_TABLE} WHERE del_key IN (${placeholders})`,
			queryDelKeys
		)

		const queryFirst = firstCodePoint(nameKey)
		const matched = new Set<string>()

		for (const hit of hits) {
			const nk = queryKeyFold(String(hit.name_key) as NameKey)

			if (nk === nameKey || matched.has(nk)) continue

			if (!allowsScriptEdit1Recovery(nameKey, nk)) continue

			if (oneEditDistance(nameKey, nk) > 1) continue

			if (!hasCountryEvidence && firstCodePoint(nk) !== queryFirst) continue

			matched.add(nk)
		}

		const keys = [...matched]

		if (keys.length <= DEL1_MAX_MATCHED_KEYS) return keys

		return keys
			.map((nk) => ({ nk, s: candidateWordSimilarity(nameKey, nk) }))
			.toSorted((left, right) => right.s - left.s)
			.slice(0, DEL1_MAX_MATCHED_KEYS)
			.map((entry) => entry.nk)
	}

	async #skelMatchedNameKeys(nameKey: NameKey, queryKeyFold: (key: NameKey) => NameKey): Promise<string[]> {
		const skel = candidateSkelKey(nameKey)

		if (!skel) return []

		const hits = await this.#database.query<{ name_key: string }>(
			`SELECT name_key FROM ${CANDIDATE_SKEL_TABLE} WHERE name_skel = ? LIMIT ${CANDIDATE_SKEL_MAX_MATCHED_KEYS + 1}`,
			[skel]
		)

		if (hits.length > CANDIDATE_SKEL_MAX_MATCHED_KEYS) return []

		const matched = new Set<string>()

		for (const hit of hits) {
			const nk = queryKeyFold(String(hit.name_key) as NameKey)

			if (nk === nameKey || matched.has(nk)) continue
			matched.add(nk)
		}

		return [...matched]
			.map((nk) => ({ nk, s: weightedEditSimilarity(nameKey, nk) }))
			.toSorted((left, right) => right.s - left.s)
			.map((entry) => entry.nk)
	}

	async #ancestorIDsOf(sprID: number): Promise<Set<number>> {
		const ids = new Set<number>()

		if (!(await this.#candidateAncestorPresent())) return ids

		const rows = await this.#database.query<{ parent_spr_id: number }>(
			"SELECT parent_spr_id FROM candidate_ancestor WHERE spr_id = ?",
			[sprID]
		)

		for (const row of rows) {
			ids.add(Number(row.parent_spr_id))
		}

		return ids
	}

	async #regionIDsOfPlace(placeID: number, regionPlacetypeID: number | undefined): Promise<Set<number>> {
		const ids = new Set<number>()

		if (typeof regionPlacetypeID !== "number") return ids

		if (await this.#candidateAncestorPresent()) {
			const rows = await this.#database.query<{ parent_spr_id: number }>(
				"SELECT parent_spr_id FROM candidate_ancestor WHERE spr_id = ? AND parent_placetype_id = ?",
				[placeID, regionPlacetypeID]
			)

			for (const row of rows) {
				ids.add(Number(row.parent_spr_id))
			}
		}

		if (!ids.size) {
			const [selfRow] = await this.#database.query<{ placetype_id: number }>(
				"SELECT placetype_id FROM candidate WHERE spr_id = ? ORDER BY is_primary DESC LIMIT 1",
				[placeID]
			)

			if (selfRow && Number(selfRow.placetype_id) === regionPlacetypeID) {
				ids.add(placeID)
			}
		}

		return ids
	}

	async #qualifierRegionIDs(
		qualifier: string,
		country: string | null,
		placetypeToID: ReadonlyMap<string, number>,
		queryKeyFold: (key: NameKey) => NameKey,
		excludeOSMSources = false
	): Promise<Set<number>> {
		const ids = new Set<number>()

		const bandIDs = [...REGION_CLASS_PLACETYPES, "country"]
			.map((placetype) => placetypeToID.get(placetype))
			.filter((id): id is number => typeof id === "number")

		if (!bandIDs.length) return ids

		const placeholders = bandIDs.map(() => "?").join(", ")
		const odblClause = excludeOSMSources ? ` AND ${EXCLUDE_ODBL_SPR_ID_SQL}` : ""
		const odblParams = excludeOSMSources ? EXCLUDE_ODBL_SPR_ID_PARAMS : []

		for (const key of regionQualifierProbeKeys(qualifier, country)) {
			if (!key) continue

			const rows = await this.#database.query<{ spr_id: number }>(
				`SELECT DISTINCT spr_id FROM candidate WHERE name_key = ? AND placetype_id IN (${placeholders})${odblClause} LIMIT 8`,
				[queryKeyFold(key as NameKey), ...bandIDs, ...odblParams]
			)

			for (const row of rows) {
				ids.add(Number(row.spr_id))
			}
		}

		return ids
	}

	async #rowContainedInIDs(row: CandidateProbeRow, containerIDs: ReadonlySet<number>): Promise<boolean> {
		const sprID = Number(row.spr_id)

		if (containerIDs.has(sprID)) return true

		if (row.region_id > 0 && containerIDs.has(Number(row.region_id))) return true

		const ancestors = await this.#ancestorIDsOf(sprID)

		for (const id of containerIDs) {
			if (ancestors.has(id)) return true
		}

		return false
	}

	async #qualifierPlaceCoordinates(
		placeQualifier: string,
		countryID: number | undefined,
		queryKeyFold: (key: NameKey) => NameKey,
		excludeOSMSources = false
	): Promise<{ lat: number; lon: number } | null> {
		const key = queryKeyFold(normalizeLocalityForKey(placeQualifier))

		if (!key) return null

		const odblClause = excludeOSMSources ? ` AND ${EXCLUDE_ODBL_SPR_ID_SQL}` : ""
		const odblParams = excludeOSMSources ? EXCLUDE_ODBL_SPR_ID_PARAMS : []

		const [row] =
			typeof countryID === "number"
				? await this.#database.query<{ latitude: number; longitude: number }>(
						`SELECT latitude, longitude FROM candidate WHERE name_key = ? AND country_id = ? AND is_primary = 1${odblClause} ORDER BY neg_rank ASC LIMIT 1`,
						[key, countryID, ...odblParams]
					)
				: await this.#database.query<{ latitude: number; longitude: number }>(
						`SELECT latitude, longitude FROM candidate WHERE name_key = ? AND is_primary = 1${odblClause} ORDER BY neg_rank ASC LIMIT 1`,
						[key, ...odblParams]
					)

		if (!row || (row.latitude === 0 && row.longitude === 0)) return null

		return { lat: Number(row.latitude), lon: Number(row.longitude) }
	}

	async #filterContainedByQualifierName(
		rows: Array<RankedRow<CandidateProbeRow>>,
		qualifier: string,
		country: string | null,
		placetypeToID: ReadonlyMap<string, number>,
		queryKeyFold: (key: NameKey) => NameKey,
		excludeOSMSources = false
	): Promise<Array<RankedRow<CandidateProbeRow>>> {
		const ids = await this.#qualifierRegionIDs(qualifier, country, placetypeToID, queryKeyFold, excludeOSMSources)

		if (!ids.size) return rows

		const contained: Array<RankedRow<CandidateProbeRow>> = []

		for (const row of rows) {
			if (await this.#rowContainedInIDs(row, ids)) {
				contained.push(row)
			}
		}

		return contained.length ? contained : rows
	}

	async findPlace(
		query: Parameters<MailwomanLookupLike["findPlace"]>[0]
	): Promise<Awaited<ReturnType<MailwomanLookupLike["findPlace"]>>> {
		let text = (query.text ?? "").trim()

		if (!text) return []

		const requestedPlacetypes = query.placetype
			? (Array.isArray(query.placetype) ? query.placetype : [query.placetype]).filter(isPresent)
			: []

		const wantsPostcode = requestedPlacetypes.includes("postalcode")

		if (wantsPostcode) {
			text = text.replaceAll(/\s+/g, "")
		}

		const queryKeyFold = await this.#queryKeyFold()
		const nameKey = queryKeyFold(normalizeLocalityForKey(text))

		if (!nameKey) return []

		const effectiveCountry = query.country?.toUpperCase() ?? null

		const preparedRetries = prepareStructuredRetries(
			text,
			nameKey,
			wantsPostcode,
			effectiveCountry,
			query.parentQualifierID,
			queryKeyFold
		)

		const wantsLocality =
			requestedPlacetypes.length === 0 || expandPlacetypeFilter(requestedPlacetypes).includes("locality")

		const excludeOSMSources = query.excludeOSMSources === true

		if (query.postcode && wantsLocality && (await this.#postalCityPresent())) {
			const [hit] = await this.#database.query<{ spr_id: number; name: string; latitude: number; longitude: number }>(
				"SELECT spr_id, name, latitude, longitude FROM postal_city_candidate WHERE name_key = ? AND postcode = ? LIMIT 1",
				[nameKey, query.postcode.trim()]
			)

			if (hit && !(excludeOSMSources && isODbLSyntheticPlaceID(Number(hit.spr_id)))) {
				return [
					{
						id: Number(hit.spr_id),
						name: String(hit.name ?? ""),
						placetype: "locality",
						country: query.country?.toUpperCase(),
						lat: Number(hit.latitude),
						lon: Number(hit.longitude),
						score: 1,
						exactMatch: true,
						bbox: null,
					},
				]
			}
		}

		const limit = Math.max(1, query.limit ?? 10)

		const [{ countryToID, idToCountry, placetypeToID, idToPlacetype }, optionalCols, optionalColSet] =
			await Promise.all([this.#codeMaps(), this.#optionalColumns(), this.#optionalColumnSet()])

		const filters: Conditions = { sql: [], parameters: [] }
		let queryCountryID: number | undefined

		if (query.country) {
			const countryID = countryToID.get(query.country.toUpperCase())

			if (typeof countryID !== "number") return []
			queryCountryID = countryID
			filters.sql.push("country_id = ?")
			filters.parameters.push(countryID)
		}

		if (requestedPlacetypes.length) {
			const placetypeIDs = expandPlacetypeFilter(requestedPlacetypes)
				.map((placetype) => placetypeToID.get(placetype))
				.filter((id) => typeof id === "number")

			if (!placetypeIDs.length) return []
			filters.sql.push(`placetype_id IN (${placetypeIDs.map(() => "?").join(", ")})`)
			filters.parameters.push(...placetypeIDs)
		}

		if (query.bbox) {
			const { minLat, maxLat, minLon, maxLon } = query.bbox

			filters.sql.push("latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?")
			filters.parameters.push(Number(minLat), Number(maxLat), Number(minLon), Number(maxLon))
		}

		if (query.primaryOnly && optionalColSet.has("is_primary")) {
			filters.sql.push("is_primary = 1")
		}

		if (query.excludeNameRoles?.length && optionalColSet.has("name_role")) {
			filters.sql.push(`(name_role IS NULL OR name_role NOT IN (${query.excludeNameRoles.map(() => "?").join(", ")}))`)
			filters.parameters.push(...query.excludeNameRoles)
		}

		if (query.script?.trim() && optionalColSet.has("name_script")) {
			filters.sql.push("name_script = ?")
			filters.parameters.push(query.script.trim())
		}

		if (excludeOSMSources) {
			filters.sql.push(EXCLUDE_ODBL_SPR_ID_SQL)
			filters.parameters.push(...EXCLUDE_ODBL_SPR_ID_PARAMS)
		}

		const regionParentID = query.parentID || null
		const parentIDSet = regionParentID !== null ? new Set([regionParentID]) : null

		const parentQualifierRegionIDs =
			typeof query.parentQualifierID === "number"
				? await this.#regionIDsOfPlace(query.parentQualifierID, placetypeToID.get("region"))
				: null

		const statedRegionQualifierIDs = query.regionQualifier?.trim()
			? await this.#qualifierRegionIDs(
					query.regionQualifier.trim(),
					query.country ?? null,
					placetypeToID,
					queryKeyFold,
					excludeOSMSources
				)
			: null

		const filterByParentConstraint = async (
			candidates: Array<RankedRow<CandidateProbeRow>>,
			activeRegionID: number | null
		): Promise<Array<RankedRow<CandidateProbeRow>>> => {
			if (
				!(regionParentID !== null && activeRegionID === null) &&
				!parentQualifierRegionIDs?.size &&
				!statedRegionQualifierIDs?.size
			) {
				return candidates
			}

			const kept: Array<RankedRow<CandidateProbeRow>> = []

			for (const row of candidates) {
				if (regionParentID !== null && activeRegionID === null && !(await this.#rowContainedInIDs(row, parentIDSet!))) {
					continue
				}

				if (parentQualifierRegionIDs?.size) {
					const rowRegionID = Number(row.region_id)

					if (rowRegionID > 0 && !parentQualifierRegionIDs.has(rowRegionID)) continue
				}

				if (statedRegionQualifierIDs?.size && !(await this.#rowContainedInIDs(row, statedRegionQualifierIDs))) {
					continue
				}

				kept.push(row)
			}

			return kept
		}

		const selectPrefix = `SELECT ${CANDIDATE_PROBE_COLUMNS}${optionalCols} FROM candidate WHERE `

		const probe = async (key: string, regionID: number | null): Promise<Array<RankedRow<CandidateProbeRow>>> => {
			const conds = ["name_key = ?", ...filters.sql]
			const params: SQLValue[] = [key, ...filters.parameters]

			if (regionID !== null) {
				conds.push("region_id = ?")
				params.push(regionID)
			}

			const sql = `${selectPrefix}${conds.join(" AND ")} ORDER BY neg_rank ASC LIMIT ?`

			const fetched = await this.#database.query<CandidateProbeRow>(sql, [...params, Math.max(limit, RERANK_FETCH)])

			return regionID === null
				? rankByPrimaryPreference(fetched, limit, undefined, idToPlacetype, true)
				: rankByPrimaryPreference(fetched, limit, regionAliasMargin, idToPlacetype)
		}

		const probeKeys = async (
			keys: readonly string[],
			regionID: number | null
		): Promise<Array<RankedRow<CandidateProbeRow>>> => {
			if (!keys.length) return []

			if (keys.length === 1) return probe(keys[0]!, regionID)

			const placeholders = keys.map(() => "?").join(", ")
			const conds = [`name_key IN (${placeholders})`, ...filters.sql]
			const params: SQLValue[] = [...keys, ...filters.parameters]

			if (regionID !== null) {
				conds.push("region_id = ?")
				params.push(regionID)
			}

			const sql = `${selectPrefix}${conds.join(" AND ")} ORDER BY neg_rank ASC LIMIT ?`

			const fetched = await this.#database.query<CandidateProbeRow>(sql, [...params, Math.max(limit, RERANK_FETCH)])

			const bySPR = new Map<number, CandidateProbeRow>()

			for (const row of fetched) {
				const sprID = Number(row.spr_id)
				const prev = bySPR.get(sprID)

				if (!prev || (prev.is_primary !== 1 && row.is_primary === 1)) {
					bySPR.set(sprID, row)
				}
			}

			return regionID === null
				? rankByPrimaryPreference([...bySPR.values()], limit, undefined, idToPlacetype, true)
				: rankByPrimaryPreference([...bySPR.values()], limit, regionAliasMargin, idToPlacetype)
		}

		let qualifierBiasPoint: { lat: number; lon: number; weight: number } | null = null

		const cascade = async (regionID: number | null): Promise<Array<RankedRow<CandidateProbeRow>>> => {
			let rows = await probe(nameKey, regionID)

			const hasCountryEvidence = Boolean(
				query.country ||
				query.bbox ||
				regionID !== null ||
				regionParentID !== null ||
				typeof query.parentQualifierID === "number"
			)

			if (!rows.length && !wantsPostcode) {
				const retried = await runStructuredRetriesAsync(
					nameKey,
					preparedRetries,
					{
						regionID,
						limit,
						idToPlacetype,
						primaryOnly: Boolean(query.primaryOnly),
						hasCountryEvidence,
					},
					{
						probe,
						filterByParent: filterByParentConstraint,
						// country-branch: `regionName` is populated only by German regional postal disambiguators.
						filterByRegionName: (candidates, regionName) =>
							this.#filterContainedByQualifierName(
								candidates,
								regionName,
								effectiveCountry ?? "DE",
								placetypeToID,
								queryKeyFold,
								excludeOSMSources
							),
						filterByPlaceContainer: (candidates, placeQualifier) =>
							this.#filterContainedByQualifierName(
								candidates,
								placeQualifier,
								effectiveCountry,
								placetypeToID,
								queryKeyFold,
								excludeOSMSources
							),
						placeCoordinates: (placeQualifier) =>
							this.#qualifierPlaceCoordinates(placeQualifier, queryCountryID, queryKeyFold, excludeOSMSources),
					}
				)

				rows = retried.rows

				if (retried.qualifierBiasPoint) {
					qualifierBiasPoint = retried.qualifierBiasPoint
				}
			}

			// Typo-tolerant and skeleton fallback for true name misses only, skipping postcodes.
			if (!rows.length && !query.exactOnly && !wantsPostcode) {
				const [hasDel1, hasSkel] = await Promise.all([this.#del1Present(), this.#skelPresent()])

				if (hasDel1 || hasSkel) {
					const existing = excludeOSMSources
						? await this.#database.query<{ found: number }>(
								`SELECT 1 AS found FROM candidate WHERE name_key = ? AND ${EXCLUDE_ODBL_SPR_ID_SQL} LIMIT 1`,
								[nameKey, ...EXCLUDE_ODBL_SPR_ID_PARAMS]
							)
						: await this.#database.query<{ found: number }>(
								"SELECT 1 AS found FROM candidate WHERE name_key = ? LIMIT 1",
								[nameKey]
							)

					if (!existing.length) {
						const fuzzyHasCountryEvidence = Boolean(query.country || query.bbox || regionID !== null)

						if (hasDel1) {
							const matchedKeys = await this.#del1MatchedNameKeys(nameKey, fuzzyHasCountryEvidence, queryKeyFold)

							if (matchedKeys.length) {
								rows = (await probeKeys(matchedKeys, regionID)).map((row) => ({ ...row, fuzzy: true }))
							}
						}

						if (!rows.length && hasSkel) {
							const skelKeys = await this.#skelMatchedNameKeys(nameKey, queryKeyFold)

							if (skelKeys.length) {
								rows = (await probeKeys(skelKeys, regionID)).map((row) => ({ ...row, fuzzy: true }))
							}
						}
					}
				}
			}

			return rows
		}

		let rows = await cascade(regionParentID)

		if (!rows.length && regionParentID !== null) {
			rows = await cascade(null)
		}

		const candidates = rows.map((row) => {
			const hasBbox = row.min_lat != null && row.max_lat != null && row.min_lon != null && row.max_lon != null

			return {
				id: Number(row.spr_id),
				name: String(row.name ?? ""),
				placetype: idToPlacetype.get(Number(row.placetype_id)) ?? "",

				country: idToCountry.get(Number(row.country_id)),
				lat: Number(row.latitude),
				lon: Number(row.longitude),

				score: -(row.neg_rank as number),
				// An artifact without the population column can't say whether `neg_rank` measured a population.
				...("population" in row && !(typeof row.population === "number" && row.population > 0)
					? { scoreUnmeasured: populationScoreUnmeasured(null, Number(row.neg_rank)) }
					: {}),
				prominence: -Number(row.effectiveNegRank),

				exactMatch: !row.demoted && !row.fuzzy,
				...(row.fuzzy ? { fuzzyMatch: true as const } : {}),
				...(row.is_primary === 0 ? { matchedAlias: true as const } : {}),

				...(typeof row.population === "number" && row.population > 0
					? { population: row.population, referential: referentialFromPopulation(row.population) }
					: {}),
				...(typeof row.importance === "number" && Number.isFinite(row.importance)
					? { importance: row.importance }
					: {}),
				...(typeof row.name_role === "string" ? { nameRole: row.name_role } : {}),
				bbox: hasBbox
					? {
							minLat: Number(row.min_lat),
							maxLat: Number(row.max_lat),
							minLon: Number(row.min_lon),
							maxLon: Number(row.max_lon),
						}
					: null,
			}
		})

		if (query.bias && query.bias.length) {
			applyProximityRerank(candidates, query.bias)
		} else if (qualifierBiasPoint && candidates.length > 1) {
			applyProximityRerank(candidates, [qualifierBiasPoint])
		}

		return candidates
	}
}

/**
 * Looks up a place's GeoJSON geometry by id in a range-read polygon database.
 */
export function makeRangePolygonLookup(database: RangeDatabase) {
	return {
		async get(id: number): Promise<unknown | null> {
			const numericID = Number(id)

			if (isSyntheticPostcodeID(numericID)) return null

			const [row] = await database.query<{ geom: string }>("SELECT geom FROM polygons WHERE id = ?", [numericID])

			if (!row) return null

			return tryParsingJSON(String(row.geom))
		},
	}
}
