// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Precomputed street-aggregate lookup helpers for `AddressKeyLookup.findStreet`.
 */

import type { StreetMatchKind, WorkBudgetTracker } from "@mailwoman/core/resolver"

import type { AddressKeyLevel, AddressStatementRunner, AddressStreetHit } from "#address/keys/lookup"
import {
	type AliasLifecycleColumns,
	aliasLifecycleMetadata,
	aliasSelectList,
	orderActiveAliasesFirst,
	selectDirectionalRelaxedCandidates,
	toStreetHit,
} from "#address/keys/lookup/probes"
import {
	type AliasScopeTarget,
	type FuzzyStreetAliasRow,
	loadBareCoreRowsFromCoreTable,
	loadBoundedScopeRows,
	type StreetAggregateRow,
} from "#address/keys/lookup/recovery"
import { addressPostcodeKey } from "#address/keys/postcode"
import {
	type CanonicalStreetKey,
	canonicalStreetKey,
	findBareCoreStreets,
	FUZZY_SCOPE_ROW_LIMIT,
	MIN_BARE_CORE_LENGTH,
	PIGEONHOLE_RANGE_ROW_CAP,
} from "#labels/street/canonical"
import {
	directionalRelaxedKeys,
	normalizeLocalityForKeyLocale,
	type StreetKey,
	streetKeyRulesOf,
	streetKeyVariants,
	type StreetLocale,
	streetLocaleForSurface,
} from "#labels/street/normalize"

interface NamedStreetAggregateRow extends StreetAggregateRow {
	street: string
}

interface StreetAliasRow {
	street: string
	street_canon?: string
	status?: unknown
	superseded_by?: unknown
}

function toStreetHitRow(
	row: StreetAggregateRow,
	level: "postcode" | "locality",
	matchedStreet: string,
	streetMatch: StreetMatchKind
): AddressStreetHit {
	return { ...toStreetHit(row, level, matchedStreet), streetMatch }
}

