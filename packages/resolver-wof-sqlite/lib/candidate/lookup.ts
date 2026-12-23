// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expandPlacetypeFilter } from "@mailwoman/codex/labels/placetype-map"
import { type Ancestor, type GazetteerArtifactCoverage, isSyntheticPostcodeID } from "@mailwoman/core/resolver"
import { refuseMissingOutcomeTables } from "@mailwoman/core/resolver/outcome"
import { allRows } from "@mailwoman/core/utils"
import { levenshteinSimilarity } from "@mailwoman/match/comparators"
import { partitionByContainment } from "@mailwoman/resolver"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { SQLiteLookup, type SQLiteLookupOptions } from "@mailwoman/sqlite/lookup"

import {
	CANDIDATE_ANCESTOR_TABLE,
	CANDIDATE_INTERVAL_TABLE,
	intervalContains,
	type CandidateAncestorTable,
	type IntervalLabel,
} from "#candidate/ancestors/schema"
import { readGazetteerCoverageManifest } from "#candidate/coverage-manifest"
import { CANDIDATE_DEL1_TABLE } from "#candidate/del1/keys"
import { CANDIDATE_FTS_TABLE } from "#candidate/fts"
import { candidateQueryKeyFold } from "#candidate/key-fold"
import {
	type CandidateRow,
	compileQueryFilters,
	dedupeCandidateRowsBySPR,
	formatAncestorLineage,
	formatCandidateRow,
	formatPostalCityCandidate,
} from "#candidate/lookup/format"
import {
	ftsTrigramQuery,
	matchDel1NameKeys,
	matchSkeletonNameKeys,
	wordCount,
	wordFuzzySimilarity,
} from "#candidate/lookup/fuzzy"
import {
	buildContainmentRetryKeys,
	type ContainmentRetryKey,
	prepareStructuredRetries,
	runStructuredRetriesSync,
} from "#candidate/lookup/qualifier-retry"
import {
	CANDIDATE_SITELINKS_TABLE,
	type CandidateDatabase,
	type CountryCodeTable,
	type PlacetypeCodeTable,
} from "#candidate/schema"
import { CANDIDATE_SKEL_MAX_MATCHED_KEYS, CANDIDATE_SKEL_TABLE } from "#candidate/skel/keys"
import {
	POSTAL_CITY_CANDIDATE_TABLE,
	type PostalCityCandidateTable,
} from "#labels/locality/postal-city/candidate-schema"
import { extractSlashSegments, isGermanPostalCountry, parseLocalityQualifier } from "#labels/locality/qualifier"
import { REGION_CLASS_PLACETYPES, regionQualifierProbeKeys } from "#labels/region"
import { type NameKey, normalizeLocalityForKey } from "#labels/street/normalize"
import type { FindPlaceQuery, PlaceCandidate, PlaceLookup } from "#lookup/types"
import { missingOutcomeTablesIn, OutcomeMembershipReader, outcomeAdmitPredicate } from "#outcome/memberships"
import { rankByPrimaryPreference, type RankedRow, regionAliasMargin, RERANK_FETCH } from "#ranking/primary-preference"
import { applyProximityRerank } from "#ranking/proximity-rerank"
import { hasColumn, hasTable } from "#sqlite-utils"

/**
 * A {@link PlaceCandidate} extended with cross-layer sitelink prominence when recorded.
 */
export type CandidatePlace = PlaceCandidate & {
	sitelinkProminence?: number | null
}

/**
 * Database path or caller-held connection for {@link WOFCandidateTableLookup}.
 */
export type WOFCandidateTableLookupOpts = SQLiteLookupOptions<CandidateDatabase>

/**
 * What a containment re-rank needs beside the rows: the keys to inject contained
 * misses from and the shape filters the initial probe applied.
 */
interface ContainmentOptions {
	nameKey: NameKey
	retryKeys: readonly ContainmentRetryKey[]
	shapeFilters: string[]
	shapeParams: Array<string | number>
	bandShapeFilters: string[]
	bandShapeParams: Array<string | number>
	limit: number
	/**
	 * The outcome filter's predicate, also among `shapeFilters`, for the injections
	 * that skip the shape filters.
	 */
	outcomeFilter: { sql: string; params: number[] } | null
}

const FUZZY_FETCH = 40

const WORD_FUZZY_MIN = 0.85

/**
 * Minimum normalized edit similarity (`1 - editDist / maxLen`) for an FTS fuzzy hit.
 *
 * Jaro-Winkler inflates shared-prefix pairs of very different lengths
 * (for example, an 8-syllable Korean phrase matching a 3-syllable city name,
 * or a 6-character word matching a 4-character exonym with 2 trailing deletions).
 * An edit-similarity floor of 0.70 allows 1-edit typos from 4 characters
 * and 2-edit typos from 7 characters while blocking prefix hijacks.
 */
const FTS_FUZZY_MIN_LEVENSHTEIN = 0.7

const FTS_FUZZY_MAX_LENGTH_DELTA = 2

const FTS_FUZZY_MIN_KEY_LENGTH = 4

const FTS_FUZZY_UNSCOPED_MIN_POP = 5000

const FTS_UNCONDITIONAL_PLACETYPES: ReadonlySet<string> = new Set(["country", "region", "macroregion"])

/**
 * Node {@link PlaceLookup} over `candidate.db`.
 */
