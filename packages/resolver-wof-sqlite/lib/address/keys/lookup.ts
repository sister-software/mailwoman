// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads an address layer's `lookup.db` by the levels a parse resolved,
 *   for the CLI, the Workers and the browser.
 *
 *   The reader runs its statements through an {@link AddressStatementRunner}.
 *   A local `DatabaseClient` and the browser's range-request database both satisfy it,
 *   so the three runtimes share one read order.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import type {
	AddressLifecycleStatus,
	NumberMatchKind,
	PostcodeMatchKind,
	StreetMatchKind,
} from "@mailwoman/core/resolver"

import {
	type AliasLifecycleColumns,
	aliasLifecycleMetadata,
	aliasSelectList,
	type KeyRow,
	orderActiveAliasesFirst,
	premiseDesignatorPrefixesFor,
	probeCorroboratedEdit1Postcode,
	probeLeadingLetterSuffix,
	probePremiseDesignatorNumbersInScope,
	probeSubregionLevel,
	toKeyHit,
	toStreetHit,
} from "#address/keys/lookup/probes"
import {
	type AliasScopeTarget,
	confirmUniqueCandidateInScope,
	findSingleBareCoreStreet,
	findSingleDirectionalStreet,
	type FuzzyStreetAliasRow,
	loadBoundedScopeRows,
	probeBareCoreInScope,
	probeCanonicalAliasInScopes,
	probeDirectionalRelaxedInScopes,
	probePigeonholeEdit1InScope,
	probeStreetSkelInScope,
	type StreetAggregateRow,
} from "#address/keys/lookup/recovery"
import { addressPostcodeKey } from "#address/keys/postcode"
import { houseNumberForms } from "#address/number-forms"
import {
	canonicalStreetKey,
	findFuzzyEdit1Streets,
	FUZZY_SCOPE_ROW_LIMIT,
	MIN_BARE_CORE_LENGTH,
	MIN_FUZZY_CORE_LENGTH,
	PIGEONHOLE_RANGE_ROW_CAP,
	STREET_SKEL_ROW_CAP,
} from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKeyLocale,
	splitStreetEdgeDirectionals,
	streetKeyRulesOf,
	type StreetLocale,
	streetKeyVariants,
	streetLocaleForSurface,
} from "#labels/street/normalize"

/**
 * The one capability the reader needs from a database: run a parameterized `SELECT` and return its rows.
 */
export interface AddressStatementRunner {
	query<Row>(sql: string, parameters: readonly (string | number)[]): Promise<Row[]>
}

/**
 * The key level a lookup answered at.
 */
export const AddressKeyLevel = {
	Postcode: "postcode",
	Locality: "locality",
	Place: "place",
	Subregion: "subregion",
	Region: "region",
} as const

export type AddressKeyLevel = (typeof AddressKeyLevel)[keyof typeof AddressKeyLevel]

/**
 * One point a key answered with.
 */
export interface AddressKeyHit {
	lat: number
	lon: number
	addressID: number
	sourceID: number
	level: AddressKeyLevel
}

/**
 * One precomputed street aggregate row from `street_postcode`, `street_locality`, or `street_place`.
 */
export interface AddressStreetHit {
	lat: number
	lon: number
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
	points: number
	level: typeof AddressKeyLevel.Postcode | typeof AddressKeyLevel.Locality | typeof AddressKeyLevel.Place
	matchedStreet: string
	/**
	 * How {@link matchedStreet} relates to the query's primary normalized street key.
	 */
	streetMatch?: StreetMatchKind
	/**
	 * Lifecycle status of the matched alias when resolved through a `retired` or `historical` alias.
	 */
	matchedStatus?: AddressLifecycleStatus
	/**
	 * Canonical active street name that superseded the matched `retired` or `historical` alias.
	 */
	currentStreet?: string
	/**
	 * True when a stated postcode missed `street_postcode` and fell back to locality or place.
	 */
	postcodeUnfollowed?: boolean
}

/**
 * Default maximum number of rows one key level returns when no unit is requested.
 */
export const DEFAULT_ADDRESS_KEY_ROW_CAP = 8

/**
 * Row cap applied when a query requests a specific unit or expands a saturated multi-unit key,
 * so 200+ unit residential towers are never truncated by the default `rowCap = 8`.
 */
export const MDU_ADDRESS_KEY_ROW_CAP = 4096

/**
 * What a parse resolved, in the encoder's terms.
 */
