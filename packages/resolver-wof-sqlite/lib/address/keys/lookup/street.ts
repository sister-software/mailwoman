// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Precomputed street-aggregate lookup helpers for `AddressKeyLookup.findStreet`.
 */

import type { WorkBudgetTracker } from "@mailwoman/core/resolver"

import type { AddressKeyLevel, AddressStatementRunner, AddressStreetHit } from "#address/keys/lookup"
import {
	type AliasLifecycleColumns,
	aliasLifecycleMetadata,
	aliasSelectList,
	orderActiveAliasesFirst,
	toStreetHit,
} from "#address/keys/lookup/probes"
import {
	findSingleBareCoreStreet,
	findSingleDirectionalStreet,
	type StreetAggregateRow,
} from "#address/keys/lookup/recovery"
import { addressPostcodeKey } from "#address/keys/postcode"
import { canonicalStreetKey, MIN_BARE_CORE_LENGTH } from "#labels/street/canonical"
import {
	normalizeLocalityForKeyLocale,
	streetKeyRulesOf,
	streetKeyVariants,
	type StreetLocale,
	streetLocaleForSurface,
} from "#labels/street/normalize"

interface StreetAliasRow {
	street: string
	street_canon?: string
	status?: unknown
	superseded_by?: unknown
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

			if (bareCoreOutcome.status === "ambiguous") return null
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