export class WOFCandidateTableLookup extends SQLiteLookup<CandidateDatabase> implements PlaceLookup {
	readonly #countryToID = new Map<string, number>()
	readonly #idToCountry = new Map<number, string>()
	readonly #placetypeToID = new Map<string, number>()
	readonly #idToPlacetype = new Map<number, string>()

	readonly #postalCityProbe: ReturnType<DatabaseClient["prepare"]> | undefined

	readonly #hasDel1Table: boolean
	readonly #del1Probes = new Map<number, ReturnType<DatabaseClient["prepare"]>>()
	readonly #skelProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #ftsProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	/**
	 * Prepared unfiltered `name_key` existence probe, so fuzzy fallback runs only for true name misses.
	 */
	readonly #nameKeyExistsProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #countriesForNameProbe: ReturnType<DatabaseClient["prepare"]>

	readonly artifactCoverage: GazetteerArtifactCoverage | null

	readonly #importanceSelect: string

	readonly #hasNameRole: boolean

	readonly #roleSelect: string

	readonly #hasNameScript: boolean

	readonly #variantSelect: string

	readonly #ancestorsProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #hasAncestorPrimary: boolean
	readonly #ancestorsCache = new Map<number, Ancestor[]>()

	readonly #intervalProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #intervalCache = new Map<number, IntervalLabel | null>()

	readonly #qualifierProbe: ReturnType<DatabaseClient["prepare"]> | undefined

	readonly #placeQualifierCoordProbe: ReturnType<DatabaseClient["prepare"]>
	readonly #placeQualifierCoordInCountryProbe: ReturnType<DatabaseClient["prepare"]>

	#placeProbe: ReturnType<DatabaseClient["prepare"]> | undefined

	readonly #missingOutcomeTables: readonly string[]
	readonly #outcomes: OutcomeMembershipReader | null
	readonly #wikidataProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	readonly #sitelinkProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	/**
	 * The folds the artifact recorded for its `name_key` column, applied to every query key.
	 */
	readonly #queryKeyFold: (key: NameKey) => NameKey
	/**
	 * Ancestor lineage accessor, nearest-first, present only when the artifact supports it.
	 */
	readonly ancestors: ((id: number | string) => Ancestor[]) | undefined

	constructor(opts: WOFCandidateTableLookupOpts) {
		super(opts)

		this.#queryKeyFold = candidateQueryKeyFold(this.database)

		for (const r of allRows<CountryCodeTable>(this.database.prepare("SELECT id, code FROM country_codes"))) {
			const code = String(r.code).toUpperCase()
			this.#countryToID.set(code, Number(r.id))
			this.#idToCountry.set(Number(r.id), code)
		}

		for (const r of allRows<PlacetypeCodeTable>(this.database.prepare("SELECT id, placetype FROM placetype_codes"))) {
			this.#placetypeToID.set(String(r.placetype), Number(r.id))
			this.#idToPlacetype.set(Number(r.id), String(r.placetype))
		}

		if (hasTable(this.database, POSTAL_CITY_CANDIDATE_TABLE)) {
			this.#postalCityProbe = this.database.prepare(
				`SELECT spr_id, name, latitude, longitude FROM ${POSTAL_CITY_CANDIDATE_TABLE} WHERE name_key = ? AND postcode = ? LIMIT 1`
			)
		}

		this.#hasDel1Table = hasTable(this.database, CANDIDATE_DEL1_TABLE)

