// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Scoped canonical-alias, directional-relaxation, bare-core, Pigeonhole 1-edit core,
 * and multilingual skeleton street recovery queries used by {@link AddressKeyLookup}.
 */

import { allowsScriptEdit1Recovery } from "@mailwoman/codex/names/script-folds"
import { isEligibleSkeleton, streetSkeleton } from "@mailwoman/codex/names/skeleton"
import { AbbreviationToDirectional } from "@mailwoman/codex/us"
import type { StreetMatchKind, WorkBudgetTracker } from "@mailwoman/core/resolver"
import { oneEditDistance } from "@mailwoman/match/comparators"
import { keyboardLayoutForLocale, rankByWeightedEdit } from "@mailwoman/match/weighted-edit"

import type { AddressKeyAnswer, AddressKeyLevel, AddressStatementRunner } from "#address/keys/lookup"
import {
	type AliasLifecycleColumns,
	aliasLifecycleMetadata,
	aliasSelectList,
	orderActiveAliasesFirst,
	selectDirectionalRelaxedCandidates,
} from "#address/keys/lookup/probes"
import {
	type CanonicalStreetKey,
	canonicalStreetKey,
	findBareCoreStreets,
	FUZZY_SCOPE_ROW_LIMIT,
	hasTrailingParentheticalDisambiguator,
	MIN_BARE_CORE_LENGTH,
	parseCanonicalStreetKey,
	PIGEONHOLE_RANGE_ROW_CAP,
	pigeonholeCorePrefixes,
	prefixUpperBound,
	reverseCodePoints,
	type ScopedStreetAliasRow,
	STREET_SKEL_ROW_CAP,
} from "#labels/street/canonical"
import {
	directionalRelaxedKeys,
	splitStreetEdgeDirectionals,
	type StreetKey,
	type StreetLocale,
} from "#labels/street/normalize"

export interface AliasScopeTarget {
	level: AddressKeyLevel
	keyTable: "key_postcode" | "key_locality"
	aliasTable: "street_alias_postcode" | "street_alias_locality"
	coreTable: "street_core_postcode" | "street_core_locality"
	skelTable: "street_skel_postcode" | "street_skel_locality"
	streetTable: "street_postcode" | "street_locality"
	value: string
}

export interface FuzzyStreetAliasRow extends ScopedStreetAliasRow {
	status?: unknown
	superseded_by?: unknown
}

export interface StreetAggregateRow {
	lat: number
	lon: number
	min_lat: number
	max_lat: number
	min_lon: number
	max_lon: number
	points: number
}

interface StreetAliasRow {
	street: string
	street_canon?: string
	status?: unknown
	superseded_by?: unknown
}

export type ScopedRecoveryOutcome =
	| { status: "hit"; answer: AddressKeyAnswer }
	| { status: "ambiguous" }
	| { status: "truncated" }
	| { status: "miss" }

export type ProbeScopedNumberForms = (
	table: "key_postcode" | "key_locality",
	level: AddressKeyLevel,
	scope: string,
	street: string,
	number: string,
	cap: number
) => Promise<Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> | null>

export interface CanonicalAliasProbeOptions {
	scopes: readonly AliasScopeTarget[]
	tables: ReadonlySet<string>
	canon: CanonicalStreetKey
	tried: ReadonlySet<string>
	number: string
	cap: number
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
	probeNumberForms: ProbeScopedNumberForms
}

export interface PigeonholeProbeOptions {
	scope: AliasScopeTarget
	canon: CanonicalStreetKey
	surfaceLocale: StreetLocale
	number: string
	cap: number
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
	probeNumberForms: ProbeScopedNumberForms
	rowCap?: number
}

export interface StreetSkeletonProbeOptions {
	scope: AliasScopeTarget
	canon: CanonicalStreetKey
	surfaceLocale: StreetLocale
	tried: ReadonlySet<string>
	number: string
	cap: number
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
	probeNumberForms: ProbeScopedNumberForms
	rowCap?: number
}

