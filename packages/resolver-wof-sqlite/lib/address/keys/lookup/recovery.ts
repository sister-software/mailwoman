// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Scoped directional-relaxation and bare-core street recovery queries used by {@link AddressKeyLookup}.
 */

import type { StreetMatchKind } from "@mailwoman/core/resolver"

import type { AddressKeyAnswer, AddressKeyLevel, AddressStatementRunner, AddressStreetHit } from "#address/keys/lookup"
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
	type ScopedStreetAliasRow,
} from "#labels/street/canonical"
import { directionalRelaxedKeys, type StreetKey, streetKeyRulesOf, type StreetLocale } from "#labels/street/normalize"

export interface AliasScopeTarget {
	level: AddressKeyLevel
	keyTable: "key_postcode" | "key_locality"
	aliasTable: "street_alias_postcode" | "street_alias_locality"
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

interface NamedStreetAggregateRow extends StreetAggregateRow {
	street: string
}

export type ScopedRecoveryOutcome =
	| { status: "hit"; answer: AddressKeyAnswer }
	| { status: "ambiguous" }
	| { status: "miss" }

export type ProbeScopedNumberForms = (
	table: "key_postcode" | "key_locality",
	level: AddressKeyLevel,
	scope: string,
	street: string,
	number: string,
	cap: number
) => Promise<Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> | null>

function toStreetHitRow(
	row: StreetAggregateRow,
	level: "postcode" | "locality",
	matchedStreet: string,
	streetMatch: StreetMatchKind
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
		streetMatch,
	}
}

/**
 * Loads up to `FUZZY_SCOPE_ROW_LIMIT + 1` canonical street rows for one scope.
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

/**
 * Runs Step 2a directional relaxation via one batched `IN (...)` query per scope
 * on `street_postcode` or `street_locality`.
 */
export async function probeDirectionalRelaxedInScopes(
	runner: AddressStatementRunner,
	scopes: readonly AliasScopeTarget[],
	tables: ReadonlySet<string>,
	variants: readonly string[],
	number: string,
	cap: number,
	probeNumberForms: ProbeScopedNumberForms
): Promise<ScopedRecoveryOutcome> {
	for (const scope of scopes) {
		if (!tables.has(scope.streetTable)) continue

		const allowMultiHouseConfirm = scope.level === "postcode"

		for (const variant of variants) {
			const relaxed = directionalRelaxedKeys(variant as StreetKey)

			if (!relaxed.length) continue

			const placeholders = relaxed.map(() => "?").join(", ")

			const rows = await runner.query<{ street: string }>(
				`SELECT street FROM ${scope.streetTable} WHERE scope = ? AND street IN (${placeholders})`,
				[scope.value, ...relaxed]
			)

			const selection = selectDirectionalRelaxedCandidates(
				variant,
				rows.map((row) => row.street),
				{ allowMultiHouseConfirm }
			)

			if (selection.kind === "single") {
				const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, selection.street, number, cap)

				if (hit) {
					return {
						status: "hit",
						answer: { ...hit, matchedStreet: selection.street, streetMatch: "directional-relaxed" },
					}
				}
			} else if (selection.kind === "confirm-postcode") {
				let unique: (Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> & { matchedStreet: string }) | null = null

				let confirmedCount = 0

				for (const candidate of selection.streets) {
					const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, candidate, number, cap)

					if (!hit) continue

					confirmedCount++

					if (confirmedCount > 1) return { status: "ambiguous" }

					unique = { ...hit, matchedStreet: candidate }
				}

				if (confirmedCount === 1 && unique) {
					return {
						status: "hit",
						answer: { ...unique, streetMatch: "directional-relaxed" },
					}
				}
			}
		}
	}

	return { status: "miss" }
}

/**
 * Confirms the query house number across every candidate street in one scope
 * and returns the sole hit when `confirmedCount === 1`, `"ambiguous"` when more
 * than one street confirms, or `"miss"` when none confirm.
 */
