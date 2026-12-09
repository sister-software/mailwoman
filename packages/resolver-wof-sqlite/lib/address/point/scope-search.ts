// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Postcode scope normalization and `street_scope_index` search helpers for `AddressPointSqliteLookup`.
 *
 * Kept beside `point.ts` so postcode spacing normalization, `canonical-alias` lookup,
 * and scoped `fuzzy-edit1` lookup stay isolated and testable.
 */

import type { DatabaseClient } from "@mailwoman/sqlite/client"

import {
	canonicalStreetKey,
	findFuzzyEdit1Streets,
	FUZZY_SCOPE_ROW_LIMIT,
	hasTrailingParentheticalDisambiguator,
	MIN_FUZZY_CORE_LENGTH,
} from "#labels/street/canonical"
import { type NameKey, type StreetKey, streetKeyRulesOf, type StreetLocale } from "#labels/street/normalize"
import { hasTable, prepareAll, type PreparedAll } from "#sqlite-utils"

/**
 * Computes the normalized postcode scope key for `postcode` under `locale`
 * (uppercased with whitespace stripped, and ZIP+4 reduced to 5 digits for `us`).
 */
export function postcodeScopeKey(postcode: string | null | undefined, locale: StreetLocale): string | null {
	return streetKeyRulesOf(locale).postcodeKey(postcode)
}

/**
 * Returns the postcode strings to probe in `address_point`: the trimmed
 * written value first, followed by the compact normalized key when it differs
 * (such as `"4413 ND"` → `"4413ND"` or `"SW1A 1AA"` → `"SW1A1AA"`).
 */
export function postcodeProbeForms(postcode: string, locale: StreetLocale): string[] {
	const raw = postcode.trim()

	if (!raw) return []

	const compact = postcodeScopeKey(raw, locale)

	return compact && compact !== raw ? [raw, compact] : [raw]
}

/**
 * Reports whether a stored row postcode and a queried postcode normalize to
 * the same postcode key under `locale`.
 */
export function postcodesAgree(stored: string, queried: string, locale: StreetLocale): boolean {
	return postcodeScopeKey(stored, locale) === postcodeScopeKey(queried, locale)
}

const PARENTHETICAL_ALIAS_LIMIT = 16

/**
 * Prepared statements over `street_scope_index`, opened once when the table exists.
 */
export interface StreetScopeIndexQueries {
	byCanon: PreparedAll<
		[scopeKind: "postcode" | "locality", scope: string, streetCanon: string],
		{ street_norm: StreetKey }
	>
	byCanonPrefix: PreparedAll<
		[scopeKind: "postcode" | "locality", scope: string, lowerCanon: string, upperCanon: string],
		{ street_canon: string; street_norm: StreetKey }
	>
	byScope: PreparedAll<
		[scopeKind: "postcode" | "locality", scope: string],
		{ street_canon: string; street_norm: StreetKey }
	>
}

/**
 * Prepares the `street_scope_index` statements if the open database contains that table,
 * or returns `null` for legacy extracts built without it.
 */
export function prepareStreetScopeIndexQueries<DB>(db: DatabaseClient<DB>): StreetScopeIndexQueries | null {
	if (!hasTable(db, "street_scope_index")) return null

	return {
		byCanon: prepareAll(
			db,
			"SELECT street_norm FROM street_scope_index WHERE scope_kind = ? AND scope = ? AND street_canon = ?"
		),
		byCanonPrefix: prepareAll(
			db,
			`SELECT street_canon, street_norm FROM street_scope_index WHERE scope_kind = ? AND scope = ? AND street_canon >= ? AND street_canon < ? LIMIT ${PARENTHETICAL_ALIAS_LIMIT}`
		),
		byScope: prepareAll(
			db,
			`SELECT street_canon, street_norm FROM street_scope_index WHERE scope_kind = ? AND scope = ? LIMIT ${FUZZY_SCOPE_ROW_LIMIT + 1}`
		),
	}
}

/**
 * Result of a Step 2 (`canonical-alias`) or Step 3 (`fuzzy-edit1`) match through `street_scope_index`.
 */
export interface ScopedStreetMatch<Hit> {
	hit: Hit
	matchedStreet: StreetKey
	streetMatch: "canonical-alias" | "fuzzy-edit1"
}

/**
 * Runs Step 2 (`canonical-alias`) and Step 3 (`fuzzy-edit1`) over `street_scope_index`
 * after Step 1 exact lookup missed.
 *
 * Step 2 issues one B-tree seek per available scope on `(scope_kind, scope, street_canon)`.
 * Step 3 scans contiguous scope rows up to {@link FUZZY_SCOPE_ROW_LIMIT},
 * filters candidates by thoroughfare class and 1-edit Damerau-Levenshtein distance
 * on the core (length `>= 5`), confirms the exact house number via `probeInScope`,
 * and abstains unless exactly one distinct `street_norm` confirms.
 */