export interface BareCoreProbeOptions {
	scope: AliasScopeTarget
	tables: ReadonlySet<string>
	canon: CanonicalStreetKey
	allowEdgeDirStrip: boolean
	queryOmittedDirectional: boolean
	number: string
	cap: number
	loadLegacyScopeRows: (scope: AliasScopeTarget) => Promise<FuzzyStreetAliasRow[] | null>
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
	probeNumberForms: ProbeScopedNumberForms
	rowCap?: number
}

const PARENTHETICAL_ALIAS_LIMIT = 16

const CORE_DIRECTIONALS: readonly string[] = [
	...new Set([...AbbreviationToDirectional.values()].map((name) => name.toLowerCase().replaceAll(" ", ""))),
]

function dedupeAliasRows(rows: readonly FuzzyStreetAliasRow[]): FuzzyStreetAliasRow[] {
	const seen = new Set<string>()
	const unique: FuzzyStreetAliasRow[] = []

	for (const row of rows) {
		const key = `${row.street_canon}\0${row.street_norm}`

		if (seen.has(key)) continue
		seen.add(key)
		unique.push(row)
	}

	return unique
}

function rankUniqueCandidateStreets(
	queryCore: string,
	rows: readonly FuzzyStreetAliasRow[],
	surfaceLocale: StreetLocale
): string[] {
	const bestCoreByStreet = new Map<string, string>()

	for (const row of rows) {
		const candCore = parseCanonicalStreetKey(row.street_canon).core

		if (!bestCoreByStreet.has(row.street_norm)) {
			bestCoreByStreet.set(row.street_norm, candCore)
		}
	}

	const entries = [...bestCoreByStreet.entries()].map(([street, core]) => ({ street, core }))

	if (entries.length <= 1) return entries.map((entry) => entry.street)

	return rankByWeightedEdit(queryCore, entries, (entry) => entry.core, {
		layout: keyboardLayoutForLocale(surfaceLocale),
	}).map((ranked) => ranked.item.street)
}

/**
 * Probes canonical street aliases and trailing parenthetical section disambiguators.
 *
 * Uses `street_core_*` when present so Step 2 shares B-tree pages with Steps 2a, 2b, and 3.
 * Falls back to `street_alias_*` on older layers.
 */
export async function probeCanonicalAliasInScopes(
	runner: AddressStatementRunner,
	options: CanonicalAliasProbeOptions
): Promise<AddressKeyAnswer | null> {
	const { scopes, tables, canon, tried, number, cap, getAliasColumns, probeNumberForms } = options

	for (const scope of scopes) {
		const useCore = tables.has(scope.coreTable)

		if (!useCore && !tables.has(scope.aliasTable)) continue

		const aliasColumns = await getAliasColumns()
		const scopeCols = aliasColumns.get(useCore ? scope.coreTable : scope.aliasTable)

		let exactAliasRows: StreetAliasRow[]
		let parentheticalRows: Array<StreetAliasRow & { street_canon: string }>

		if (useCore) {
			const combined = await runner.query<StreetAliasRow & { street_canon: string }>(
				`SELECT ${aliasSelectList("street_canon, street", scopeCols)} FROM ${scope.coreTable} WHERE scope = ? AND rev_flag = 0 AND core_key >= ? AND core_key < ? LIMIT ${PARENTHETICAL_ALIAS_LIMIT * 2}`,
				[scope.value, canon.core, `${canon.core} )`]
			)

			exactAliasRows = combined.filter((row) => row.street_canon === canon.key)

			parentheticalRows = combined.filter((row) => hasTrailingParentheticalDisambiguator(row.street_canon, canon.key))
		} else {
			exactAliasRows = await runner.query<StreetAliasRow>(
				`SELECT ${aliasSelectList("street", scopeCols)} FROM ${scope.aliasTable} WHERE scope = ? AND street_canon = ?`,
				[scope.value, canon.key]
			)

			parentheticalRows = await runner.query<StreetAliasRow & { street_canon: string }>(
				`SELECT ${aliasSelectList("street_canon, street", scopeCols)} FROM ${scope.aliasTable} WHERE scope = ? AND street_canon >= ? AND street_canon < ? LIMIT ${PARENTHETICAL_ALIAS_LIMIT}`,
				[scope.value, `${canon.key} (`, `${canon.key} )`]
			)
		}

		for (const aliasRow of orderActiveAliasesFirst(exactAliasRows)) {
			const { street } = aliasRow

			if (tried.has(street)) continue

			const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, street, number, cap)

			if (hit) {
				return {
					...hit,
					matchedStreet: street,
					streetMatch: "canonical-alias",
					...aliasLifecycleMetadata(aliasRow),
				}
			}
		}

		for (const parentheticalRow of orderActiveAliasesFirst(parentheticalRows)) {
			const { street_canon: streetCanon, street } = parentheticalRow

			if (tried.has(street) || !hasTrailingParentheticalDisambiguator(streetCanon, canon.key)) continue

			const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, street, number, cap)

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

	return null
}