export async function confirmUniqueCandidateInScope(
	scope: AliasScopeTarget,
	candidates: readonly string[],
	scopeRows: readonly FuzzyStreetAliasRow[],
	number: string,
	cap: number,
	streetMatch: StreetMatchKind,
	probeNumberForms: ProbeScopedNumberForms,
	rowFilter?: (row: FuzzyStreetAliasRow) => boolean
): Promise<ScopedRecoveryOutcome> {
	let unique: (Omit<AddressKeyAnswer, "matchedStreet" | "streetMatch"> & { matchedStreet: string }) | null = null

	let confirmedCount = 0

	for (const candidate of candidates) {
		const hit = await probeNumberForms(scope.keyTable, scope.level, scope.value, candidate, number, cap)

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

	if (confirmedCount === 1 && unique) {
		return { status: "hit", answer: { ...unique, streetMatch } }
	}

	return { status: "miss" }
}

/**
 * Finds the unique directional-relaxed street aggregate row in one scope for `findStreet()`.
 */
export async function findSingleDirectionalStreet(
	runner: AddressStatementRunner,
	streetTable: "street_postcode" | "street_locality",
	level: "postcode" | "locality",
	scope: string,
	variants: readonly string[]
): Promise<AddressStreetHit | null> {
	for (const variant of variants) {
		const relaxed = directionalRelaxedKeys(variant as StreetKey)

		if (!relaxed.length) continue

		const placeholders = relaxed.map(() => "?").join(", ")

		const rows = await runner.query<NamedStreetAggregateRow>(
			`SELECT street, lat, lon, min_lat, max_lat, min_lon, max_lon, points FROM ${streetTable} WHERE scope = ? AND street IN (${placeholders})`,
			[scope, ...relaxed]
		)

		const validRows = rows.filter((row) => Number(row.points) > 0)

		const selection = selectDirectionalRelaxedCandidates(
			variant,
			validRows.map((row) => row.street),
			{ allowMultiHouseConfirm: false }
		)

		if (selection.kind === "single") {
			const matchedRow = validRows.find((row) => row.street === selection.street)

			if (matchedRow) {
				return toStreetHitRow(matchedRow, level, selection.street, "directional-relaxed")
			}
		}
	}

	return null
}

export interface SingleBareCoreStreetOptions {
	streetTable: "street_postcode" | "street_locality"
	aliasTable: "street_alias_postcode" | "street_alias_locality"
	level: "postcode" | "locality"
	scope: string
	canon: CanonicalStreetKey
	surfaceLocale: StreetLocale
	tables: ReadonlySet<string>
	getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
}

/**
 * Finds the unique bare-core street aggregate row in one scope for `findStreet()`.
 *
 * Abstains whenever the bounded scope scan hits `FUZZY_SCOPE_ROW_LIMIT` or more than one street matches.
 */
export async function findSingleBareCoreStreet(
	runner: AddressStatementRunner,
	options: SingleBareCoreStreetOptions
): Promise<{ status: "hit"; hit: AddressStreetHit } | { status: "ambiguous" } | { status: "miss" }> {
	const { streetTable, aliasTable, level, scope, canon, surfaceLocale, tables, getAliasColumns } = options

	const scopeTarget: AliasScopeTarget = {
		level,
		keyTable: level === "postcode" ? "key_postcode" : "key_locality",
		aliasTable,
		streetTable,
		value: scope,
	}

	const scopeRows = await loadBoundedScopeRows(runner, scopeTarget, tables, getAliasColumns, surfaceLocale)

	if (!scopeRows || scopeRows.length > FUZZY_SCOPE_ROW_LIMIT) {
		return { status: "miss" }
	}

	const allowEdgeDirStrip = streetKeyRulesOf(surfaceLocale).canonicalMorphology === "trailing-english"
	const bareCore = findBareCoreStreets(canon, scopeRows, { allowEdgeDirectionalStrip: allowEdgeDirStrip })

	if (bareCore.exact.length > 1) return { status: "ambiguous" }

	const candidate =
		bareCore.exact.length === 1
			? bareCore.exact[0]!
			: bareCore.directionalRelaxed.length === 1
				? bareCore.directionalRelaxed[0]!
				: null

	if (!candidate) {
		return bareCore.directionalRelaxed.length > 1 ? { status: "ambiguous" } : { status: "miss" }
	}

	const [row] = await runner.query<StreetAggregateRow>(
		`SELECT lat, lon, min_lat, max_lat, min_lon, max_lon, points FROM ${streetTable} WHERE scope = ? AND street = ? LIMIT 1`,
		[scope, candidate]
	)

	if (!row || Number(row.points) <= 0) return { status: "miss" }

	const matchedRows = scopeRows.filter((entry) => entry.street_norm === candidate)
	const chosenAliasRow = orderActiveAliasesFirst(matchedRows)[0]

	const lifecycle = chosenAliasRow
		? aliasLifecycleMetadata({
				street: candidate,
				status: chosenAliasRow.status,
				superseded_by: chosenAliasRow.superseded_by,
			})
		: {}

	return {
		status: "hit",
		hit: { ...toStreetHitRow(row, level, candidate, "bare-core"), ...lifecycle },
	}
}