async function findSingleDirectionalStreet(
	runner: AddressStatementRunner,
	streetTable: "street_postcode" | "street_locality",
	level: "postcode" | "locality",
	scope: string,
	variants: readonly string[]
): Promise<AddressStreetHit | null> {
	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0

	for (const variant of variants) {
		if (budget?.stopIfReadIncomplete(deniedBefore)) return null

		const relaxed = directionalRelaxedKeys(variant as StreetKey)

		if (!relaxed.length) continue

		const placeholders = relaxed.map(() => "?").join(", ")

		const rows = await runner.query<NamedStreetAggregateRow>(
			`SELECT street, lat, lon, min_lat, max_lat, min_lon, max_lon, points FROM ${streetTable} WHERE scope = ? AND street IN (${placeholders})`,
			[scope, ...relaxed]
		)

		if (budget && budget.deniedReads > deniedBefore) return null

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

async function findSingleBareCoreStreet(
	runner: AddressStatementRunner,
	options: {
		streetTable: "street_postcode" | "street_locality"
		aliasTable: "street_alias_postcode" | "street_alias_locality"
		coreTable: "street_core_postcode" | "street_core_locality"
		skelTable: "street_skel_postcode" | "street_skel_locality"
		level: "postcode" | "locality"
		scope: string
		canon: CanonicalStreetKey
		surfaceLocale: StreetLocale
		tables: ReadonlySet<string>
		getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
	}
): Promise<
	{ status: "hit"; hit: AddressStreetHit } | { status: "ambiguous" } | { status: "truncated" } | { status: "miss" }
> {
	const { streetTable, aliasTable, coreTable, skelTable, level, scope, canon, surfaceLocale, tables, getAliasColumns } =
		options

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0

	const scopeTarget: AliasScopeTarget = {
		level,
		keyTable: level === "postcode" ? "key_postcode" : "key_locality",
		aliasTable,
		coreTable,
		skelTable,
		streetTable,
		value: scope,
	}

	const allowEdgeDirStrip = streetKeyRulesOf(surfaceLocale).canonicalMorphology === "trailing-english"
	let scopeRows: FuzzyStreetAliasRow[]
	let rowLimit: number

	if (tables.has(coreTable)) {
		const loaded = await loadBareCoreRowsFromCoreTable(
			runner,
			scopeTarget,
			canon.core,
			allowEdgeDirStrip,
			getAliasColumns
		)

		if (loaded.truncated || (budget && budget.deniedReads > deniedBefore)) return { status: "truncated" }

		scopeRows = loaded.rows
		rowLimit = PIGEONHOLE_RANGE_ROW_CAP
	} else {
		const loaded = await loadBoundedScopeRows(runner, scopeTarget, tables, getAliasColumns, surfaceLocale)

		if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

		if (!loaded || loaded.length > FUZZY_SCOPE_ROW_LIMIT) {
			return { status: "miss" }
		}

		scopeRows = loaded
		rowLimit = FUZZY_SCOPE_ROW_LIMIT
	}

	const bareCore = findBareCoreStreets(canon, scopeRows, {
		allowEdgeDirectionalStrip: allowEdgeDirStrip,
		rowLimit,
	})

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

	if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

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

const SELECT_STREET = (table: "street_postcode" | "street_locality" | "street_place") =>
	`SELECT lat, lon, min_lat, max_lat, min_lon, max_lon, points FROM ${table} WHERE scope = ? AND street = ? LIMIT 1`

export interface FindStreetContext {
	readonly runner: AddressStatementRunner
	readonly budget: WorkBudgetTracker | null
	readonly country: string
	readonly locale: StreetLocale
	readonly tables: ReadonlySet<string>
	readonly getAliasColumns: () => Promise<ReadonlyMap<string, AliasLifecycleColumns>>
}

async function findStreetInTable(
	ctx: FindStreetContext,
	streetTable: "street_postcode" | "street_locality",
	aliasTable: "street_alias_postcode" | "street_alias_locality",
	level: typeof AddressKeyLevel.Postcode | typeof AddressKeyLevel.Locality,
	scopeValues: readonly string[],
	surface: { street: string; surfaceLocale: StreetLocale; variants: readonly string[] }
): Promise<AddressStreetHit | null> {
	const { runner, budget, tables, getAliasColumns } = ctx
	const rules = streetKeyRulesOf(surface.surfaceLocale)
	const canon = canonicalStreetKey(surface.street, surface.surfaceLocale)

	for (const scope of scopeValues) {
		for (let index = 0; index < surface.variants.length; index++) {
			if (budget?.isSpent()) return null

			const street = surface.variants[index]!
			const [row] = await runner.query<StreetAggregateRow>(SELECT_STREET(streetTable), [scope, street])

			if (row && Number(row.points) > 0) {
				return { ...toStreetHit(row, level, street), streetMatch: index === 0 ? "written" : "respelled" }
			}
		}

		if (budget?.isSpent()) return null

		if (canon.key && tables.has(aliasTable)) {
			const aliasColumns = await getAliasColumns()
			const scopeAliasCols = aliasColumns.get(aliasTable)

			const aliasRows = await runner.query<StreetAliasRow>(
				`SELECT ${aliasSelectList("street", scopeAliasCols)} FROM ${aliasTable} WHERE scope = ? AND street_canon = ?`,
				[scope, canon.key]
			)

			for (const aliasRow of orderActiveAliasesFirst(aliasRows)) {
				if (budget?.isSpent()) return null

				const [row] = await runner.query<StreetAggregateRow>(SELECT_STREET(streetTable), [scope, aliasRow.street])

				if (row && Number(row.points) > 0) {
					return {
						...toStreetHit(row, level, aliasRow.street),
						streetMatch: "canonical-alias",
						...aliasLifecycleMetadata(aliasRow),
					}
				}
			}
		}

		if (budget?.isSpent()) return null

		if (rules.englishRespellings) {
			const directionalHit = await findSingleDirectionalStreet(runner, streetTable, level, scope, surface.variants)

			if (directionalHit) return directionalHit
		}

		if (budget?.isSpent()) return null

		if (canon.key && canon.thoroughfareClass === null && canon.core.length >= MIN_BARE_CORE_LENGTH) {
			const coreTable = level === "postcode" ? "street_core_postcode" : "street_core_locality"
			const skelTable = level === "postcode" ? "street_skel_postcode" : "street_skel_locality"

			const bareCoreOutcome = await findSingleBareCoreStreet(runner, {
				streetTable,
				aliasTable,
				coreTable,
				skelTable,
				level,
				scope,
				canon,
				surfaceLocale: surface.surfaceLocale,
				tables,
				getAliasColumns,
			})

			if (bareCoreOutcome.status === "hit") return bareCoreOutcome.hit

			if (bareCoreOutcome.status === "ambiguous" || bareCoreOutcome.status === "truncated") return null
		}
	}

	return null
}

/**
 * Finds the precomputed street aggregate row inside a postcode, locality, or place.
 */
export async function findStreetInKeyTables(
	ctx: FindStreetContext,
	query: {
		street: string
		postcode?: string | null
		localities?: readonly string[]
		placeIDs?: readonly number[]
	}
): Promise<AddressStreetHit | null> {
	const { runner, budget, country, locale, tables } = ctx
	const postcodeRaw = query.postcode?.trim() || null
	const postcode = postcodeRaw ? addressPostcodeKey(country, postcodeRaw) : ""

	const localities = (query.localities ?? [])
		.map((locality) => normalizeLocalityForKeyLocale(locality, locale))
		.filter((key) => key.length > 0)

	const placeIDs = (query.placeIDs ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)

	if (!postcode && !localities.length && !placeIDs.length) return null

	const surfaceLocale = streetLocaleForSurface(query.street, locale)
	const variants = streetKeyVariants(query.street, surfaceLocale).filter((key) => key.length > 0)

	if (!variants.length) return null

	const surface = { street: query.street, surfaceLocale, variants }

	if (postcode && tables.has("street_postcode")) {
		const postcodeHit = await findStreetInTable(
			ctx,
			"street_postcode",
			"street_alias_postcode",
			"postcode",
			[postcode],
			surface
		)

		if (postcodeHit) return postcodeHit

		if (budget?.isSpent()) return null
	}

	const postcodeUnfollowed = postcodeRaw != null ? { postcodeUnfollowed: true as const } : {}

	if (localities.length && tables.has("street_locality")) {
		const hit = await findStreetInTable(
			ctx,
			"street_locality",
			"street_alias_locality",
			"locality",
			localities,
			surface
		)

		if (hit) return { ...hit, ...postcodeUnfollowed }

		if (budget?.isSpent()) return null
	}

	if (placeIDs.length && tables.has("street_place")) {
		for (const wofID of placeIDs) {
			const scope = String(wofID)

			for (let index = 0; index < variants.length; index++) {
				if (budget?.isSpent()) return null

				const street = variants[index]!
				const [row] = await runner.query<StreetAggregateRow>(SELECT_STREET("street_place"), [scope, street])

				if (row && Number(row.points) > 0) {
					return {
						...toStreetHit(row, "place", street),
						streetMatch: index === 0 ? "written" : "respelled",
						...postcodeUnfollowed,
					}
				}
			}
		}
	}

	return null
}