/**
 * Loads up to `FUZZY_SCOPE_ROW_LIMIT + 1` canonical rows on legacy layers without `street_core_*`.
 *
 * Callers treat `rows.length > FUZZY_SCOPE_ROW_LIMIT` as a truncated scan and abstain.
 */
export async function loadBoundedScopeRows(
	runner: AddressStatementRunner,
	scope: AliasScopeTarget,
	tables: ReadonlySet<string>,
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>,
	surfaceLocale: StreetLocale
): Promise<FuzzyStreetAliasRow[] | null> {
	if (tables.has(scope.aliasTable)) {
		const aliasColumns = await getAliasColumns()
		const scopeAliasCols = aliasColumns.get(scope.aliasTable)

		return runner.query<FuzzyStreetAliasRow>(
			`SELECT ${aliasSelectList("street_canon, street AS street_norm", scopeAliasCols)} FROM ${scope.aliasTable} WHERE scope = ? LIMIT ${FUZZY_SCOPE_ROW_LIMIT + 1}`,
			[scope.value]
		)
	}

	if (tables.has(scope.streetTable)) {
		const rawRows = await runner.query<{ street: string }>(
			`SELECT street FROM ${scope.streetTable} WHERE scope = ? LIMIT ${FUZZY_SCOPE_ROW_LIMIT + 1}`,
			[scope.value]
		)

		return rawRows.map((row) => ({
			street_canon: canonicalStreetKey(row.street, surfaceLocale).key,
			street_norm: row.street,
		}))
	}

	return null
}

async function queryCorePrefixRange(
	runner: AddressStatementRunner,
	table: "street_core_postcode" | "street_core_locality",
	selectCols: string,
	scopeValue: string,
	revFlag: 0 | 1,
	prefix: string,
	upperBound: string | null,
	rowCap: number
): Promise<{ rows: FuzzyStreetAliasRow[]; truncated: boolean }> {
	const limit = rowCap + 1

	const rows =
		upperBound !== null
			? await runner.query<FuzzyStreetAliasRow>(
					`SELECT ${selectCols} FROM ${table} WHERE scope = ? AND rev_flag = ? AND core_key >= ? AND core_key < ? LIMIT ${limit}`,
					[scopeValue, revFlag, prefix, upperBound]
				)
			: await runner.query<FuzzyStreetAliasRow>(
					`SELECT ${selectCols} FROM ${table} WHERE scope = ? AND rev_flag = ? AND core_key >= ? LIMIT ${limit}`,
					[scopeValue, revFlag, prefix]
				)

	return { rows, truncated: rows.length > rowCap }
}

/**
 * Probes `street_core_*` with two Pigeonhole prefix range seeks (`rev_flag` 0 and 1).
 *
 * Abstains (`status: "truncated"`) whenever either range hits `rowCap`.
 */
