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
import {
	ADDRESS_LIFECYCLE_STATUSES,
	AddressLifecycleStatus,
	type NumberMatchKind,
	type StreetMatchKind,
} from "@mailwoman/core/resolver"

import { addressPostcodeKey } from "#address/keys/postcode"
import { houseNumberForms } from "#address/number-forms"
import {
	canonicalStreetKey,
	findFuzzyEdit1Streets,
	FUZZY_SCOPE_ROW_LIMIT,
	hasTrailingParentheticalDisambiguator,
	MIN_FUZZY_CORE_LENGTH,
	type ScopedStreetAliasRow,
} from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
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
	 * Lifecycle status of the matched alias when resolved through a `retired` or `historical` alias.
	 */
	matchedStatus?: AddressLifecycleStatus
	/**
	 * Canonical active street name that superseded the matched `retired` or `historical` alias.
	 */
	currentStreet?: string
}

/**
 * What a parse resolved, in the encoder's terms.
 */
export interface AddressKeyQuery {
	street: string
	number: string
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
 * The rows the first answering level returned, at most {@link AddressKeyLookupOptions.rowCap}, with the level.
 *
 * Several rows mean namesake points under one key: two sources for one address,
 * or one street and number repeated within the scope.
 * The caller ranks them.
 */
export interface AddressKeyAnswer {
	level: AddressKeyLevel
	hits: AddressKeyHit[]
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
}

interface KeyRow {
	lat: number
	lon: number
	address_id: number
	source_id: number
}

interface PrefixedKeyRow extends KeyRow {
	number: string
}

interface StreetRow {
	lat: number
	lon: number
	min_lat: number
	max_lat: number
	min_lon: number
	max_lon: number
	points: number
}

interface AliasLifecycleColumns {
	status: boolean
	supersededBy: boolean
}

interface StreetAliasRow {
	street: string
	street_canon?: string
	status?: unknown
	superseded_by?: unknown
}

interface FuzzyStreetAliasRow extends ScopedStreetAliasRow {
	status?: unknown
	superseded_by?: unknown
}

function normalizeLifecycleStatus(value: unknown): AddressLifecycleStatus | null {
	return typeof value === "string" && (ADDRESS_LIFECYCLE_STATUSES as readonly string[]).includes(value)
		? (value as AddressLifecycleStatus)
		: null
}

function isRetiredOrHistorical(status: AddressLifecycleStatus | null): boolean {
	return status === AddressLifecycleStatus.Retired || status === AddressLifecycleStatus.Historical
}

function aliasLifecycleMetadata(row: {
	street: string
	status?: unknown
	superseded_by?: unknown
}): Pick<AddressKeyAnswer, "matchedStatus" | "currentStreet"> {
	const status = normalizeLifecycleStatus(row.status)

	if (!isRetiredOrHistorical(status)) return {}

	const superseded = typeof row.superseded_by === "string" && row.superseded_by.trim() ? row.superseded_by.trim() : null

	return {
		matchedStatus: status!,
		currentStreet: superseded ?? row.street,
	}
}

function orderActiveAliasesFirst<Row extends { status?: unknown }>(rows: readonly Row[]): Row[] {
	const active: Row[] = []
	const inactive: Row[] = []

	for (const row of rows) {
		if (isRetiredOrHistorical(normalizeLifecycleStatus(row.status))) {
			inactive.push(row)
		} else {
			active.push(row)
		}
	}

	return [...active, ...inactive]
}

function aliasSelectList(base: string, columns: AliasLifecycleColumns | undefined): string {
	const statusCol = columns?.status ? ", status" : ""
	const supersededCol = columns?.supersededBy ? ", superseded_by" : ""

	return `${base}${statusCol}${supersededCol}`
}

const SELECT_SCOPED = (table: string, cap: number) =>
	`SELECT lat, lon, address_id, source_id FROM ${table} WHERE scope = ? AND street = ? AND number = ? LIMIT ${cap}`

const SELECT_STREET = (table: "street_postcode" | "street_locality" | "street_place") =>
	`SELECT lat, lon, min_lat, max_lat, min_lon, max_lon, points FROM ${table} WHERE scope = ? AND street = ? LIMIT 1`

const PARENTHETICAL_ALIAS_LIMIT = 16
const LEADING_LETTER_SUFFIX_STREET = /^([A-Za-z])\s+(.{3,})$/u
const DIGITS_ONLY = /^\d+$/u
const PREMISE_DESIGNATOR_NUMBER = /^(?=.*\d)[a-z0-9]{1,8}(?:[/-][a-z0-9]{1,4})?$/u

/**
 * English premise designator prefixes stored verbatim in OSM `addr:housenumber`
 * (`house 11`, `plot # 13/a`, `plot 5h`, `shop # 6`, `building no 69`, `villa 28`, `office no1`).
 *
 * Probed strictly within postcode, locality, or place scope after exact, alias, and fuzzy steps miss,
 * and accepted only when every matched row in that scope shares one stored `number` key.
 */
const ENGLISH_PREMISE_DESIGNATOR_PREFIXES = [
	"house ",
	"house # ",
	"house no ",
	"house no. ",
	"house#",
	"plot ",
	"plot # ",
	"plot no ",
	"plot no. ",
	"plot#",
	"shop ",
	"shop # ",
	"shop no ",
	"shop no. ",
	"shop#",
	"villa ",
	"building ",
	"building no ",
	"building no. ",
	"building # ",
	"office ",
	"office # ",
	"office no ",
	"office no. ",
	"office no",
] as const

const VIETNAMESE_PREMISE_DESIGNATOR_PREFIXES = [
	"số ",
	"số nhà ",
	"nhà ",
	"lô ",
	"lo ",
	"sn ",
	"kiot ",
	"kiốt ",
	"tổ ",
	"khu ",
] as const

const LOCALE_PREMISE_DESIGNATOR_PREFIXES: Readonly<Record<string, readonly string[]>> = {
	vn: VIETNAMESE_PREMISE_DESIGNATOR_PREFIXES,
}

function premiseDesignatorPrefixesFor(locale: StreetLocale): readonly string[] | null {
	if (streetKeyRulesOf(locale).englishRespellings) return ENGLISH_PREMISE_DESIGNATOR_PREFIXES

	return LOCALE_PREMISE_DESIGNATOR_PREFIXES[locale] ?? null
}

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