		if (hasTable(this.database, CANDIDATE_SKEL_TABLE)) {
			this.#skelProbe = this.database.prepare(
				`SELECT name_key FROM ${CANDIDATE_SKEL_TABLE} WHERE name_skel = ? LIMIT ${CANDIDATE_SKEL_MAX_MATCHED_KEYS + 1}`
			)
		}

		if (hasTable(this.database, CANDIDATE_FTS_TABLE)) {
			this.#ftsProbe = this.database.prepare(
				`SELECT name_key FROM ${CANDIDATE_FTS_TABLE} WHERE ${CANDIDATE_FTS_TABLE} MATCH ? ORDER BY bm25(${CANDIDATE_FTS_TABLE}) LIMIT ?`
			)
		}

		if (this.#hasDel1Table || this.#skelProbe || this.#ftsProbe) {
			this.#nameKeyExistsProbe = this.database.prepare("SELECT 1 FROM candidate WHERE name_key = ? LIMIT 1")
		}

		this.#countriesForNameProbe = this.database.prepare("SELECT DISTINCT country_id FROM candidate WHERE name_key = ?")

		this.#placeQualifierCoordProbe = this.database.prepare(
			"SELECT latitude, longitude FROM candidate WHERE name_key = ? AND is_primary = 1 ORDER BY neg_rank ASC LIMIT 1"
		)

		this.#placeQualifierCoordInCountryProbe = this.database.prepare(
			"SELECT latitude, longitude FROM candidate WHERE name_key = ? AND country_id = ? AND is_primary = 1 ORDER BY neg_rank ASC LIMIT 1"
		)

		// Optional columns are detected once here for hot-path reads.
		this.#importanceSelect = hasColumn(this.database, "candidate", "importance") ? ", importance" : ""
		this.#hasNameRole = hasColumn(this.database, "candidate", "name_role")
		this.#roleSelect = this.#hasNameRole ? ", name_role" : ""
		this.#hasNameScript = hasColumn(this.database, "candidate", "name_script")

		const hasNameKind = hasColumn(this.database, "candidate", "name_kind")
		const hasNameAttestation = hasColumn(this.database, "candidate", "name_attestation")

		this.#variantSelect = [
			this.#hasNameScript ? ", name_script" : "",
			hasNameKind ? ", name_kind" : "",
			hasNameAttestation ? ", name_attestation" : "",
		].join("")

		if (hasTable(this.database, CANDIDATE_ANCESTOR_TABLE)) {
			this.#hasAncestorPrimary = hasColumn(this.database, CANDIDATE_ANCESTOR_TABLE, "is_primary")

			this.#ancestorsProbe = this.database.prepare(
				`SELECT parent_spr_id, parent_placetype_id, parent_name${this.#hasAncestorPrimary ? ", is_primary" : ""}` +
					` FROM ${CANDIDATE_ANCESTOR_TABLE} WHERE spr_id = ? ORDER BY depth ASC`
			)

			this.ancestors = (id) => this.#ancestorLineage(id)
		} else {
			this.#hasAncestorPrimary = false
		}

		if (this.#ancestorsProbe && hasTable(this.database, CANDIDATE_INTERVAL_TABLE)) {
			this.#intervalProbe = this.database.prepare(`SELECT pre, post FROM ${CANDIDATE_INTERVAL_TABLE} WHERE spr_id = ?`)

			const bandIDs = [...REGION_CLASS_PLACETYPES, "country"]
				.map((placetype) => this.#placetypeToID.get(placetype))
				.filter((id) => typeof id === "number")

			if (bandIDs.length) {
				this.#qualifierProbe = this.database.prepare(
					`SELECT DISTINCT spr_id FROM candidate WHERE name_key = ? AND placetype_id IN (${bandIDs.join(",")}) LIMIT 8`
				)
			}
		}

		this.artifactCoverage = readGazetteerCoverageManifest(this.database)

		this.#missingOutcomeTables = missingOutcomeTablesIn(this.database)
		this.#outcomes = OutcomeMembershipReader.open(this.database, { recordColumn: "spr_id", layer: "candidate" })

		// The unified build's `concordances` table holds each record's `wd:id`.
		if (hasTable(this.database, "concordances")) {
			this.#wikidataProbe = this.database.prepare(
				"SELECT other_id FROM concordances WHERE id = ? AND other_source = 'wd:id' LIMIT 1"
			)
		}

		if (hasTable(this.database, CANDIDATE_SITELINKS_TABLE)) {
			this.#sitelinkProbe = this.database.prepare(
				`SELECT sitelinks FROM ${CANDIDATE_SITELINKS_TABLE} WHERE spr_id = ? LIMIT 1`
			)
		}
	}

	/**
	 * The outcome tables the artifact lacks, empty when it holds them all.
	 */
	missingOutcomeTables(): readonly string[] {
		return this.#missingOutcomeTables
	}

	/**
	 * The fetch predicate of a query's outcome filter, or null when the query sets none.
	 *
	 * @throws {OutcomeRequestError} When the artifact predates the outcome tables.
	 */
	#outcomeFilter(query: FindPlaceQuery): { sql: string; params: number[] } | null {
		if (!query.outcome) return null

		refuseMissingOutcomeTables("candidate.db", this.#missingOutcomeTables)

		if (!query.outcome.admit) return null

		return outcomeAdmitPredicate(
			query.outcome.admit,
			"spr_id",
			"candidate.spr_id",
			"(SELECT pc.placetype FROM placetype_codes pc WHERE pc.id = candidate.placetype_id)"
		)
	}

	/**
	 * The record's Wikidata item, or null when the artifact records none.
	 */
	#wikidataOf(sprID: number): string | null {
		if (isSyntheticPostcodeID(sprID)) return null

		const row = this.#wikidataProbe?.get(sprID) as { other_id: string } | undefined

		return row ? String(row.other_id) : null
	}

	/**
	 * Cross-layer prominence `log10(sitelinks + 1)` from `candidate_sitelinks`, or null when unrecorded.
	 */
	#sitelinkProminenceOf(sprID: number): number | null {
		if (isSyntheticPostcodeID(sprID)) return null

		const row = this.#sitelinkProbe?.get(sprID) as { sitelinks: number } | undefined

		return row && typeof row.sitelinks === "number" && Number.isFinite(row.sitelinks)
			? Math.log10(row.sitelinks + 1)
			: null
	}

	#ancestorLineage(id: number | string): Ancestor[] {
		const pid = typeof id === "number" ? id : Number(id)

		if (!Number.isFinite(pid) || isSyntheticPostcodeID(pid) || !this.#ancestorsProbe) return []

		const cached = this.#ancestorsCache.get(pid)

		if (cached) return cached

		const rows = allRows<
			Pick<CandidateAncestorTable, "parent_spr_id" | "parent_placetype_id" | "parent_name"> & {
				is_primary?: number
			}
		>(this.#ancestorsProbe, pid)

		const lineage = formatAncestorLineage(rows, this.#idToPlacetype, this.#hasAncestorPrimary)

		this.#ancestorsCache.set(pid, lineage)

		return lineage
	}

	#intervalLabel(sprID: number): IntervalLabel | null {
		if (!this.#intervalProbe || isSyntheticPostcodeID(sprID)) return null

		const cached = this.#intervalCache.get(sprID)

		if (cached) return cached

		const row = this.#intervalProbe.get(sprID) as { pre: number; post: number } | undefined
		const label = row ? { pre: Number(row.pre), post: Number(row.post) } : null

		this.#intervalCache.set(sprID, label)

		return label
	}

	#qualifierRegionIDs(qualifier: string, country: string | null): Set<number> {
		const ids = new Set<number>()

		if (!this.#qualifierProbe) return ids

		for (const key of regionQualifierProbeKeys(qualifier, country)) {
			if (!key) continue

			for (const row of allRows<{ spr_id: number }>(this.#qualifierProbe, this.#queryKeyFold(key as NameKey))) {
				ids.add(Number(row.spr_id))
			}
		}

		return ids
	}

	/**
	 * Whether `sprID` is contained by any qualifier row, using interval labels first
	 * and the ancestor chain as fallback.
	 */
	#containedByQualifier(sprID: number, qualifierIDs: ReadonlySet<number>, qualifierLabels: IntervalLabel[]): boolean {
		if (qualifierIDs.has(sprID)) return true

		const label = this.#intervalLabel(sprID)

		if (label && qualifierLabels.some((outer) => intervalContains(outer, label))) return true

		return this.#ancestorLineage(sprID).some((ancestor) => qualifierIDs.has(Number(ancestor.id)))
	}

	/**
	 * Apply admin-containment re-rank for a parsed region qualifier: resolve the
	 * qualifier's region rows, then {@linkcode #applyContainment}.
	 */
	#applyAdminContainment(
		rows: Array<RankedRow<CandidateRow>>,
		qualifier: string,
		country: string | null,
		opts: ContainmentOptions
	): Array<RankedRow<CandidateRow>> {
		return this.#applyContainment(rows, this.#qualifierRegionIDs(qualifier, country), opts)
	}

	/**
	 * Stamp containment in the qualifier rows, inject contained misses, then partition contained-first.
	 *
	 * The qualifier rows are a parsed region's rows or one resolved parent place (#2804).
	 * The injection reads the same name key under the shape filters and under the sub-locality placetypes,
	 * so a dependent locality the locality band excludes re-enters the list when its parent contains it.
	 */
	#applyContainment(
		rows: Array<RankedRow<CandidateRow>>,
		qualifierIDs: ReadonlySet<number>,
		opts: ContainmentOptions
	): Array<RankedRow<CandidateRow>> {
		if (!qualifierIDs.size) {
			for (const row of rows) {
				row.containedByQualifier = false
			}

			return rows
		}

		const qualifierLabels = [...qualifierIDs]
			.map((id) => this.#intervalLabel(id))
			.filter((label): label is IntervalLabel => label !== null)

		const contained = (sprID: number): boolean => this.#containedByQualifier(sprID, qualifierIDs, qualifierLabels)

		for (const row of rows) {
			row.containedByQualifier = contained(Number(row.spr_id))

			// A foreign-script namesake contained by the query's stated qualifier
			// (`Москва, Айдахо`, `בית לחם, פנסילבניה`) re-enters the exact tier
			// so `partitionByContainment` places it ahead of uncontained home-script candidates.
			if (row.containedByQualifier && row.name_role === "foreign-script" && row.demoted) {
				row.demoted = false
			}
		}

		const present = new Set(rows.map((row) => Number(row.spr_id)))
		const injected: Array<RankedRow<CandidateRow>> = []

		const injectSQL = (primaryOnly: boolean): string =>
			"SELECT spr_id, name, country_id, region_id, placetype_id, latitude, longitude, min_lat, min_lon, max_lat, max_lon, neg_rank, is_primary, population" +
			`${this.#importanceSelect}${this.#roleSelect}${this.#variantSelect} FROM candidate WHERE ${["name_key = ?", ...opts.shapeFilters, ...(primaryOnly ? ["is_primary = 1"] : [])].join(" AND ")} ` +
			"ORDER BY neg_rank ASC LIMIT ?"

		const injectFrom = (key: string, primaryOnly: boolean): void => {
			const fetched = allRows<CandidateRow>(
				this.database.prepare(injectSQL(primaryOnly)),
				key,
				...opts.shapeParams,
				RERANK_FETCH
			)

			for (const row of fetched) {
				const sprID = Number(row.spr_id)

				if (present.has(sprID) || !contained(sprID)) continue
				present.add(sprID)

				injected.push({ ...row, effectiveNegRank: row.neg_rank, demoted: false, containedByQualifier: true })
			}
		}

		injectFrom(opts.nameKey, false)

		// Also inject contained neighborhood-band namesakes keyed by the primary name
		// or by an `abbr` alias whose word count equals the primary name's.
		// Such an alias respells the name, as `Mount Tabor` does `Mt. Tabor`.
		// An alias with fewer words drops one, as `Camden` does `Camden Town`, and is the
		// exact name of a larger place, the borough of Camden, so it stays out.
		const bandIDs = ["neighbourhood", "macrohood", "microhood"]
			.map((placetype) => this.#placetypeToID.get(placetype))
			.filter((id) => typeof id === "number")

		const injectBandFrom = (key: NameKey, primaryOnly: boolean): void => {
			if (!bandIDs.length) return

			const bandNames = !primaryOnly && this.#hasNameRole ? "(is_primary = 1 OR name_role = 'abbr')" : "is_primary = 1"

			const bandConds = [
				"name_key = ?",
				`placetype_id IN (${bandIDs.map(() => "?").join(",")})`,
				bandNames,
				...opts.bandShapeFilters,
			]

			const bandSQL =
				"SELECT spr_id, name, country_id, region_id, placetype_id, latitude, longitude, min_lat, min_lon, max_lat, max_lon, neg_rank, is_primary, population" +
				`${this.#importanceSelect}${this.#roleSelect}${this.#variantSelect} FROM candidate WHERE ${bandConds.join(" AND ")} ORDER BY neg_rank ASC LIMIT ?`

			const fetched = allRows<CandidateRow>(
				this.database.prepare(bandSQL),
				key,
				...bandIDs,
				...opts.bandShapeParams,
				RERANK_FETCH
			)

			const queryWords = wordCount(key)

			for (const row of fetched) {
				const sprID = Number(row.spr_id)

				if (present.has(sprID) || !contained(sprID)) continue

				if (!row.is_primary && (!row.name || wordCount(normalizeLocalityForKey(row.name)) !== queryWords)) continue
				present.add(sprID)

				injected.push({ ...row, effectiveNegRank: row.neg_rank, demoted: false, containedByQualifier: true })
			}
		}

		injectBandFrom(opts.nameKey, false)

		// Try structured retry-key injection only when exact-key containment found no row.
		if (!injected.length && !rows.some((row) => row.containedByQualifier)) {
			for (const retry of opts.retryKeys) {
				if (!retry.key || retry.key === opts.nameKey) continue

				injectFrom(retry.key, retry.primaryOnly)
				injectBandFrom(retry.key, true)

				if (injected.length) break
			}
		}

		if (!injected.length && !rows.some((row) => row.containedByQualifier)) return rows

		return partitionByContainment(
			[...rows, ...injected],
			(row) => row.containedByQualifier === true,
			(row) => !row.demoted && !row.fuzzy
		).slice(0, opts.limit)
	}

	#wantsLocality(placetype: FindPlaceQuery["placetype"]): boolean {
		if (!placetype) return true
		const want = Array.isArray(placetype) ? placetype : [placetype]

		return expandPlacetypeFilter(want as readonly string[]).includes("locality")
	}

	#del1MatchedNameKeys(nameKey: NameKey, hasCountryEvidence: boolean): string[] {
		if (!this.#hasDel1Table) return []

		return matchDel1NameKeys(this.database, this.#del1Probes, this.#queryKeyFold, nameKey, hasCountryEvidence)
	}

	#skelMatchedNameKeys(nameKey: NameKey): string[] {
		if (!this.#skelProbe) return []

		return matchSkeletonNameKeys(this.#skelProbe, this.#queryKeyFold, nameKey)
	}

	/**
	 * Returns distinct ISO 3166-1 alpha-2 country codes holding a candidate row whose
	 * folded `name_key` matches `text`, reading the leading `(name_key, country_id)`
	 * prefix of the clustered primary key without population-ordered truncation.
	 */
	countriesForName(text: string): string[] {
		const trimmed = text.trim()

		if (!trimmed) return []

		const nameKey = this.#queryKeyFold(normalizeLocalityForKey(trimmed))

		if (!nameKey) return []

		const codes = new Set<string>()

		const collect = (key: NameKey, restrictGermanPostal = false): void => {
			for (const row of allRows<{ country_id: number }>(this.#countriesForNameProbe, key)) {
				const code = this.#idToCountry.get(Number(row.country_id))

				if (!code || !/^[A-Z]{2}$/u.test(code) || code === "XX") continue

				if (restrictGermanPostal && !isGermanPostalCountry(code)) continue

				codes.add(code)
			}
		}

		collect(nameKey)

		if (!codes.size) {
			for (const segment of extractSlashSegments(trimmed)) {
				const segmentKey = this.#queryKeyFold(normalizeLocalityForKey(segment))

				if (!segmentKey || segmentKey === nameKey) continue

				collect(segmentKey)

				if (codes.size) break
			}
		}

		if (!codes.size) {
			const parsed = parseLocalityQualifier(trimmed)

			if (parsed) {
				const strippedKey = this.#queryKeyFold(normalizeLocalityForKey(parsed.base))

				if (strippedKey && strippedKey !== nameKey) {
					collect(strippedKey, parsed.germanRegional)
				}
			}
		}

		return [...codes]
	}

	/**
	 * Looks up primary coordinates for a connector place qualifier such as `Leipzig`.
	 *
	 * Scopes the lookup to `countryID` when supplied.
	 */
	#qualifierPlaceCoordinates(placeQualifier: string, countryID?: number): { lat: number; lon: number } | null {
		const key = this.#queryKeyFold(normalizeLocalityForKey(placeQualifier))

		if (!key) return null

		const row = (
			typeof countryID === "number"
				? this.#placeQualifierCoordInCountryProbe.get(key, countryID)
				: this.#placeQualifierCoordProbe.get(key)
		) as { latitude: number; longitude: number } | undefined

		if (!row || (row.latitude === 0 && row.longitude === 0)) return null

		return { lat: Number(row.latitude), lon: Number(row.longitude) }
	}

	/**
	 * Resolves the region ancestor ids of a parent place id, or the id itself when it is a region.
	 */
	#regionIDsOfPlace(placeID: number): Set<number> {
		const ids = new Set<number>()

		if (!this.#ancestorsProbe) return ids

		for (const ancestor of this.#ancestorLineage(placeID)) {
			if (ancestor.placetype === "region") {
				ids.add(Number(ancestor.id))
			}
		}

		if (!ids.size) {
			const selfPlace = this.place(placeID)

			if (selfPlace?.placetype === "region") {
				ids.add(placeID)
			}
		}

		return ids
	}

	/**
	 * Filters candidate rows to those contained in a qualifier name's resolved admin rows,
	 * returning the original rows when zero rows are contained.
	 */
	#filterContainedByQualifierName(
		rows: Array<RankedRow<CandidateRow>>,
		qualifier: string,
		country: string | null
	): Array<RankedRow<CandidateRow>> {
		if (!this.#qualifierProbe) return rows

		const ids = this.#qualifierRegionIDs(qualifier, country)

		if (!ids.size) return rows

		const labels = [...ids]
			.map((id) => this.#intervalLabel(id))
			.filter((label): label is IntervalLabel => label !== null)

		const contained = rows.filter((row) => this.#containedByQualifier(Number(row.spr_id), ids, labels))

		return contained.length ? contained : rows
	}

	async findPlace(query: FindPlaceQuery): Promise<CandidatePlace[]> {
		let text = (query.text ?? "").trim()

		if (!text) return []

		// Postcode queries use whitespace-stripped keying.
		const wantsPostcode = [query.placetype].flat().includes("postalcode")

		if (wantsPostcode) {
			text = text.replaceAll(/\s+/g, "")
		}

		const nameKey = this.#queryKeyFold(normalizeLocalityForKey(text))

		if (!nameKey) return []

		const effectiveCountry = query.country?.toUpperCase() ?? query.fuzzyCountry?.toUpperCase() ?? null

		const preparedRetries = prepareStructuredRetries(
			text,
			nameKey,
			wantsPostcode,
			effectiveCountry,
			query.parentQualifierID,
			this.#queryKeyFold
		)

		// The postal-city probe reads no outcome tables, so an outcome query skips it.
		if (query.postcode && !query.outcome && this.#postalCityProbe && this.#wantsLocality(query.placetype)) {
			const hit = this.#postalCityProbe.get(nameKey, query.postcode.trim()) as
				| Pick<PostalCityCandidateTable, "spr_id" | "name" | "latitude" | "longitude">
				| undefined

			if (hit) return [formatPostalCityCandidate(hit, query.country)]
		}

		const limit = Math.max(1, query.limit ?? 10)
		const outcomeFilter = this.#outcomeFilter(query)

		const compiled = compileQueryFilters(query, outcomeFilter, {
			countryToID: this.#countryToID,
			placetypeToID: this.#placetypeToID,
			hasNameRole: this.#hasNameRole,
			hasNameScript: this.#hasNameScript,
		})

		if (!compiled) return []

		const { queryCountryID, filters, filterParams, shapeFilters, shapeParams, bandShapeFilters, bandShapeParams } =
			compiled

		// Region scope is optional (`region_id = parentID`); the fallback stays unscoped.
		const regionParentID = query.parentID || null

		// Precomputed parent/region constraints enforced on every structured retry
		// so conflicting parents are rejected even during the unscoped `cascade(null)` pass.
		const parentIDSet = regionParentID !== null ? new Set([regionParentID]) : null

		const parentIDLabels =
			regionParentID !== null
				? [this.#intervalLabel(regionParentID)].filter((label): label is IntervalLabel => label !== null)
				: []

		const parentQualifierRegionIDs =
			typeof query.parentQualifierID === "number" ? this.#regionIDsOfPlace(query.parentQualifierID) : null

		const statedRegionQualifierIDs =
			query.regionQualifier?.trim() && this.#qualifierProbe
				? this.#qualifierRegionIDs(query.regionQualifier.trim(), query.country ?? null)
				: null

		const statedRegionQualifierLabels = statedRegionQualifierIDs?.size
			? [...statedRegionQualifierIDs]
					.map((id) => this.#intervalLabel(id))
					.filter((label): label is IntervalLabel => label !== null)
			: []

		const rowAgreesWithParentConstraint = (row: CandidateRow, activeRegionID: number | null): boolean => {
			if (regionParentID !== null && activeRegionID === null) {
				if (this.#ancestorsProbe) {
					if (!this.#containedByQualifier(Number(row.spr_id), parentIDSet!, parentIDLabels)) return false
				} else if (Number(row.region_id) !== regionParentID) {
					return false
				}
			}

			if (parentQualifierRegionIDs?.size) {
				const rowRegionID = Number(row.region_id)

				if (rowRegionID > 0 && !parentQualifierRegionIDs.has(rowRegionID)) return false
			}

			if (
				statedRegionQualifierIDs?.size &&
				!this.#containedByQualifier(Number(row.spr_id), statedRegionQualifierIDs, statedRegionQualifierLabels)
			) {
				return false
			}

			return true
		}

		const probe = (nk: string, regionID: number | null, countryID?: number): Array<RankedRow<CandidateRow>> => {
			const conds = ["name_key = ?", ...filters]
			const params: Array<string | number> = [nk, ...filterParams]

			if (regionID !== null) {
				conds.push("region_id = ?")
				params.push(regionID)
			}

			if (typeof countryID === "number") {
				conds.push("country_id = ?")
				params.push(countryID)
			}

			// Population-ordered fetch over-fetches for the bounded primary-preference rerank.
			const sql =
				"SELECT spr_id, name, country_id, region_id, placetype_id, latitude, longitude, min_lat, min_lon, max_lat, max_lon, neg_rank, is_primary, population" +
				`${this.#importanceSelect}${this.#roleSelect}${this.#variantSelect} FROM candidate WHERE ${conds.join(" AND ")} ORDER BY neg_rank ASC LIMIT ?`

			const fetched = allRows<CandidateRow>(this.database.prepare(sql), ...params, Math.max(limit, RERANK_FETCH))

			// Inside a stated region, an alias yields to a different place whose primary name equals
			// the query, including an own-name variant the exemption spares from the worldwide penalty.
			return regionID === null
				? rankByPrimaryPreference(fetched, limit, undefined, this.#idToPlacetype, true)
				: rankByPrimaryPreference(fetched, limit, regionAliasMargin, this.#idToPlacetype)
		}

		const probeKeys = (
			keys: readonly string[],
			regionID: number | null,
			countryID?: number
		): Array<RankedRow<CandidateRow>> => {
			if (!keys.length) return []

			if (keys.length === 1) return probe(keys[0]!, regionID, countryID)

			const conds = [`name_key IN (${keys.map(() => "?").join(",")})`, ...filters]
			const params: Array<string | number> = [...keys, ...filterParams]

			if (regionID !== null) {
				conds.push("region_id = ?")
				params.push(regionID)
			}

			if (typeof countryID === "number") {
				conds.push("country_id = ?")
				params.push(countryID)
			}

			const sql =
				"SELECT spr_id, name, country_id, region_id, placetype_id, latitude, longitude, min_lat, min_lon, max_lat, max_lon, neg_rank, is_primary, population" +
				`${this.#importanceSelect}${this.#roleSelect}${this.#variantSelect} FROM candidate WHERE ${conds.join(" AND ")} ORDER BY neg_rank ASC LIMIT ?`

			const fetched = allRows<CandidateRow>(this.database.prepare(sql), ...params, Math.max(limit, RERANK_FETCH))

			const deduped = dedupeCandidateRowsBySPR(fetched)

			return regionID === null
				? rankByPrimaryPreference(deduped, limit, undefined, this.#idToPlacetype, true)
				: rankByPrimaryPreference(deduped, limit, regionAliasMargin, this.#idToPlacetype)
		}

		let qualifierBiasPoint: { lat: number; lon: number; weight: number } | null = null

		const fuzzyCountryID =
			!query.country && query.fuzzyCountry ? this.#countryToID.get(query.fuzzyCountry.toUpperCase()) : undefined

		const cascade = (regionID: number | null): Array<RankedRow<CandidateRow>> => {
			let rows = probe(nameKey, regionID)

			const hasCountryEvidence =
				!!query.country ||
				regionID !== null ||
				regionParentID !== null ||
				typeof fuzzyCountryID === "number" ||
				typeof query.parentQualifierID === "number"

			if (!rows.length && !wantsPostcode) {
				const retried = runStructuredRetriesSync(
					nameKey,
					preparedRetries,
					{
						regionID,
						limit,
						idToPlacetype: this.#idToPlacetype,
						primaryOnly: Boolean(query.primaryOnly),
						hasCountryEvidence,
					},
					{
						probe: (key, rid) => probe(key, rid),
						agreesWithParent: rowAgreesWithParentConstraint,
						// country-branch: `regionName` is populated only by German regional postal disambiguators.
						filterByRegionName: (candidates, regionName) =>
							this.#filterContainedByQualifierName(candidates, regionName, effectiveCountry ?? "DE"),
						filterByPlaceContainer: (candidates, placeQualifier) =>
							this.#filterContainedByQualifierName(candidates, placeQualifier, effectiveCountry),
						placeCoordinates: (placeQualifier) =>
							this.#qualifierPlaceCoordinates(placeQualifier, queryCountryID ?? fuzzyCountryID),
					}
				)

				rows = retried.rows

				if (retried.qualifierBiasPoint) {
					qualifierBiasPoint = retried.qualifierBiasPoint
				}
			}

			// Typo-tolerant fallback for true name misses only, skipping postcodes.
			// With no stated country, locale hint or parent to search within,
			// a correction keeps its first letter.
			// `Aucklnad` reaches Auckland, and `Anal Island` stays away from `Capual Island` in the Philippines.
			const fuzzyHasCountryEvidence = !!query.country || regionID !== null || typeof fuzzyCountryID === "number"

			if (
				!rows.length &&
				!query.exactOnly &&
				!wantsPostcode &&
				!(query.fuzzyCountry && !query.country && typeof fuzzyCountryID !== "number") &&
				(this.#hasDel1Table || this.#skelProbe != null || this.#ftsProbe != null) &&
				this.#nameKeyExistsProbe != null &&
				!this.#nameKeyExistsProbe.get(nameKey)
			) {
				if (this.#hasDel1Table) {
					const matchedKeys = this.#del1MatchedNameKeys(nameKey, fuzzyHasCountryEvidence)

					if (matchedKeys.length) {
						rows = probeKeys(matchedKeys, regionID, fuzzyCountryID).map((r) => ({ ...r, fuzzy: true }))
					}
				}

				if (!rows.length && this.#skelProbe) {
					const skelKeys = this.#skelMatchedNameKeys(nameKey)

					if (skelKeys.length) {
						rows = probeKeys(skelKeys, regionID, fuzzyCountryID).map((r) => ({ ...r, fuzzy: true }))
					}
				}

				if (!rows.length && this.#ftsProbe) {
					const match = ftsTrigramQuery(nameKey)

					if (match) {
						const hits = allRows<{ name_key: string }>(this.#ftsProbe, match, FUZZY_FETCH)
						const singleWordQuery = wordCount(nameKey) === 1

						const ranked = hits
							// An index built before the artifact's key folds holds unfolded keys, so each hit is folded too.
							.map((h) => this.#queryKeyFold(String(h.name_key) as NameKey))
							.filter(
								(nk) =>
									(nameKey.length < FTS_FUZZY_MIN_KEY_LENGTH || nk.length >= FTS_FUZZY_MIN_KEY_LENGTH) &&
									(!singleWordQuery ||
										wordCount(nk) !== 1 ||
										Math.abs(nameKey.length - nk.length) <= FTS_FUZZY_MAX_LENGTH_DELTA)
							)
							.map((nk) => ({
								nk,
								s: wordFuzzySimilarity(nameKey, nk),
								lv: levenshteinSimilarity(nameKey, nk),
							}))
							.filter(
								(h) =>
									h.s >= WORD_FUZZY_MIN &&
									h.lv >= FTS_FUZZY_MIN_LEVENSHTEIN &&
									(fuzzyHasCountryEvidence || h.nk[0] === nameKey[0])
							)
							// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array. toSorted would double-allocate on a hot path
							.sort((a, b) => b.s - a.s)

						const seen = new Set<string>()
						const requireProminent = !fuzzyHasCountryEvidence && this.#hasDel1Table

						for (const h of ranked) {
							if (seen.has(h.nk)) continue
							seen.add(h.nk)

							const probed = probe(h.nk, regionID, fuzzyCountryID)

							const eligible = requireProminent
								? probed.filter(
										(r) =>
											(r.population ?? 0) >= FTS_FUZZY_UNSCOPED_MIN_POP ||
											FTS_UNCONDITIONAL_PLACETYPES.has(this.#idToPlacetype.get(r.placetype_id) ?? "")
									)
								: probed

							rows.push(...eligible.map((r) => ({ ...r, fuzzy: true })))

							if (rows.length >= limit) break
						}

						rows = rows.slice(0, limit)
					}
				}
			}

			return rows
		}

		let rows = cascade(regionParentID)

		let regionScopeMiss = false

		if (!rows.length && regionParentID !== null) {
			rows = cascade(null)
			regionScopeMiss = rows.length > 0
		}

		// Admin-containment re-rank runs last.
		// Test the more specific resolved parent id before falling back to the region qualifier's name.
		if (this.#wantsLocality(query.placetype)) {
			const hasCountryEvidence =
				!!query.country ||
				regionParentID !== null ||
				typeof fuzzyCountryID === "number" ||
				typeof query.parentQualifierID === "number"

			const containmentOptions: ContainmentOptions = {
				nameKey,
				retryKeys: buildContainmentRetryKeys(nameKey, preparedRetries, hasCountryEvidence, Boolean(query.primaryOnly)),
				shapeFilters,
				shapeParams,
				bandShapeFilters,
				bandShapeParams,
				limit,
				outcomeFilter,
			}

			let parentMatched = false

			if (typeof query.parentQualifierID === "number" && this.#ancestorsProbe) {
				// A resolved parent qualifies by id, so no name probe runs.
				rows = this.#applyContainment(rows, new Set([query.parentQualifierID]), containmentOptions)
				parentMatched = rows.some((row) => row.containedByQualifier === true)
			}

			if (!parentMatched && query.regionQualifier?.trim() && this.#qualifierProbe) {
				rows = this.#applyAdminContainment(
					rows,
					query.regionQualifier.trim(),
					query.country ?? null,
					containmentOptions
				)
			}
		}

		const candidates = rows.map((row) => this.#toCandidate(row, regionScopeMiss))

		if (query.outcome) {
			for (const candidate of candidates) {
				candidate.outcomes = this.#outcomes!.read(candidate.id, candidate.placetype, query.outcome)
				candidate.wikidata = this.#wikidataOf(candidate.id)
			}
		}

		if (query.bias && query.bias.length) {
			applyProximityRerank(candidates, query.bias)
		} else if (qualifierBiasPoint && candidates.length > 1) {
			applyProximityRerank(candidates, [qualifierBiasPoint])
		}

		return candidates
	}

	/**
	 * One place by its `spr_id`, read from its primary-name row, or null when the table holds no row for it.
	 */
	place(id: number): CandidatePlace | null {
		if (!Number.isInteger(id)) return null

		this.#placeProbe ??= this.database.prepare(
			"SELECT spr_id, name, country_id, region_id, placetype_id, latitude, longitude, min_lat, min_lon, max_lat, max_lon, neg_rank, is_primary, population" +
				`${this.#importanceSelect}${this.#roleSelect}${this.#variantSelect} FROM candidate WHERE spr_id = ? ORDER BY is_primary DESC LIMIT 1`
		)

		const row = this.#placeProbe.get(id) as CandidateRow | undefined

		return row ? this.#toCandidate({ ...row, effectiveNegRank: row.neg_rank, demoted: false }, false) : null
	}

	#toCandidate(row: RankedRow<CandidateRow>, regionScopeMiss: boolean): CandidatePlace {
		const sprID = Number(row.spr_id)
		const parent = this.#ancestorLineage(sprID)[0]

		return formatCandidateRow(row, regionScopeMiss, {
			idToPlacetype: this.#idToPlacetype,
			idToCountry: this.#idToCountry,
			parentID: parent ? Number(parent.id) : null,
			wikidata: this.#wikidataProbe ? this.#wikidataOf(sprID) : null,
			sitelinkProminence: this.#sitelinkProbe ? this.#sitelinkProminenceOf(sprID) : null,
		})
	}
}