export async function probePigeonholeEdit1InScope(
	runner: AddressStatementRunner,
	options: PigeonholeProbeOptions
): Promise<ScopedRecoveryOutcome> {
	const {
		scope,
		canon,
		surfaceLocale,
		number,
		cap,
		getAliasColumns,
		probeNumberForms,
		rowCap = PIGEONHOLE_RANGE_ROW_CAP,
	} = options

	const bounds = pigeonholeCorePrefixes(canon.core)

	if (!bounds) return { status: "miss" }

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0
	const aliasColumns = await getAliasColumns()
	const selectCols = aliasSelectList("street_canon, street AS street_norm", aliasColumns.get(scope.coreTable))

	const forward = await queryCorePrefixRange(
		runner,
		scope.coreTable,
		selectCols,
		scope.value,
		0,
		bounds.forwardPrefix,
		bounds.forwardUpper,
		rowCap
	)

	if (forward.truncated || (budget && budget.deniedReads > deniedBefore)) return { status: "truncated" }

	if (budget?.stopIfSpent()) return { status: "truncated" }

	const reverse = await queryCorePrefixRange(
		runner,
		scope.coreTable,
		selectCols,
		scope.value,
		1,
		bounds.reversePrefix,
		bounds.reverseUpper,
		rowCap
	)

	if (reverse.truncated || (budget && budget.deniedReads > deniedBefore)) return { status: "truncated" }

	const merged = dedupeAliasRows([...forward.rows, ...reverse.rows])
	const qCore = canon.core
	const qClass = canon.thoroughfareClass

	const edit1Rows = merged.filter((row) => {
		const cand = parseCanonicalStreetKey(row.street_canon)

		if (qClass !== null && cand.thoroughfareClass !== qClass) return false

		if (!allowsScriptEdit1Recovery(qCore, cand.core)) return false

		return oneEditDistance(qCore, cand.core) === 1
	})

	if (!edit1Rows.length) return { status: "miss" }

	const rankedCandidates = rankUniqueCandidateStreets(qCore, edit1Rows, surfaceLocale)

	return confirmUniqueCandidateInScope(
		scope,
		rankedCandidates,
		edit1Rows,
		number,
		cap,
		"fuzzy-edit1",
		probeNumberForms,
		{
			budget,
		}
	)
}

/**
 * Probes `street_skel_*` for multilingual phonetic and orthographic skeleton recovery.
 *
 * Abstains (`status: "truncated"`) if the bucket hits `rowCap` or multiple streets match.
 */
export async function probeStreetSkelInScope(
	runner: AddressStatementRunner,
	options: StreetSkeletonProbeOptions
): Promise<ScopedRecoveryOutcome> {
	const {
		scope,
		canon,
		surfaceLocale,
		tried,
		number,
		cap,
		getAliasColumns,
		probeNumberForms,
		rowCap = STREET_SKEL_ROW_CAP,
	} = options

	const skel = streetSkeleton(canon.core, surfaceLocale)

	if (!isEligibleSkeleton(skel)) return { status: "miss" }

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0
	const aliasColumns = await getAliasColumns()
	const selectCols = aliasSelectList("street_canon, street AS street_norm", aliasColumns.get(scope.skelTable))

	const rows = await runner.query<FuzzyStreetAliasRow>(
		`SELECT ${selectCols} FROM ${scope.skelTable} WHERE scope = ? AND skel_key = ? LIMIT ${rowCap + 1}`,
		[scope.value, skel]
	)

	if (rows.length > rowCap || (budget && budget.deniedReads > deniedBefore)) return { status: "truncated" }

	const qClass = canon.thoroughfareClass

	const eligible = rows.filter((row) => {
		if (tried.has(row.street_norm)) return false

		const cand = parseCanonicalStreetKey(row.street_canon)

		return qClass === null || cand.thoroughfareClass === qClass
	})

	if (!eligible.length) return { status: "miss" }

	const rankedCandidates = rankUniqueCandidateStreets(canon.core, eligible, surfaceLocale)

	return confirmUniqueCandidateInScope(
		scope,
		rankedCandidates,
		eligible,
		number,
		cap,
		"fuzzy-edit1",
		probeNumberForms,
		{
			budget,
		}
	)
}