	/**
	 * Checks once (lazily, on the first exact miss) which alias and street-aggregate
	 * tables exist in `lookup.db`, so legacy files built without `street_alias_*` keep
	 * answering without throwing and exact Step 1 hits issue zero extra queries.
	 */
	readonly #optionalTables = memoizeResettable(async (): Promise<ReadonlySet<string>> => {
		const rows = await this.#runner.query<{ name: string }>(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('key_place', 'street_alias_postcode', 'street_alias_locality', 'street_postcode', 'street_locality', 'street_place')",
			[]
		)

		return new Set(rows.map((row) => String(row.name)))
	})

	/**
	 * Checks once per open handle whether each `street_alias_*` table defines the
	 * optional ISO 19160-1 `status` and `superseded_by` columns.
	 *
	 * Sealed legacy databases without those columns keep answering unchanged.
	 */
	readonly #aliasColumns = memoizeResettable(async (): Promise<ReadonlyMap<string, AliasLifecycleColumns>> => {
		const tables = await this.#optionalTables()
		const columnsByTable = new Map<string, AliasLifecycleColumns>()

		for (const table of ["street_alias_postcode", "street_alias_locality"] as const) {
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
		this.#cap = options.rowCap ?? 8
	}

	/**
	 * The first level's rows, or `null` when no level holds the street and number.
	 */
	async find(query: AddressKeyQuery): Promise<AddressKeyAnswer | null> {
		const number = query.number.trim() ? normalizeHouseNumberForKey(query.number, this.#locale) : ""

		if (!number) return null

		const surfaceLocale = streetLocaleForSurface(query.street, this.#locale)
		const variants = streetKeyVariants(query.street, surfaceLocale)

		const numberForms = [...houseNumberForms(number, this.#locale)]

		const nonEmptyVariants = variants
			.map((street, index) => ({ street, streetMatch: (index === 0 ? "written" : "respelled") as StreetMatchKind }))
			.filter((entry) => entry.street.length > 0)

		// Step 1 probes each scope level across all street variants before dropping to a coarser level.
		const stepOne = await this.#stepOneLadder(query, nonEmptyVariants, numberForms)

		if (stepOne) return stepOne

		const canon = canonicalStreetKey(query.street, surfaceLocale)

		if (!canon.key) return null

		const scopes = this.#aliasScopes(query)
		const validPlaceIDs = (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)

		if (!scopes.length && !validPlaceIDs.length) return null

		const tables = await this.#optionalTables()
		const tried = new Set<string>(variants)

		// Step 2: canonical-alias via one B-tree seek on `street_alias_postcode` / `street_alias_locality`,
		// followed by a bounded prefix range seek for trailing parenthetical section disambiguators.
		for (const scope of scopes) {
			if (!tables.has(scope.aliasTable)) continue

			const aliasColumns = await this.#aliasColumns()
			const scopeAliasCols = aliasColumns.get(scope.aliasTable)

			const aliasRows = await this.#runner.query<StreetAliasRow>(
				`SELECT ${aliasSelectList("street", scopeAliasCols)} FROM ${scope.aliasTable} WHERE scope = ? AND street_canon = ?`,
				[scope.value, canon.key]
			)

			for (const aliasRow of orderActiveAliasesFirst(aliasRows)) {
				const { street } = aliasRow

				if (tried.has(street)) continue

				const hit = await this.#probeScopedNumberForms(scope.keyTable, scope.level, scope.value, street, number)

				if (hit) {
					return { ...hit, matchedStreet: street, streetMatch: "canonical-alias", ...aliasLifecycleMetadata(aliasRow) }
				}
			}

			const parentheticalRows = await this.#runner.query<StreetAliasRow & { street_canon: string }>(
				`SELECT ${aliasSelectList("street_canon, street", scopeAliasCols)} FROM ${scope.aliasTable} WHERE scope = ? AND street_canon >= ? AND street_canon < ? LIMIT ${PARENTHETICAL_ALIAS_LIMIT}`,
				[scope.value, `${canon.key} (`, `${canon.key} )`]
			)

			for (const parentheticalRow of orderActiveAliasesFirst(parentheticalRows)) {
				const { street_canon: streetCanon, street } = parentheticalRow

				if (tried.has(street) || !hasTrailingParentheticalDisambiguator(streetCanon, canon.key)) continue

				const hit = await this.#probeScopedNumberForms(scope.keyTable, scope.level, scope.value, street, number)

				if (hit) {
					return {
						...hit,
						matchedStreet: street,
						streetMatch: "canonical-alias",
						...aliasLifecycleMetadata(parentheticalRow),
					}
				}
			}
		}

		// Step 3: scoped 1-edit fuzzy recovery, unique confirmed street only.
		if (canon.core.length >= MIN_FUZZY_CORE_LENGTH) {
			for (const scope of scopes) {
				let scopeRows: FuzzyStreetAliasRow[]

				if (tables.has(scope.aliasTable)) {
					const aliasColumns = await this.#aliasColumns()
					const scopeAliasCols = aliasColumns.get(scope.aliasTable)

					scopeRows = await this.#runner.query<FuzzyStreetAliasRow>(
						`SELECT ${aliasSelectList("street_canon, street AS street_norm", scopeAliasCols)} FROM ${scope.aliasTable} WHERE scope = ? LIMIT ${FUZZY_SCOPE_ROW_LIMIT + 1}`,
						[scope.value]
					)
				} else if (tables.has(scope.streetTable)) {
					const rawRows = await this.#runner.query<{ street: string }>(
						`SELECT street FROM ${scope.streetTable} WHERE scope = ? LIMIT ${FUZZY_SCOPE_ROW_LIMIT + 1}`,
						[scope.value]
					)

					scopeRows = rawRows.map((row) => ({
						street_canon: canonicalStreetKey(row.street, surfaceLocale).key,
						street_norm: row.street,
					}))
				} else {
					continue
				}

				const candidates = findFuzzyEdit1Streets(canon, scopeRows)

				if (!candidates.length) continue

				let unique: (Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> & { matchedStreet: string }) | null = null
				let confirmedCount = 0

				for (const candidate of candidates) {
					const hit = await this.#probeScopedNumberForms(scope.keyTable, scope.level, scope.value, candidate, number)

					if (!hit) continue

					confirmedCount++

					if (confirmedCount > 1) return null

					const matchedRows = scopeRows.filter(
						(row) => row.street_norm === candidate && findFuzzyEdit1Streets(canon, [row]).length > 0
					)

					const chosenAliasRow = orderActiveAliasesFirst(matchedRows)[0]

					const lifecycle = chosenAliasRow
						? aliasLifecycleMetadata({
								street: candidate,
								status: chosenAliasRow.status,
								superseded_by: chosenAliasRow.superseded_by,
							})
						: {}

					unique = { ...hit, matchedStreet: candidate, ...lifecycle }
				}

				if (confirmedCount === 1 && unique) {
					return { ...unique, streetMatch: "fuzzy-edit1" }
				}
			}
		}

		// Step 4: recover a displaced single-letter house-number suffix prefixed to the street
		// (for example `C Finkeldeweg 78` to `finkeldeweg` and `78c`, or `56 e St-5` to `st-5` and `56 e`),
		// strictly within postcode, locality, or place scope.
		const suffixAnswer = await this.#probeLeadingLetterSuffix(
			scopes,
			validPlaceIDs,
			tables,
			query.street,
			number,
			surfaceLocale
		)

		if (suffixAnswer) return suffixAnswer

		// Step 5: for layers with literal premise designator prefixes
		// (`house 11`, `plot # 13/a`, `shop # 6`, `building no 69`, `số 6`, `lô 1`, `nhà 28`),
		// probe prefixed forms strictly in scope and accept only one stored key per scope.
		const premisePrefixes = PREMISE_DESIGNATOR_NUMBER.test(number) ? premiseDesignatorPrefixesFor(this.#locale) : null

		if (premisePrefixes) {
			return this.#probePremiseDesignatorNumbersInScope(
				scopes,
				validPlaceIDs,
				tables,
				variants,
				number,
				premisePrefixes
			)
		}

		return null
	}

	/**
	 * Reports whether `lookup.db` holds at least one row in `key_locality` or `key_place`
	 * for any of the queried locality names or Who's On First place IDs.
	 */
	async hasScopedRows(query: { localities?: readonly string[]; placeIDs?: readonly number[] }): Promise<boolean> {
		for (const locality of query.localities ?? []) {
			const key = normalizeLocalityForKey(locality)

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
	async findInLocalities(localities: readonly string[], street: string, number: string): Promise<AddressKeyHit[]> {
		for (const locality of localities) {
			const key = normalizeLocalityForKey(locality)

			if (!key) continue

			const hits = await this.#scoped("key_locality", AddressKeyLevel.Locality, key, street, number)

			if (hits.length) return hits
		}

		return []
	}

	async #probeLeadingLetterSuffix(
		scopes: ReadonlyArray<{ level: AddressKeyLevel; keyTable: "key_postcode" | "key_locality"; value: string }>,
		placeIDs: readonly number[],
		tables: ReadonlySet<string>,
		rawStreet: string,
		number: string,
		surfaceLocale: StreetLocale
	): Promise<AddressKeyAnswer | null> {
		if (!DIGITS_ONLY.test(number)) return null

		const match = LEADING_LETTER_SUFFIX_STREET.exec(rawStreet.trim())

		if (!match?.[1] || !match[2]) return null

		const letter = match[1].toLowerCase()
		const suffixedNumbers = [`${number}${letter}`, `${number} ${letter}`]
		const strippedVariants = streetKeyVariants(match[2], surfaceLocale)

		for (const street of strippedVariants) {
			if (!street) continue

			for (const suffixedNumber of suffixedNumbers) {
				for (const scope of scopes) {
					const hits = await this.#scoped(scope.keyTable, scope.level, scope.value, street, suffixedNumber)

					if (hits.length) {
						return {
							level: scope.level,
							hits,
							matchedNumber: suffixedNumber,
							numberMatch: "respelled",
							matchedStreet: street,
							streetMatch: "respelled",
						}
					}
				}

				if (placeIDs.length && tables.has("key_place")) {
					for (const wofID of placeIDs) {
						const rows = await this.#runner.query<KeyRow>(
							`SELECT lat, lon, address_id, source_id FROM key_place WHERE wof_id = ? AND street = ? AND number = ? LIMIT ${this.#cap}`,
							[wofID, street, suffixedNumber]
						)

						if (rows.length) {
							return {
								level: AddressKeyLevel.Place,
								hits: rows.map((row) => toHit(row, AddressKeyLevel.Place)),
								matchedNumber: suffixedNumber,
								numberMatch: "respelled",
								matchedStreet: street,
								streetMatch: "respelled",
							}
						}
					}
				}
			}
		}

		return null
	}

	async #probePremiseDesignatorNumbersInScope(
		scopes: ReadonlyArray<{ level: AddressKeyLevel; keyTable: "key_postcode" | "key_locality"; value: string }>,
		placeIDs: readonly number[],
		tables: ReadonlySet<string>,
		variants: readonly string[],
		number: string,
		prefixes: readonly string[]
	): Promise<AddressKeyAnswer | null> {
		const candidates = prefixes.map((prefix) => `${prefix}${number}`)
		const placeholders = candidates.map(() => "?").join(", ")
		const rowLimit = Math.max(this.#cap * 2, 16)

		const pickUnique = (
			rows: readonly PrefixedKeyRow[],
			level: AddressKeyLevel,
			street: string,
			streetMatch: StreetMatchKind
		): AddressKeyAnswer | null => {
			if (!rows.length) return null

			const matchedNumber = rows[0]!.number

			for (const row of rows) {
				if (row.number !== matchedNumber) return null
			}

			return {
				level,
				hits: rows.slice(0, this.#cap).map((row) => toHit(row, level)),
				matchedNumber,
				numberMatch: "respelled",
				matchedStreet: street,
				streetMatch,
			}
		}

		for (let i = 0; i < variants.length; i++) {
			const street = variants[i]!

			if (!street) continue

			const streetMatch: StreetMatchKind = i === 0 ? "written" : "respelled"

			for (const scope of scopes) {
				const rows = await this.#runner.query<PrefixedKeyRow>(
					`SELECT number, lat, lon, address_id, source_id FROM ${scope.keyTable} WHERE scope = ? AND street = ? AND number IN (${placeholders}) LIMIT ${rowLimit}`,
					[scope.value, street, ...candidates]
				)

				if (rows.length) {
					return pickUnique(rows, scope.level, street, streetMatch)
				}
			}

			if (placeIDs.length && tables.has("key_place")) {
				for (const wofID of placeIDs) {
					const rows = await this.#runner.query<PrefixedKeyRow>(
						`SELECT number, lat, lon, address_id, source_id FROM key_place WHERE wof_id = ? AND street = ? AND number IN (${placeholders}) LIMIT ${rowLimit}`,
						[wofID, street, ...candidates]
					)

					if (rows.length) {
						return pickUnique(rows, AddressKeyLevel.Place, street, streetMatch)
					}
				}
			}
		}

		return null
	}

	/**
	 * Finds the precomputed street aggregate row inside a postcode, locality, or place.
	 *
	 * When `query.postcode` is supplied, only `street_postcode` is queried.
	 * When `query.postcode` is absent, `street_locality` is queried first, then `street_place`
	 * (when present) for each resolved Who's On First place ID.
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
			.map((locality) => normalizeLocalityForKey(locality))
			.filter((key) => key.length > 0)

		const placeIDs = (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)

		if (postcodeRaw && !postcode) return null

		if (!postcode && !localities.length && !placeIDs.length) return null

		const tables = await this.#optionalTables()
		const surfaceLocale = streetLocaleForSurface(query.street, this.#locale)
		const variants = streetKeyVariants(query.street, surfaceLocale).filter((key) => key.length > 0)

		if (!variants.length) return null

		if (postcode) {
			if (!tables.has("street_postcode")) return null

			return this.#findStreetInTable("street_postcode", "street_alias_postcode", AddressKeyLevel.Postcode, [postcode], {
				street: query.street,
				surfaceLocale,
				variants,
				tables,
			})
		}

		if (localities.length && tables.has("street_locality")) {
			const hit = await this.#findStreetInTable(
				"street_locality",
				"street_alias_locality",
				AddressKeyLevel.Locality,
				localities,
				{ street: query.street, surfaceLocale, variants, tables }
			)

			if (hit) return hit
		}

		if (placeIDs.length && tables.has("street_place")) {
			for (const wofID of placeIDs) {
				const scope = String(wofID)

				for (const street of variants) {
					const [row] = await this.#runner.query<StreetRow>(SELECT_STREET("street_place"), [scope, street])

					if (row && Number(row.points) > 0) {
						return toStreetHit(row, AddressKeyLevel.Place, street)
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
		for (const scope of scopeValues) {
			for (const street of context.variants) {
				const [row] = await this.#runner.query<StreetRow>(SELECT_STREET(streetTable), [scope, street])

				if (row && Number(row.points) > 0) {
					return toStreetHit(row, level, street)
				}
			}

			if (!context.tables.has(aliasTable)) continue

			const canon = canonicalStreetKey(context.street, context.surfaceLocale)

			if (!canon.key) continue

			const aliasColumns = await this.#aliasColumns()
			const scopeAliasCols = aliasColumns.get(aliasTable)

			const aliasRows = await this.#runner.query<StreetAliasRow>(
				`SELECT ${aliasSelectList("street", scopeAliasCols)} FROM ${aliasTable} WHERE scope = ? AND street_canon = ?`,
				[scope, canon.key]
			)

			for (const aliasRow of orderActiveAliasesFirst(aliasRows)) {
				const [row] = await this.#runner.query<StreetRow>(SELECT_STREET(streetTable), [scope, aliasRow.street])

				if (row && Number(row.points) > 0) {
					return { ...toStreetHit(row, level, aliasRow.street), ...aliasLifecycleMetadata(aliasRow) }
				}
			}
		}

		return null
	}

	#aliasScopes(query: AddressKeyQuery): Array<{
		level: AddressKeyLevel
		keyTable: "key_postcode" | "key_locality"
		aliasTable: "street_alias_postcode" | "street_alias_locality"
		streetTable: "street_postcode" | "street_locality"
		value: string
	}> {
		const scopes: Array<{
			level: AddressKeyLevel
			keyTable: "key_postcode" | "key_locality"
			aliasTable: "street_alias_postcode" | "street_alias_locality"
			streetTable: "street_postcode" | "street_locality"
			value: string
		}> = []

		const postcode = addressPostcodeKey(this.#country, query.postcode)

		if (postcode) {
			scopes.push({
				level: AddressKeyLevel.Postcode,
				keyTable: "key_postcode",
				aliasTable: "street_alias_postcode",
				streetTable: "street_postcode",
				value: postcode,
			})
		}

		for (const locality of query.localities ?? []) {
			const key = normalizeLocalityForKey(locality)

			if (!key) continue

			scopes.push({
				level: AddressKeyLevel.Locality,
				keyTable: "key_locality",
				aliasTable: "street_alias_locality",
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
		number: string
	): Promise<Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> | null> {
		for (const form of houseNumberForms(number, this.#locale)) {
			const hits = await this.#scoped(table, level, scope, street, form.number)

			if (hits.length) {
				return { level, hits, matchedNumber: form.number, numberMatch: form.match }
			}
		}

		return null
	}

	async #stepOneLadder(
		query: AddressKeyQuery,
		variants: ReadonlyArray<{ street: string; streetMatch: StreetMatchKind }>,
		numberForms: ReadonlyArray<{ number: string; match: AddressKeyAnswer["numberMatch"] }>
	): Promise<AddressKeyAnswer | null> {
		const scope = {
			postcode: addressPostcodeKey(this.#country, query.postcode),
			localityKeys: (query.localities ?? []).map((l) => normalizeLocalityForKey(l)).filter((key) => key.length > 0),
			placeIDs: (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0),
			subregion: query.subregion?.trim() ? normalizeLocalityForKey(query.subregion) : "",
		}

		const hasPlace = scope.placeIDs.length > 0 && (await this.#optionalTables()).has("key_place")

		const levels: AddressKeyLevel[] = [
			...(scope.postcode ? [AddressKeyLevel.Postcode] : []),
			...(scope.localityKeys.length ? [AddressKeyLevel.Locality] : []),
			...(hasPlace ? [AddressKeyLevel.Place] : []),
			...(scope.subregion ? [AddressKeyLevel.Subregion] : []),
			AddressKeyLevel.Region,
		]

		for (const level of levels) {
			for (const { street, streetMatch } of variants) {
				for (const form of numberForms) {
					const hits = await this.#probeLevel(level, street, form.number, scope)

					if (hits.length) {
						return {
							level,
							hits,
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

	async #probeLevel(
		level: AddressKeyLevel,
		street: string,
		number: string,
		scope: { postcode: string | null; localityKeys: readonly string[]; placeIDs: readonly number[]; subregion: string }
	): Promise<AddressKeyHit[]> {
		if (level === AddressKeyLevel.Postcode) return this.#scoped("key_postcode", level, scope.postcode!, street, number)

		if (level === AddressKeyLevel.Subregion)
			return this.#scoped("key_subregion", level, scope.subregion, street, number)

		if (level === AddressKeyLevel.Locality) {
			for (const key of scope.localityKeys) {
				const hits = await this.#scoped("key_locality", level, key, street, number)

				if (hits.length) return hits
			}

			return []
		}

		if (level === AddressKeyLevel.Place) {
			for (const wofID of scope.placeIDs) {
				const rows = await this.#runner.query<KeyRow>(
					`SELECT lat, lon, address_id, source_id FROM key_place WHERE wof_id = ? AND street = ? AND number = ? LIMIT ${this.#cap}`,
					[wofID, street, number]
				)

				if (rows.length) return rows.map((row) => toHit(row, level))
			}

			return []
		}

		const rows = await this.#runner.query<KeyRow>(
			`SELECT lat, lon, address_id, source_id FROM key_region WHERE street = ? AND number = ? LIMIT ${this.#cap}`,
			[street, number]
		)

		return rows.map((row) => toHit(row, level))
	}

	async #scoped(
		table: "key_postcode" | "key_locality" | "key_subregion",
		level: AddressKeyLevel,
		scope: string,
		street: string,
		number: string
	): Promise<AddressKeyHit[]> {
		const rows = await this.#runner.query<KeyRow>(SELECT_SCOPED(table, this.#cap), [scope, street, number])

		return rows.map((row) => toHit(row, level))
	}
}

function toHit(row: KeyRow, level: AddressKeyLevel): AddressKeyHit {
	return {
		lat: Number(row.lat),
		lon: Number(row.lon),
		addressID: Number(row.address_id),
		sourceID: Number(row.source_id),
		level,
	}
}

function toStreetHit(
	row: StreetRow,
	level: typeof AddressKeyLevel.Postcode | typeof AddressKeyLevel.Locality | typeof AddressKeyLevel.Place,
	matchedStreet: string
): AddressStreetHit {
	return {
		lat: Number(row.lat),
		lon: Number(row.lon),
		minLat: Number(row.min_lat),
		maxLat: Number(row.max_lat),
		minLon: Number(row.min_lon),
		maxLon: Number(row.max_lon),
		points: Number(row.points),
		level,
		matchedStreet,
	}
}