export function searchStreetScopeIndex<Hit>(params: {
	queries: StreetScopeIndexQueries
	streetRaw: string
	locale: StreetLocale
	tried: ReadonlySet<string>
	postcodeScope: string | null
	localityScope: string | null
	probeInScope: (scopeKind: "postcode" | "locality", streetNorm: StreetKey) => Hit | null
}): ScopedStreetMatch<Hit> | null {
	const { queries, streetRaw, locale, tried, postcodeScope, localityScope, probeInScope } = params
	const canon = canonicalStreetKey(streetRaw, locale)

	if (!canon.key) return null

	const scopes: Array<{ kind: "postcode" | "locality"; scope: string }> = []

	if (postcodeScope) {
		scopes.push({ kind: "postcode", scope: postcodeScope })
	}

	if (localityScope) {
		scopes.push({ kind: "locality", scope: localityScope })
	}

	if (!scopes.length) return null

	// Step 2: canonical-alias via one B-tree seek per scope.
	// On a miss, run a bounded prefix range seek for registers with a trailing parenthetical disambiguator.
	for (const { kind, scope } of scopes) {
		const aliasRows = queries.byCanon(kind, scope, canon.key)

		for (const { street_norm: streetNorm } of aliasRows) {
			if (tried.has(streetNorm)) continue

			const hit = probeInScope(kind, streetNorm)

			if (hit) {
				return { hit, matchedStreet: streetNorm, streetMatch: "canonical-alias" }
			}
		}

		const parentheticalRows = queries.byCanonPrefix(kind, scope, `${canon.key} (`, `${canon.key} )`)

		for (const { street_canon: streetCanon, street_norm: streetNorm } of parentheticalRows) {
			if (tried.has(streetNorm) || !hasTrailingParentheticalDisambiguator(streetCanon, canon.key)) continue

			const hit = probeInScope(kind, streetNorm)

			if (hit) {
				return { hit, matchedStreet: streetNorm, streetMatch: "canonical-alias" }
			}
		}
	}

	// Step 3: scoped 1-edit fuzzy recovery, unique confirmed street only.
	if (canon.core.length < MIN_FUZZY_CORE_LENGTH) return null

	for (const { kind, scope } of scopes) {
		const scopeRows = queries.byScope(kind, scope)
		const candidates = findFuzzyEdit1Streets(canon, scopeRows)

		if (!candidates.length) continue

		let unique: { hit: Hit; matchedStreet: StreetKey } | null = null
		let confirmedCount = 0

		for (const candidate of candidates) {
			const streetNorm = candidate as StreetKey
			const hit = probeInScope(kind, streetNorm)

			if (!hit) continue

			confirmedCount++

			if (confirmedCount > 1) {
				return null
			}

			unique = { hit, matchedStreet: streetNorm }
		}

		if (confirmedCount === 1 && unique) {
			return { hit: unique.hit, matchedStreet: unique.matchedStreet, streetMatch: "fuzzy-edit1" }
		}
	}

	return null
}

/**
 * Extracts a sub-unit token from a normalized house number when probing its base form.
 */
export function fallbackUnitForBase(writtenNumber: string, baseNumber: string): string | null {
	if (writtenNumber.startsWith(`${baseNumber}/`)) {
		return writtenNumber.slice(baseNumber.length + 1).trim() || null
	}

	const letter = /^(\d+)\s*([a-z])$/.exec(writtenNumber)

	if (letter && letter[1] === baseNumber) {
		return letter[2]!
	}

	return null
}

function slashSplitLocalityForms(locality: string): string[] {
	const trimmed = locality.trim()

	if (!trimmed) return []

	if (!trimmed.includes("/")) return [trimmed]

	return [trimmed, ...trimmed.split("/").map((part) => part.trim())].filter(
		(part, index, all) => part.length > 0 && all.indexOf(part) === index
	)
}

/**
 * Collects deduplicated alternate locality spellings to retry after the primary scope missed.
 *
 * Includes bilingual slash branches, `localities`, and `subregion` when `includeSubregion` holds.
 */
export function collectAlternateLocalities(params: {
	primaryLocality?: string | null
	triedKeys?: readonly NameKey[]
	localities?: readonly string[]
	subregion?: string | null
	includeSubregion: boolean
	localityKey: (raw: string) => NameKey
}): string[] {
	const tried = new Set<NameKey>(params.triedKeys)

	if (params.primaryLocality) {
		tried.add(params.localityKey(params.primaryLocality))
	}

	const alternates: string[] = []

	const push = (raw: string | null | undefined) => {
		if (!raw) return

		for (const form of slashSplitLocalityForms(raw)) {
			const key = params.localityKey(form)

			if (!key || tried.has(key)) continue

			tried.add(key)
			alternates.push(form)
		}
	}

	if (params.primaryLocality?.includes("/")) {
		push(params.primaryLocality)
	}

	for (const candidate of params.localities ?? []) {
		push(candidate)
	}

	if (params.includeSubregion) {
		push(params.subregion)
	}

	return alternates
}