/**
 * Loads exact and directional-relaxed bare-core rows from `street_core_*`.
 *
 * Sets `truncated: true` when the query exceeds `rowCap`.
 */
export async function loadBareCoreRowsFromCoreTable(
	runner: AddressStatementRunner,
	scope: AliasScopeTarget,
	qCore: string,
	allowEdgeDirStrip: boolean,
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>,
	rowCap = PIGEONHOLE_RANGE_ROW_CAP
): Promise<{ rows: FuzzyStreetAliasRow[]; truncated: boolean }> {
	const aliasColumns = await getAliasColumns()
	const selectCols = aliasSelectList("street_canon, street AS street_norm", aliasColumns.get(scope.coreTable))

	const keys = new Set<string>([qCore])

	if (allowEdgeDirStrip) {
		const qSplit = splitStreetEdgeDirectionals(qCore)
		const qHasBothDirs = Boolean(qSplit.leading && qSplit.trailing)

		if (!qHasBothDirs && qSplit.base.length >= MIN_BARE_CORE_LENGTH) {
			keys.add(qSplit.base)

			for (const dir of CORE_DIRECTIONALS) {
				keys.add(`${dir} ${qSplit.base}`)
				keys.add(`${qSplit.base} ${dir}`)
			}
		}
	}

	const keyList = [...keys].toSorted()
	const placeholders = keyList.map(() => "?").join(", ")

	const rows = await runner.query<FuzzyStreetAliasRow>(
		`SELECT ${selectCols} FROM ${scope.coreTable} WHERE scope = ? AND rev_flag = 0 AND core_key IN (${placeholders}) LIMIT ${rowCap + 1}`,
		[scope.value, ...keyList]
	)

	return { rows, truncated: rows.length > rowCap }
}

/**
 * Runs Step 2b bare-core recovery via `street_core_*`, or falls back to a bounded scan.
 */
export async function probeBareCoreInScope(
	runner: AddressStatementRunner,
	options: BareCoreProbeOptions
): Promise<ScopedRecoveryOutcome> {
	const {
		scope,
		tables,
		canon,
		allowEdgeDirStrip,
		queryOmittedDirectional,
		number,
		cap,
		loadLegacyScopeRows,
		getAliasColumns,
		probeNumberForms,
		rowCap = PIGEONHOLE_RANGE_ROW_CAP,
	} = options

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0
	let scopeRows: FuzzyStreetAliasRow[]
	let rowLimit: number

	if (tables.has(scope.coreTable)) {
		const loaded = await loadBareCoreRowsFromCoreTable(
			runner,
			scope,
			canon.core,
			allowEdgeDirStrip,
			getAliasColumns,
			rowCap
		)

		if (loaded.truncated || (budget && budget.deniedReads > deniedBefore)) return { status: "truncated" }

		scopeRows = loaded.rows
		rowLimit = rowCap
	} else {
		const loaded = await loadLegacyScopeRows(scope)

		if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

		if (!loaded) return { status: "miss" }

		if (loaded.length > FUZZY_SCOPE_ROW_LIMIT) return { status: "truncated" }

		scopeRows = loaded
		rowLimit = FUZZY_SCOPE_ROW_LIMIT
	}

	const bareCore = findBareCoreStreets(canon, scopeRows, {
		allowEdgeDirectionalStrip: allowEdgeDirStrip,
		rowLimit,
	})

	if (bareCore.exact.length) {
		const exactResult = await confirmUniqueCandidateInScope(
			scope,
			bareCore.exact,
			scopeRows,
			number,
			cap,
			"bare-core",
			probeNumberForms,
			{ budget }
		)

		if (exactResult.status !== "miss") return exactResult
	}

	if (bareCore.directionalRelaxed.length) {
		const allowMultiInScope =
			scope.level === "postcode" || !queryOmittedDirectional || bareCore.directionalRelaxed.length === 1

		if (!allowMultiInScope) return { status: "miss" }

		return confirmUniqueCandidateInScope(
			scope,
			bareCore.directionalRelaxed,
			scopeRows,
			number,
			cap,
			"bare-core",
			probeNumberForms,
			{ budget }
		)
	}

	return { status: "miss" }
}