export interface AddressKeyQuery {
	street: string
	number: string
	/**
	 * Optional sub-unit requested by the caller.
	 *
	 * When non-empty, probes use {@link MDU_ADDRESS_KEY_ROW_CAP} to avoid truncating large buildings.
	 */
	unit?: string | null
	postcode?: string | null
	/**
	 * Every locality and dependent-locality name the parse states, in the order the reader tries them.
	 */
	localities?: readonly string[]
	/**
	 * Resolved Who's On First place IDs, tried against `key_place` after locality forms and before subregion.
	 */
	placeIDs?: readonly number[]
	subregion?: string | null
}

/**
 * The rows the first answering level returned, at most {@link AddressKeyLookupOptions.rowCap}
 * (or {@link MDU_ADDRESS_KEY_ROW_CAP} for unit-scoped queries), with the level.
 *
 * Several rows mean namesake points under one key: two sources for one address,
 * or one street and number repeated within the scope.
 * The caller ranks them.
 */
export interface AddressKeyAnswer {
	level: AddressKeyLevel
	hits: AddressKeyHit[]
	/**
	 * Scope value (`postcode`, locality, decimal `wof_id`, or subregion), or `null` for `region`.
	 */
	scopeValue?: string | null
	/**
	 * The stored house-number key that answered.
	 */
	matchedNumber: string
	/**
	 * How {@link matchedNumber} relates to the query's normalized house number.
	 */
	numberMatch: NumberMatchKind
	/**
	 * The stored street key that answered.
	 */
	matchedStreet: string
	/**
	 * How {@link matchedStreet} relates to the query's primary normalized street key.
	 */
	streetMatch: StreetMatchKind
	/**
	 * Lifecycle status of the matched alias when resolved through a `retired` or `historical` alias.
	 */
	matchedStatus?: AddressLifecycleStatus
	/**
	 * Canonical active street name that superseded the matched `retired` or `historical` alias.
	 */
	currentStreet?: string
	/**
	 * How the matched postcode relates to a stated query postcode when recovered via a one-edit match.
	 */
	postcodeMatch?: PostcodeMatchKind
}

export interface AddressKeyLookupOptions {
	/**
	 * The ISO 3166-1 alpha-2 code of the country the file covers.
	 * It selects the street locale and the postcode key.
	 */
	country: string
	/**
	 * The most rows one level returns.
	 *
	 * @defaultValue 8
	 */
	rowCap?: number
	/**
	 * Maximum rows one Pigeonhole prefix range scan reads from `street_core_*` before abstaining.
	 *
	 * @defaultValue {@link PIGEONHOLE_RANGE_ROW_CAP}
	 */
	fuzzyRangeRowCap?: number
	/**
	 * Maximum rows one skeleton bucket lookup reads from `street_skel_*` before abstaining.
	 *
	 * @defaultValue {@link STREET_SKEL_ROW_CAP}
	 */
	skeletonRowCap?: number
}

interface StreetAliasRow {
	street: string
	street_canon?: string
	status?: unknown
	superseded_by?: unknown
}

const SELECT_SCOPED = (table: string, cap: number) =>
	`SELECT lat, lon, address_id, source_id FROM ${table} WHERE scope = ? AND street = ? AND number = ? LIMIT ${cap}`

const SELECT_STREET = (table: "street_postcode" | "street_locality" | "street_place") =>
	`SELECT lat, lon, min_lat, max_lat, min_lon, max_lon, points FROM ${table} WHERE scope = ? AND street = ? LIMIT 1`

/**
 * Finds address points by the most precise level a parse states: postcode,
 * then each locality name, then the subregion, then the file's whole region.
 *
 * The first level with a row answers.
 * A level the parse leaves empty is skipped, so a parse that states a street
 * and number and no place reads only the region key.
 */
export class AddressKeyLookup {
	readonly #runner: AddressStatementRunner
	readonly #country: string
	readonly #locale: StreetLocale
	readonly #cap: number
	readonly #fuzzyRangeRowCap: number
	readonly #skeletonRowCap: number