/**
 * Probes directional-relaxed street candidates via contiguous `street_core_*` range seeks
 * when available, avoiding scattered multi-letter seeks across large `street_locality` tables.
 */
async function findPresentDirectionalStreetsViaCore(
	runner: AddressStatementRunner,
	scope: AliasScopeTarget,
	variant: string,
	relaxed: readonly StreetKey[],
	surfaceLocale: StreetLocale,
	rowCap = PIGEONHOLE_RANGE_ROW_CAP
): Promise<{ status: "ok"; streets: string[] } | { status: "truncated" } | { status: "unavailable" }> {
	const canon = canonicalStreetKey(variant, surfaceLocale)

	if (!canon.core) return { status: "unavailable" }

	const qSplit = splitStreetEdgeDirectionals(canon.core)
	const coreBase = qSplit.base

	if (!coreBase) return { status: "unavailable" }

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0
	const relaxedSet = new Set<string>(relaxed)
	const found = new Set<string>()

	// Forward range covers exact `coreBase` plus trailing directionals (`coreBase north`, ...).
	const forwardUpper = prefixUpperBound(`${coreBase} `)

	const forwardRows =
		forwardUpper !== null
			? await runner.query<{ street: string }>(
					`SELECT street FROM ${scope.coreTable} WHERE scope = ? AND rev_flag = 0 AND core_key >= ? AND core_key < ? LIMIT ${rowCap + 1}`,
					[scope.value, coreBase, forwardUpper]
				)
			: await runner.query<{ street: string }>(
					`SELECT street FROM ${scope.coreTable} WHERE scope = ? AND rev_flag = 0 AND core_key >= ? LIMIT ${rowCap + 1}`,
					[scope.value, coreBase]
				)

	if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

	if (forwardRows.length > rowCap) return { status: "unavailable" }

	for (const row of forwardRows) {
		if (relaxedSet.has(row.street)) {
			found.add(row.street)
		}
	}

	if (budget?.stopIfSpent()) return { status: "truncated" }

	// Reverse range covers all leading directionals (`north coreBase` -> `rev(coreBase) htron`).
	const revPrefix = `${reverseCodePoints(coreBase)} `
	const revUpper = prefixUpperBound(revPrefix)

	const revRows =
		revUpper !== null
			? await runner.query<{ street: string }>(
					`SELECT street FROM ${scope.coreTable} WHERE scope = ? AND rev_flag = 1 AND core_key >= ? AND core_key < ? LIMIT ${rowCap + 1}`,
					[scope.value, revPrefix, revUpper]
				)
			: await runner.query<{ street: string }>(
					`SELECT street FROM ${scope.coreTable} WHERE scope = ? AND rev_flag = 1 AND core_key >= ? LIMIT ${rowCap + 1}`,
					[scope.value, revPrefix]
				)

	if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

	if (revRows.length > rowCap) return { status: "unavailable" }

	for (const row of revRows) {
		if (relaxedSet.has(row.street)) {
			found.add(row.street)
		}
	}

	return { status: "ok", streets: [...found] }
}

/**
 * Runs Step 2a directional relaxation via contiguous `street_core_*` range probes when present,
 * or one batched `IN (...)` query per scope on `street_postcode` / `street_locality` for legacy layers.
 */
export async function probeDirectionalRelaxedInScopes(
	runner: AddressStatementRunner,
	scopes: readonly AliasScopeTarget[],
	tables: ReadonlySet<string>,
	variants: readonly string[],
	surfaceLocale: StreetLocale,
	number: string,
	cap: number,
	probeNumberForms: ProbeScopedNumberForms
): Promise<ScopedRecoveryOutcome> {
	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0

	for (const scope of scopes) {
		const hasCore = tables.has(scope.coreTable)
		const hasStreet = tables.has(scope.streetTable)

		if (!hasCore && !hasStreet) continue

		const allowMultiHouseConfirm = scope.level === "postcode"

		for (const variant of variants) {
			if (budget?.stopIfReadIncomplete(deniedBefore)) return { status: "truncated" }

			const relaxed = directionalRelaxedKeys(variant as StreetKey)

			if (!relaxed.length) continue

			let presentStreets: string[] | null = null

			if (hasCore) {
				const coreResult = await findPresentDirectionalStreetsViaCore(runner, scope, variant, relaxed, surfaceLocale)

				if (coreResult.status === "truncated") return { status: "truncated" }

				if (coreResult.status === "ok") {
					presentStreets = coreResult.streets
				}
			}

			if (presentStreets === null) {
				if (!hasStreet) continue

				const placeholders = relaxed.map(() => "?").join(", ")

				const rows = await runner.query<{ street: string }>(
					`SELECT street FROM ${scope.streetTable} WHERE scope = ? AND street IN (${placeholders})`,
					[scope.value, ...relaxed]
				)

				if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

				presentStreets = rows.map((row) => row.street)
			}

			const selection = selectDirectionalRelaxedCandidates(variant, presentStreets, { allowMultiHouseConfirm })

			if (selection.kind === "single") {
				const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, selection.street, number, cap)

				if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

				if (hit) {
					return {
						status: "hit",
						answer: { ...hit, matchedStreet: selection.street, streetMatch: "directional-relaxed" },
					}
				}
			} else if (selection.kind === "confirm-postcode") {
				const confirmed = await confirmUniqueCandidateInScope(
					scope,
					selection.streets,
					[],
					number,
					cap,
					"directional-relaxed",
					probeNumberForms,
					{ budget }
				)

				if (confirmed.status !== "miss") return confirmed
			}
		}
	}

	return { status: "miss" }
}

/**
 * Confirms the query house number across every candidate street in one scope.
 *
 * Returns the sole hit when one street confirms, `"ambiguous"` when several confirm,
 * `"truncated"` when the budget stops any candidate read, or `"miss"` when none confirm.
 */
export async function confirmUniqueCandidateInScope(
	scope: AliasScopeTarget,
	candidates: readonly string[],
	scopeRows: readonly FuzzyStreetAliasRow[],
	number: string,
	cap: number,
	streetMatch: StreetMatchKind,
	probeNumberForms: ProbeScopedNumberForms,
	options?: {
		rowFilter?: (row: FuzzyStreetAliasRow) => boolean
		budget?: WorkBudgetTracker | null
	}
): Promise<ScopedRecoveryOutcome> {
	let unique: (Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> & { matchedStreet: string }) | null = null

	let confirmedCount = 0
	const budget = options?.budget ?? null
	const rowFilter = options?.rowFilter
	const deniedBefore = budget?.deniedReads ?? 0

	for (const candidate of candidates) {
		if (budget?.stopIfReadIncomplete(deniedBefore)) return { status: "truncated" }

		const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, candidate, number, cap)

		if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

		if (!hit) continue

		confirmedCount++

		if (confirmedCount > 1) return { status: "ambiguous" }

		const matchedRows = scopeRows.filter((row) => row.street_norm === candidate && (!rowFilter || rowFilter(row)))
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

	if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

	if (confirmedCount === 1 && unique) {
		return { status: "hit", answer: { ...unique, streetMatch } }
	}

	return { status: "miss" }
}