	/**
	 * Checks once (lazily, on the first exact miss) which alias, Pigeonhole core, skeleton,
	 * and street-aggregate tables exist in `lookup.db`, so legacy files built without
	 * `street_alias_*`, `street_core_*`, or `street_skel_*` keep answering without throwing
	 * and exact Step 1 hits issue zero extra queries.
	 */
	readonly #optionalTables = memoizeResettable(async (): Promise<ReadonlySet<string>> => {
		const rows = await this.#runner.query<{ name: string }>(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('key_place', 'street_alias_postcode', 'street_alias_locality', 'street_core_postcode', 'street_core_locality', 'street_skel_postcode', 'street_skel_locality', 'street_postcode', 'street_locality', 'street_place')",
			[]
		)

		return new Set(rows.map((row) => String(row.name)))
	})

	/**
	 * Checks once per open handle whether `key_postcode` holds at least one row in this layer,
	 * distinguishing a missing postcode in a postcode-indexed layer from a postcode-less layer.
	 */
	readonly #hasAnyPostcodeRows = memoizeResettable(async (): Promise<boolean> => {
		const rows = await this.#runner.query<{ hit: number }>("SELECT 1 AS hit FROM key_postcode LIMIT 1", [])

		return rows.length > 0
	})

	/**
	 * Checks once per open handle for optional `status` and `superseded_by` columns.
	 *
	 * Sealed legacy databases without those columns keep answering unchanged.
	 */
	readonly #aliasColumns = memoizeResettable(async (): Promise<ReadonlyMap<string, AliasLifecycleColumns>> => {
		const tables = await this.#optionalTables()
		const columnsByTable = new Map<string, AliasLifecycleColumns>()

		for (const table of [
			"street_alias_postcode",
			"street_alias_locality",
			"street_core_postcode",
			"street_core_locality",
			"street_skel_postcode",
			"street_skel_locality",
		] as const) {
			if (!tables.has(table)) continue

			const rows = await this.#runner.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`, [])
			const names = new Set(rows.map((row) => String(row.name)))

			columnsByTable.set(table, {
				status: names.has("status"),
				supersededBy: names.has("superseded_by"),
			})
		}

		return columnsByTable
	})

	constructor(runner: AddressStatementRunner, options: AddressKeyLookupOptions) {
		this.#runner = runner
		this.#country = options.country.toUpperCase()
		this.#locale = streetLocaleForCountry(options.country)
		this.#cap = options.rowCap ?? DEFAULT_ADDRESS_KEY_ROW_CAP
		this.#fuzzyRangeRowCap = options.fuzzyRangeRowCap ?? PIGEONHOLE_RANGE_ROW_CAP
		this.#skeletonRowCap = options.skeletonRowCap ?? STREET_SKEL_ROW_CAP
	}

	/**
	 * The default per-level row cap configured on this reader.
	 */
	get rowCap(): number {
		return this.#cap
	}

	/**
	 * The first level's rows, or `null` when no level holds the street and number.
	 */
	async find(query: AddressKeyQuery): Promise<AddressKeyAnswer | null> {
		const number = query.number.trim() ? normalizeHouseNumberForKey(query.number, this.#locale) : ""

		if (!number) return null

		const effectiveCap = query.unit?.trim() ? Math.max(this.#cap, MDU_ADDRESS_KEY_ROW_CAP) : this.#cap
		const surfaceLocale = streetLocaleForSurface(query.street, this.#locale)
		const variants = streetKeyVariants(query.street, surfaceLocale)

		const numberForms = [...houseNumberForms(number, this.#locale)]

		const nonEmptyVariants = variants
			.map((street, index) => ({ street, streetMatch: (index === 0 ? "written" : "respelled") as StreetMatchKind }))
			.filter((entry) => entry.street.length > 0)

		// Step 1 probes scoped levels across every street variant before dropping to a coarser level.
		// Region fallback runs after Steps 2–5 so distant rows cannot preempt scoped recovery.
		const stepOne = await this.#stepOneScopedLadder(query, nonEmptyVariants, numberForms, effectiveCap)

		if (stepOne) return stepOne

		const scopes = this.#aliasScopes(query)
		const validPlaceIDs = (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)

		if (scopes.length || validPlaceIDs.length) {
			const tables = await this.#optionalTables()
			const canon = canonicalStreetKey(query.street, surfaceLocale)
			const rules = streetKeyRulesOf(surfaceLocale)
			const tried = new Set<string>(variants)

			const probeNumberForms = this.#probeScopedNumberForms.bind(this)
			const getAliasColumns = () => this.#aliasColumns()

			// Step 2 probes canonical aliases and trailing parenthetical disambiguators.
			if (canon.key) {
				const aliasAnswer = await probeCanonicalAliasInScopes(this.#runner, {
					scopes,
					tables,
					canon,
					tried,
					number,
					cap: effectiveCap,
					getAliasColumns,
					probeNumberForms,
				})

				if (aliasAnswer) return aliasAnswer
			}

			// Step 2a probes relaxed directional keys via `street_core_*` or `street_*`.
			// It requires one street in scope, or one confirmed house number inside a postcode.
			if (rules.englishRespellings && scopes.length) {
				const directionalOutcome = await probeDirectionalRelaxedInScopes(
					this.#runner,
					scopes,
					tables,
					nonEmptyVariants.map((entry) => entry.street),
					surfaceLocale,
					number,
					effectiveCap,
					probeNumberForms
				)

				if (directionalOutcome.status === "hit") return directionalOutcome.answer

				if (directionalOutcome.status === "ambiguous") return null
			}

			// Share one bounded legacy scope scan across Step 2b and Step 3 when `street_core_*` is absent.
			const scopeRowsCache = new Map<string, FuzzyStreetAliasRow[] | null>()

			const loadScopeRows = async (scope: AliasScopeTarget): Promise<FuzzyStreetAliasRow[] | null> => {
				const cacheKey = `${scope.level}:${scope.value}`

				if (scopeRowsCache.has(cacheKey)) {
					return scopeRowsCache.get(cacheKey) ?? null
				}

				const loaded = await loadBoundedScopeRows(this.#runner, scope, tables, getAliasColumns, surfaceLocale)

				scopeRowsCache.set(cacheKey, loaded)

				return loaded
			}

			// Step 2b recovers thoroughfare-less street cores via `street_core_*` when present
			// or the legacy bounded scope scan otherwise, abstaining on ambiguity or truncation.
			if (canon.key && canon.thoroughfareClass === null && canon.core.length >= MIN_BARE_CORE_LENGTH) {
				const allowEdgeDirStrip = rules.canonicalMorphology === "trailing-english"
				const qSplit = allowEdgeDirStrip ? splitStreetEdgeDirectionals(canon.core) : null
				const queryOmittedDirectional = !qSplit || (qSplit.leading === null && qSplit.trailing === null)

				for (const scope of scopes) {
					const bareOutcome = await probeBareCoreInScope(this.#runner, {
						scope,
						tables,
						canon,
						allowEdgeDirStrip,
						queryOmittedDirectional,
						number,
						cap: effectiveCap,
						loadLegacyScopeRows: loadScopeRows,
						getAliasColumns,
						probeNumberForms,
						rowCap: this.#fuzzyRangeRowCap,
					})

					if (bareOutcome.status === "hit") return bareOutcome.answer

					if (bareOutcome.status === "ambiguous" || bareOutcome.status === "truncated") return null
				}
			}

			// Step 3: scoped 1-edit fuzzy recovery via Pigeonhole `street_core_*` range probes
			// (falling back to the bounded legacy scan on older layers), unique confirmed street only.
			if (canon.key && [...canon.core].length >= MIN_FUZZY_CORE_LENGTH) {
				for (const scope of scopes) {
					if (tables.has(scope.coreTable)) {
						const pigeonholeResult = await probePigeonholeEdit1InScope(this.#runner, {
							scope,
							canon,
							surfaceLocale,
							number,
							cap: effectiveCap,
							getAliasColumns,
							probeNumberForms,
							rowCap: this.#fuzzyRangeRowCap,
						})

						if (pigeonholeResult.status === "hit") return pigeonholeResult.answer

						if (pigeonholeResult.status === "ambiguous" || pigeonholeResult.status === "truncated") return null

						continue
					}

					const scopeRows = await loadScopeRows(scope)

					if (!scopeRows || scopeRows.length > FUZZY_SCOPE_ROW_LIMIT) continue

					const candidates = findFuzzyEdit1Streets(canon, scopeRows)

					if (!candidates.length) continue

					const fuzzyResult = await confirmUniqueCandidateInScope(
						scope,
						candidates,
						scopeRows,
						number,
						effectiveCap,
						"fuzzy-edit1",
						probeNumberForms,
						(row) => findFuzzyEdit1Streets(canon, [row]).length > 0
					)

					if (fuzzyResult.status === "hit") return fuzzyResult.answer

					if (fuzzyResult.status === "ambiguous") return null
				}
			}

			// Step 3b: multilingual skeleton fallback via `street_skel_*`, abstaining on ambiguity or truncation.
			if (canon.key && canon.core) {
				for (const scope of scopes) {
					if (!tables.has(scope.skelTable)) continue

					const skelResult = await probeStreetSkelInScope(this.#runner, {
						scope,
						canon,
						surfaceLocale,
						tried,
						number,
						cap: effectiveCap,
						getAliasColumns,
						probeNumberForms,
						rowCap: this.#skeletonRowCap,
					})

					if (skelResult.status === "hit") return skelResult.answer

					if (skelResult.status === "ambiguous" || skelResult.status === "truncated") return null
				}
			}

			// Step 4: recover a displaced single-letter house-number suffix prefixed to the street
			// (for example `C Finkeldeweg 78` to `finkeldeweg` and `78c`, or `56 e St-5` to `st-5` and `56 e`),
			// strictly within postcode, locality, or place scope.
			const suffixAnswer = await probeLeadingLetterSuffix(
				this.#runner,
				scopes,
				validPlaceIDs,
				tables,
				query.street,
				number,
				surfaceLocale,
				effectiveCap
			)

			if (suffixAnswer) return suffixAnswer

			// Step 5: for layers with literal premise designator prefixes
			// (`house 11`, `plot # 13/a`, `shop # 6`, `building no 69`, `số 6`, `lô 1`, `nhà 28`),
			// probe prefixed forms strictly in scope and accept only one stored key per scope.
			const premisePrefixes = premiseDesignatorPrefixesFor(this.#locale, number)

			if (premisePrefixes) {
				const premiseAnswer = await probePremiseDesignatorNumbersInScope(
					this.#runner,
					scopes,
					validPlaceIDs,
					tables,
					variants,
					number,
					premisePrefixes,
					effectiveCap
				)

				if (premiseAnswer) return premiseAnswer
			}
		}

		// Step 5b: corroborated one-edit postcode recovery for unique exact hits.
		if (query.postcode?.trim()) {
			const edit1Outcome = await probeCorroboratedEdit1Postcode(
				this.#runner,
				this.#country,
				query.postcode,
				nonEmptyVariants,
				numberForms,
				effectiveCap
			)

			if (edit1Outcome.status === "hit") return edit1Outcome.answer

			if (edit1Outcome.status === "ambiguous") return null
		}

		// Step 6: subregion fallback runs after scoped street recovery in the stated locality.
		if (query.subregion?.trim()) {
			const subregionAnswer = await probeSubregionLevel(
				this.#runner,
				query.subregion,
				nonEmptyVariants,
				numberForms,
				effectiveCap
			)

			if (subregionAnswer) return subregionAnswer
		}

		// Region fallback runs only after all scoped exact and recovery steps miss.
		return this.#probeRegionLevel(nonEmptyVariants, numberForms, effectiveCap)
	}

	/**
	 * Fetches up to `rowCap` rows for an already-identified `(level, scopeValue, street, number)` key.
	 *
	 * Used when an initial base-building lookup saturates `rowCap` with sub-unit rows of an MDU tower.
	 */
	async findByExactKey(
		level: AddressKeyLevel,
		scopeValue: string | null,
		street: string,
		number: string,
		rowCap = MDU_ADDRESS_KEY_ROW_CAP
	): Promise<AddressKeyHit[]> {
		if (level === AddressKeyLevel.Postcode && scopeValue) {
			return this.#scoped("key_postcode", level, scopeValue, street, number, rowCap)
		}

		if (level === AddressKeyLevel.Locality && scopeValue) {
			return this.#scoped("key_locality", level, scopeValue, street, number, rowCap)
		}

		if (level === AddressKeyLevel.Subregion && scopeValue) {
			return this.#scoped("key_subregion", level, scopeValue, street, number, rowCap)
		}

		if (level === AddressKeyLevel.Place && scopeValue) {
			const wofID = Number(scopeValue)

			if (!Number.isSafeInteger(wofID) || wofID <= 0) return []

			const rows = await this.#runner.query<KeyRow>(
				`SELECT lat, lon, address_id, source_id FROM key_place WHERE wof_id = ? AND street = ? AND number = ? LIMIT ${rowCap}`,
				[wofID, street, number]
			)

			return rows.map((row) => toKeyHit(row, level))
		}

		const rows = await this.#runner.query<KeyRow>(
			`SELECT lat, lon, address_id, source_id FROM key_region WHERE street = ? AND number = ? LIMIT ${rowCap}`,
			[street, number]
		)

		return rows.map((row) => toKeyHit(row, AddressKeyLevel.Region))
	}

	/**
	 * Reports whether `lookup.db` holds at least one row in `key_locality` or `key_place`
	 * for any of the queried locality names or Who's On First place IDs.
	 */
	async hasScopedRows(query: { localities?: readonly string[]; placeIDs?: readonly number[] }): Promise<boolean> {
		for (const locality of query.localities ?? []) {
			const key = normalizeLocalityForKeyLocale(locality, this.#locale)

			if (!key) continue

			const rows = await this.#runner.query<{ hit: number }>(
				"SELECT 1 AS hit FROM key_locality WHERE scope = ? LIMIT 1",
				[key]
			)

			if (rows.length) return true
		}

		const validPlaceIDs = (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)

		if (validPlaceIDs.length) {
			const tables = await this.#optionalTables()

			if (tables.has("key_place")) {
				for (const wofID of validPlaceIDs) {
					const rows = await this.#runner.query<{ hit: number }>(
						"SELECT 1 AS hit FROM key_place WHERE wof_id = ? LIMIT 1",
						[wofID]
					)

					if (rows.length) return true
				}
			}
		}

		return false
	}

	/**
	 * Queries `key_locality` for the given localities and normalized `(street, number)`.
	 *
	 * Used by {@link AddressKeyPointLookup} when a multi-municipality postcode hit
	 * explicitly contradicts the queried locality in `detail.db`.
	 */
	async findInLocalities(
		localities: readonly string[],
		street: string,
		number: string,
		rowCap = this.#cap
	): Promise<AddressKeyHit[]> {
		for (const locality of localities) {
			const key = normalizeLocalityForKeyLocale(locality, this.#locale)

			if (!key) continue

			const hits = await this.#scoped("key_locality", AddressKeyLevel.Locality, key, street, number, rowCap)

			if (hits.length) return hits
		}

		return []
	}

	/**
	 * Reports whether `key_postcode` contains at least one row in this layer.
	 */
	async hasAnyPostcodeRows(): Promise<boolean> {
		return this.#hasAnyPostcodeRows()
	}

	/**
	 * Reports whether `key_postcode` contains at least one row for the normalized postcode key.
	 */
	async hasPostcodeRows(postcodeKey: string): Promise<boolean> {
		if (!postcodeKey) return false

		const rows = await this.#runner.query<{ hit: number }>(
			"SELECT 1 AS hit FROM key_postcode WHERE scope = ? LIMIT 1",
			[postcodeKey]
		)

		return rows.length > 0
	}

	/**
	 * Finds the precomputed street aggregate row inside a postcode, locality, or place.
	 *
	 * Probes `street_postcode` first when `query.postcode` is supplied.
	 * On a miss, falls through to `street_locality` and `street_place` with `postcodeUnfollowed`.
	 */
	async findStreet(query: {
		street: string
		postcode?: string | null
		localities?: readonly string[]
		placeIDs?: readonly number[]
	}): Promise<AddressStreetHit | null> {
		const postcodeRaw = query.postcode?.trim() || null
		const postcode = postcodeRaw ? addressPostcodeKey(this.#country, postcodeRaw) : ""

		const localities = (query.localities ?? [])
			.map((locality) => normalizeLocalityForKeyLocale(locality, this.#locale))
			.filter((key) => key.length > 0)

		const placeIDs = (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)

		if (!postcode && !localities.length && !placeIDs.length) return null

		const tables = await this.#optionalTables()
		const surfaceLocale = streetLocaleForSurface(query.street, this.#locale)
		const variants = streetKeyVariants(query.street, surfaceLocale).filter((key) => key.length > 0)

		if (!variants.length) return null

		if (postcode && tables.has("street_postcode")) {
			const postcodeHit = await this.#findStreetInTable(
				"street_postcode",
				"street_alias_postcode",
				AddressKeyLevel.Postcode,
				[postcode],
				{
					street: query.street,
					surfaceLocale,
					variants,
					tables,
				}
			)

			if (postcodeHit) return postcodeHit
		}

		const postcodeUnfollowed = postcodeRaw != null ? { postcodeUnfollowed: true as const } : {}

		if (localities.length && tables.has("street_locality")) {
			const hit = await this.#findStreetInTable(
				"street_locality",
				"street_alias_locality",
				AddressKeyLevel.Locality,
				localities,
				{ street: query.street, surfaceLocale, variants, tables }
			)

			if (hit) return { ...hit, ...postcodeUnfollowed }
		}

		if (placeIDs.length && tables.has("street_place")) {
			for (const wofID of placeIDs) {
				const scope = String(wofID)

				for (let index = 0; index < variants.length; index++) {
					const street = variants[index]!
					const [row] = await this.#runner.query<StreetAggregateRow>(SELECT_STREET("street_place"), [scope, street])

					if (row && Number(row.points) > 0) {
						return {
							...toStreetHit(row, AddressKeyLevel.Place, street),
							streetMatch: index === 0 ? "written" : "respelled",
							...postcodeUnfollowed,
						}
					}
				}
			}
		}

		return null
	}

	async #findStreetInTable(
		streetTable: "street_postcode" | "street_locality",
		aliasTable: "street_alias_postcode" | "street_alias_locality",
		level: typeof AddressKeyLevel.Postcode | typeof AddressKeyLevel.Locality,
		scopeValues: readonly string[],
		context: {
			street: string
			surfaceLocale: StreetLocale
			variants: readonly string[]
			tables: ReadonlySet<string>
		}
	): Promise<AddressStreetHit | null> {
		const rules = streetKeyRulesOf(context.surfaceLocale)
		const canon = canonicalStreetKey(context.street, context.surfaceLocale)
		const getAliasColumns = () => this.#aliasColumns()

		for (const scope of scopeValues) {
			for (let index = 0; index < context.variants.length; index++) {
				const street = context.variants[index]!
				const [row] = await this.#runner.query<StreetAggregateRow>(SELECT_STREET(streetTable), [scope, street])

				if (row && Number(row.points) > 0) {
					return { ...toStreetHit(row, level, street), streetMatch: index === 0 ? "written" : "respelled" }
				}
			}

			if (canon.key && context.tables.has(aliasTable)) {
				const aliasColumns = await this.#aliasColumns()
				const scopeAliasCols = aliasColumns.get(aliasTable)

				const aliasRows = await this.#runner.query<StreetAliasRow>(
					`SELECT ${aliasSelectList("street", scopeAliasCols)} FROM ${aliasTable} WHERE scope = ? AND street_canon = ?`,
					[scope, canon.key]
				)

				for (const aliasRow of orderActiveAliasesFirst(aliasRows)) {
					const [row] = await this.#runner.query<StreetAggregateRow>(SELECT_STREET(streetTable), [
						scope,
						aliasRow.street,
					])

					if (row && Number(row.points) > 0) {
						return {
							...toStreetHit(row, level, aliasRow.street),
							streetMatch: "canonical-alias",
							...aliasLifecycleMetadata(aliasRow),
						}
					}
				}
			}

			if (rules.englishRespellings) {
				const directionalHit = await findSingleDirectionalStreet(
					this.#runner,
					streetTable,
					level,
					scope,
					context.variants
				)

				if (directionalHit) return directionalHit
			}

			if (canon.key && canon.thoroughfareClass === null && canon.core.length >= MIN_BARE_CORE_LENGTH) {
				const coreTable = level === AddressKeyLevel.Postcode ? "street_core_postcode" : "street_core_locality"
				const skelTable = level === AddressKeyLevel.Postcode ? "street_skel_postcode" : "street_skel_locality"

				const bareCoreOutcome = await findSingleBareCoreStreet(this.#runner, {
					streetTable,
					aliasTable,
					coreTable,
					skelTable,
					level,
					scope,
					canon,
					surfaceLocale: context.surfaceLocale,
					tables: context.tables,
					getAliasColumns,
				})

				if (bareCoreOutcome.status === "hit") return bareCoreOutcome.hit

				if (bareCoreOutcome.status === "ambiguous") return null
			}
		}

		return null
	}

	#aliasScopes(query: AddressKeyQuery): AliasScopeTarget[] {
		const scopes: AliasScopeTarget[] = []

		const postcode = addressPostcodeKey(this.#country, query.postcode)

		if (postcode) {
			scopes.push({
				level: AddressKeyLevel.Postcode,
				keyTable: "key_postcode",
				aliasTable: "street_alias_postcode",
				coreTable: "street_core_postcode",
				skelTable: "street_skel_postcode",
				streetTable: "street_postcode",
				value: postcode,
			})
		}

		for (const locality of query.localities ?? []) {
			const key = normalizeLocalityForKeyLocale(locality, this.#locale)

			if (!key) continue

			scopes.push({
				level: AddressKeyLevel.Locality,
				keyTable: "key_locality",
				aliasTable: "street_alias_locality",
				coreTable: "street_core_locality",
				skelTable: "street_skel_locality",
				streetTable: "street_locality",
				value: key,
			})
		}

		return scopes
	}

	async #probeScopedNumberForms(
		table: "key_postcode" | "key_locality",
		level: AddressKeyLevel,
		scope: string,
		street: string,
		number: string,
		cap: number
	): Promise<Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> | null> {
		for (const form of houseNumberForms(number, this.#locale)) {
			const hits = await this.#scoped(table, level, scope, street, form.number, cap)

			if (hits.length) {
				return { level, scopeValue: scope, hits, matchedNumber: form.number, numberMatch: form.match }
			}
		}

		return null
	}

	async #stepOneScopedLadder(
		query: AddressKeyQuery,
		variants: ReadonlyArray<{ street: string; streetMatch: StreetMatchKind }>,
		numberForms: ReadonlyArray<{ number: string; match: AddressKeyAnswer["numberMatch"] }>,
		cap: number
	): Promise<AddressKeyAnswer | null> {
		const scope = {
			postcode: addressPostcodeKey(this.#country, query.postcode),
			localityKeys: (query.localities ?? [])
				.map((l) => normalizeLocalityForKeyLocale(l, this.#locale))
				.filter((key) => key.length > 0),
			placeIDs: (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0),
			subregion: query.subregion?.trim() ? normalizeLocalityForKeyLocale(query.subregion, this.#locale) : "",
		}

		const hasPlace = scope.placeIDs.length > 0 && (await this.#optionalTables()).has("key_place")

		const levels: AddressKeyLevel[] = [
			...(scope.postcode ? [AddressKeyLevel.Postcode] : []),
			...(scope.localityKeys.length ? [AddressKeyLevel.Locality] : []),
			...(hasPlace ? [AddressKeyLevel.Place] : []),
		]

		for (const level of levels) {
			for (const { street, streetMatch } of variants) {
				for (const form of numberForms) {
					const probed = await this.#probeLevel(level, street, form.number, scope, cap)

					if (probed.hits.length) {
						return {
							level,
							scopeValue: probed.scopeValue,
							hits: probed.hits,
							matchedNumber: form.number,
							numberMatch: form.match,
							matchedStreet: street,
							streetMatch,
						}
					}
				}
			}
		}

		return null
	}

	async #probeRegionLevel(
		variants: ReadonlyArray<{ street: string; streetMatch: StreetMatchKind }>,
		numberForms: ReadonlyArray<{ number: string; match: AddressKeyAnswer["numberMatch"] }>,
		cap: number
	): Promise<AddressKeyAnswer | null> {
		const emptyScope = { postcode: null, localityKeys: [], placeIDs: [], subregion: "" }

		for (const { street, streetMatch } of variants) {
			for (const form of numberForms) {
				const probed = await this.#probeLevel(AddressKeyLevel.Region, street, form.number, emptyScope, cap)

				if (probed.hits.length) {
					return {
						level: AddressKeyLevel.Region,
						scopeValue: null,
						hits: probed.hits,
						matchedNumber: form.number,
						numberMatch: form.match,
						matchedStreet: street,
						streetMatch,
					}
				}
			}
		}

		return null
	}

	async #probeLevel(
		level: AddressKeyLevel,
		street: string,
		number: string,
		scope: { postcode: string | null; localityKeys: readonly string[]; placeIDs: readonly number[]; subregion: string },
		cap: number
	): Promise<{ hits: AddressKeyHit[]; scopeValue: string | null }> {
		if (level === AddressKeyLevel.Postcode) {
			return {
				hits: await this.#scoped("key_postcode", level, scope.postcode!, street, number, cap),
				scopeValue: scope.postcode!,
			}
		}

		if (level === AddressKeyLevel.Subregion) {
			return {
				hits: await this.#scoped("key_subregion", level, scope.subregion, street, number, cap),
				scopeValue: scope.subregion,
			}
		}

		if (level === AddressKeyLevel.Locality) {
			for (const key of scope.localityKeys) {
				const hits = await this.#scoped("key_locality", level, key, street, number, cap)

				if (hits.length) return { hits, scopeValue: key }
			}

			return { hits: [], scopeValue: null }
		}

		if (level === AddressKeyLevel.Place) {
			for (const wofID of scope.placeIDs) {
				const rows = await this.#runner.query<KeyRow>(
					`SELECT lat, lon, address_id, source_id FROM key_place WHERE wof_id = ? AND street = ? AND number = ? LIMIT ${cap}`,
					[wofID, street, number]
				)

				if (rows.length) return { hits: rows.map((row) => toKeyHit(row, level)), scopeValue: String(wofID) }
			}

			return { hits: [], scopeValue: null }
		}

		const rows = await this.#runner.query<KeyRow>(
			`SELECT lat, lon, address_id, source_id FROM key_region WHERE street = ? AND number = ? LIMIT ${cap}`,
			[street, number]
		)

		return { hits: rows.map((row) => toKeyHit(row, level)), scopeValue: null }
	}

	async #scoped(
		table: "key_postcode" | "key_locality" | "key_subregion",
		level: AddressKeyLevel,
		scope: string,
		street: string,
		number: string,
		cap = this.#cap
	): Promise<AddressKeyHit[]> {
		const rows = await this.#runner.query<KeyRow>(SELECT_SCOPED(table, cap), [scope, street, number])

		return rows.map((row) => toKeyHit(row, level))
	}
}
