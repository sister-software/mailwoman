// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Alias lifecycle helpers and fallback key-probe routines used by {@link AddressKeyLookup}.
 */

import { ADDRESS_LIFECYCLE_STATUSES, AddressLifecycleStatus, type StreetMatchKind } from "@mailwoman/core/resolver"

import type {
	AddressKeyAnswer,
	AddressKeyHit,
	AddressKeyLevel,
	AddressStatementRunner,
	AddressStreetHit,
} from "#address/keys/lookup"
import type { StreetAggregateRow } from "#address/keys/lookup/recovery"
import { addressPostcodeKey, postcodeEdit1Candidates } from "#address/keys/postcode"
import {
	normalizeLocalityForKey,
	splitStreetEdgeDirectionals,
	streetKeyRulesOf,
	type StreetLocale,
	streetKeyVariants,
} from "#labels/street/normalize"

export interface AliasLifecycleColumns {
	status: boolean
	supersededBy: boolean
}

export interface KeyRow {
	lat: number
	lon: number
	address_id: number
	source_id: number
	disputed?: number | null
}

/**
 * Returns the `SELECT` column list for `key_*` tables based on whether the `disputed` column exists.
 */
export function keyRowSelectColumns(hasDisputedColumn: boolean): string {
	return hasDisputedColumn ? "lat, lon, address_id, source_id, disputed" : "lat, lon, address_id, source_id"
}

const ALIAS_LIFECYCLE_TABLES = [
	"street_alias_postcode",
	"street_alias_locality",
	"street_core_postcode",
	"street_core_locality",
	"street_skel_postcode",
	"street_skel_locality",
] as const

/**
 * Inspects optional `status` and `superseded_by` columns on street alias, core, and skeleton tables.
 */
export async function probeAliasLifecycleColumns(
	runner: AddressStatementRunner,
	tables: ReadonlySet<string>
): Promise<ReadonlyMap<string, AliasLifecycleColumns>> {
	const columnsByTable = new Map<string, AliasLifecycleColumns>()

	for (const table of ALIAS_LIFECYCLE_TABLES) {
		if (!tables.has(table)) continue

		const rows = await runner.query<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`, [])
		const names = new Set(rows.map((row) => String(row.name)))

		columnsByTable.set(table, { status: names.has("status"), supersededBy: names.has("superseded_by") })
	}

	return columnsByTable
}

/**
 * Reports whether `key_postcode` declares the optional build-time `disputed` column.
 */
export async function probeKeyDisputedColumn(runner: AddressStatementRunner): Promise<boolean> {
	const rows = await runner.query<{ name: string }>("SELECT name FROM pragma_table_info('key_postcode')", [])

	return rows.some((row) => String(row.name) === "disputed")
}

interface PrefixedKeyRow extends KeyRow {
	number: string
}

export interface ScopedProbeTarget {
	level: AddressKeyLevel
	keyTable: "key_postcode" | "key_locality"
	value: string
}

/**
 * Outcome of filtering directional-relaxed street candidates present in one scope.
 */
export type DirectionalSelection =
	| { kind: "single"; street: string }
	| { kind: "confirm-postcode"; streets: readonly string[] }
	| { kind: "none" }

/**
 * Selects eligible directional-relaxed candidates from the streets present in a scope.
 *
 * - Never overrides an explicit directional with a different directional.
 * - Accepts a swapped leading or trailing instance of the same directional.
 * - Accepts the un-directioned base only when it is the sole relaxed candidate in scope.
 * - When the query omitted a directional, accepts one street in any scope, or multiple streets
 *   when `allowMultiHouseConfirm` is enabled in postcode scope.
 */
export function selectDirectionalRelaxedCandidates(
	queryKey: string,
	presentStreets: readonly string[],
	options: { allowMultiHouseConfirm: boolean }
): DirectionalSelection {
	if (!presentStreets.length) return { kind: "none" }

	const qSplit = splitStreetEdgeDirectionals(queryKey)
	const qHasBoth = qSplit.leading !== null && qSplit.trailing !== null
	const qDir = qSplit.leading ?? qSplit.trailing

	if (qHasBoth) return { kind: "none" }

	if (qDir !== null) {
		const swapped = qSplit.leading ? `${qSplit.base} ${qSplit.leading}` : `${qSplit.trailing} ${qSplit.base}`

		if (presentStreets.includes(swapped)) {
			return { kind: "single", street: swapped }
		}

		if (presentStreets.length === 1 && presentStreets[0] === qSplit.base) {
			return { kind: "single", street: qSplit.base }
		}

		return { kind: "none" }
	}

	if (presentStreets.length === 1) {
		return { kind: "single", street: presentStreets[0]! }
	}

	if (options.allowMultiHouseConfirm) {
		return { kind: "confirm-postcode", streets: presentStreets }
	}

	return { kind: "none" }
}

const LEADING_LETTER_SUFFIX_STREET = /^([A-Za-z])\s+(.{3,})$/u
const DIGITS_ONLY = /^\d+$/u
const PREMISE_DESIGNATOR_NUMBER = /^(?=.*\d)[a-z0-9]{1,8}(?:[/-][a-z0-9]{1,4})?$/u

/**
 * English premise designator prefixes stored verbatim in OSM `addr:housenumber`
 * (`house 11`, `plot # 13/a`, `plot 5h`, `shop # 6`, `building no 69`, `villa 28`, `office no1`).
 *
 * Probed strictly within postcode, locality, or place scope after exact, alias, and fuzzy steps miss.
 * Accepted only when every matched row in that scope shares one stored `number` key.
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

export function normalizeLifecycleStatus(value: unknown): AddressLifecycleStatus | null {
	return typeof value === "string" && (ADDRESS_LIFECYCLE_STATUSES as readonly string[]).includes(value)
		? (value as AddressLifecycleStatus)
		: null
}

export function isRetiredOrHistorical(status: AddressLifecycleStatus | null): boolean {
	return status === AddressLifecycleStatus.Retired || status === AddressLifecycleStatus.Historical
}

export function aliasLifecycleMetadata(row: {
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

export function orderActiveAliasesFirst<Row extends { status?: unknown }>(rows: readonly Row[]): Row[] {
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

export function aliasSelectList(base: string, columns: AliasLifecycleColumns | undefined): string {
	const statusCol = columns?.status ? ", status" : ""
	const supersededCol = columns?.supersededBy ? ", superseded_by" : ""

	return `${base}${statusCol}${supersededCol}`
}

export function toKeyHit(row: KeyRow, level: AddressKeyLevel): AddressKeyHit {
	return {
		lat: Number(row.lat),
		lon: Number(row.lon),
		addressID: Number(row.address_id),
		sourceID: Number(row.source_id),
		level,
		...(Number(row.disputed ?? 0) === 1 ? { disputed: true } : {}),
	}
}

export function toStreetHit(
	row: StreetAggregateRow,
	level: AddressStreetHit["level"],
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

export function premiseDesignatorPrefixesFor(locale: StreetLocale, number: string): readonly string[] | null {
	if (!PREMISE_DESIGNATOR_NUMBER.test(number)) return null

	if (streetKeyRulesOf(locale).englishRespellings) return ENGLISH_PREMISE_DESIGNATOR_PREFIXES

	return LOCALE_PREMISE_DESIGNATOR_PREFIXES[locale] ?? null
}

export interface ProbeQueryLimits {
	cap: number
	hasDisputedColumn?: boolean
}

export async function probeLeadingLetterSuffix(
	runner: AddressStatementRunner,
	scopes: readonly ScopedProbeTarget[],
	placeIDs: readonly number[],
	tables: ReadonlySet<string>,
	rawStreet: string,
	number: string,
	surfaceLocale: StreetLocale,
	limits: ProbeQueryLimits
): Promise<AddressKeyAnswer | null> {
	if (!DIGITS_ONLY.test(number)) return null

	const match = LEADING_LETTER_SUFFIX_STREET.exec(rawStreet.trim())

	if (!match?.[1] || !match[2]) return null

	const letter = match[1].toLowerCase()
	const suffixedNumbers = [`${number}${letter}`, `${number} ${letter}`]
	const strippedVariants = streetKeyVariants(match[2], surfaceLocale)
	const { cap } = limits
	const cols = keyRowSelectColumns(Boolean(limits.hasDisputedColumn))

	for (const street of strippedVariants) {
		if (!street) continue

		for (const suffixedNumber of suffixedNumbers) {
			for (const scope of scopes) {
				const rows = await runner.query<KeyRow>(
					`SELECT ${cols} FROM ${scope.keyTable} WHERE scope = ? AND street = ? AND number = ? LIMIT ${cap}`,
					[scope.value, street, suffixedNumber]
				)

				if (rows.length) {
					return {
						level: scope.level,
						scopeValue: scope.value,
						hits: rows.map((row) => toKeyHit(row, scope.level)),
						matchedNumber: suffixedNumber,
						numberMatch: "respelled",
						matchedStreet: street,
						streetMatch: "respelled",
					}
				}
			}

			if (placeIDs.length && tables.has("key_place")) {
				for (const wofID of placeIDs) {
					const rows = await runner.query<KeyRow>(
						`SELECT ${cols} FROM key_place WHERE wof_id = ? AND street = ? AND number = ? LIMIT ${cap}`,
						[wofID, street, suffixedNumber]
					)

					if (rows.length) {
						return {
							level: "place",
							scopeValue: String(wofID),
							hits: rows.map((row) => toKeyHit(row, "place")),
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

export async function probePremiseDesignatorNumbersInScope(
	runner: AddressStatementRunner,
	scopes: readonly ScopedProbeTarget[],
	placeIDs: readonly number[],
	tables: ReadonlySet<string>,
	variants: readonly string[],
	number: string,
	prefixes: readonly string[],
	limits: ProbeQueryLimits
): Promise<AddressKeyAnswer | null> {
	const { cap } = limits
	const candidates = prefixes.map((prefix) => `${prefix}${number}`)
	const placeholders = candidates.map(() => "?").join(", ")
	const rowLimit = Math.max(cap * 2, 16)
	const cols = keyRowSelectColumns(Boolean(limits.hasDisputedColumn))

	const pickUnique = (
		rows: readonly PrefixedKeyRow[],
		level: AddressKeyLevel,
		scopeValue: string,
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
			scopeValue,
			hits: rows.slice(0, cap).map((row) => toKeyHit(row, level)),
			matchedNumber,
			numberMatch: "respelled",
			matchedStreet: street,
			streetMatch,
		}
	}

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0

	for (let i = 0; i < variants.length; i++) {
		const street = variants[i]!

		if (!street) continue

		const streetMatch: StreetMatchKind = i === 0 ? "written" : "respelled"

		for (const scope of scopes) {
			if (budget?.stopIfReadIncomplete(deniedBefore)) return null

			const rows = await runner.query<PrefixedKeyRow>(
				`SELECT number, ${cols} FROM ${scope.keyTable} WHERE scope = ? AND street = ? AND number IN (${placeholders}) LIMIT ${rowLimit}`,
				[scope.value, street, ...candidates]
			)

			if (budget && budget.deniedReads > deniedBefore) return null

			if (rows.length) {
				return pickUnique(rows, scope.level, scope.value, street, streetMatch)
			}
		}

		if (placeIDs.length && tables.has("key_place")) {
			for (const wofID of placeIDs) {
				if (budget?.stopIfReadIncomplete(deniedBefore)) return null

				const rows = await runner.query<PrefixedKeyRow>(
					`SELECT number, ${cols} FROM key_place WHERE wof_id = ? AND street = ? AND number IN (${placeholders}) LIMIT ${rowLimit}`,
					[wofID, street, ...candidates]
				)

				if (budget && budget.deniedReads > deniedBefore) return null

				if (rows.length) {
					return pickUnique(rows, "place", String(wofID), street, streetMatch)
				}
			}
		}
	}

	return null
}

/**
 * Probes `key_postcode` across one-edit candidate postcodes and accepts only a unique exact
 * `(postcode, street, number)` match, abstaining when two candidate postcodes match.
 */
export async function probeCorroboratedEdit1Postcode(
	runner: AddressStatementRunner,
	country: string,
	rawPostcode: string,
	variants: ReadonlyArray<{ street: string; streetMatch: StreetMatchKind }>,
	numberForms: ReadonlyArray<{ number: string; match: AddressKeyAnswer["numberMatch"] }>,
	cap: number,
	hasDisputedColumn = false
): Promise<{ status: "hit"; answer: AddressKeyAnswer } | { status: "ambiguous" | "truncated" | "miss" }> {
	const candidates = postcodeEdit1Candidates(country, rawPostcode)

	if (!candidates.length) return { status: "miss" }

	const exactNumberForms = numberForms.filter((form) => form.match !== "base")

	if (!exactNumberForms.length) return { status: "miss" }

	const budget = runner.budget ?? null
	const deniedBefore = budget?.deniedReads ?? 0
	const placeholders = candidates.map(() => "?").join(", ")
	const matchedScopes = new Set<string>()

	let firstMatch: {
		scope: string
		street: string
		streetMatch: StreetMatchKind
		number: string
		numberMatch: AddressKeyAnswer["numberMatch"]
	} | null = null

	for (const { street, streetMatch } of variants) {
		for (const form of exactNumberForms) {
			if (budget?.stopIfReadIncomplete(deniedBefore)) return { status: "truncated" }

			const rows = await runner.query<{ scope: string }>(
				`SELECT DISTINCT scope FROM key_postcode WHERE scope IN (${placeholders}) AND street = ? AND number = ? LIMIT 2`,
				[...candidates, street, form.number]
			)

			if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

			for (const row of rows) {
				const scope = String(row.scope)

				matchedScopes.add(scope)

				if (!firstMatch) {
					firstMatch = { scope, street, streetMatch, number: form.number, numberMatch: form.match }
				}

				if (matchedScopes.size > 1) {
					return { status: "ambiguous" }
				}
			}
		}
	}

	if (matchedScopes.size !== 1 || !firstMatch) return { status: "miss" }

	if (budget?.stopIfReadIncomplete(deniedBefore)) return { status: "truncated" }

	const cols = keyRowSelectColumns(hasDisputedColumn)

	const rows = await runner.query<KeyRow>(
		`SELECT ${cols} FROM key_postcode WHERE scope = ? AND street = ? AND number = ? LIMIT ${cap}`,
		[firstMatch.scope, firstMatch.street, firstMatch.number]
	)

	if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

	if (!rows.length) return { status: "miss" }

	// When the caller's written postcode already holds rows in `key_postcode`, treat a 1-edit
	// neighbor hit as an unfollowed postcode disagreement rather than an automatic edit-1 typo
	// recovery so valid neighboring postal codes (such as VT `05827` vs `05826`) require CONFIRM.
	const writtenPostcodeKey = addressPostcodeKey(country, rawPostcode)
	let postcodeMatch: AddressKeyAnswer["postcodeMatch"] = "edit1"

	if (writtenPostcodeKey && writtenPostcodeKey !== firstMatch.scope) {
		if (budget?.stopIfReadIncomplete(deniedBefore)) return { status: "truncated" }

		const writtenRows = await runner.query<{ hit: number }>(
			"SELECT 1 AS hit FROM key_postcode WHERE scope = ? LIMIT 1",
			[writtenPostcodeKey]
		)

		if (budget && budget.deniedReads > deniedBefore) return { status: "truncated" }

		if (writtenRows.length) {
			postcodeMatch = "unfollowed"
		}
	}

	return {
		status: "hit",
		answer: {
			level: "postcode",
			scopeValue: firstMatch.scope,
			hits: rows.map((row) => toKeyHit(row, "postcode")),
			matchedNumber: firstMatch.number,
			numberMatch: firstMatch.numberMatch,
			matchedStreet: firstMatch.street,
			streetMatch: firstMatch.streetMatch,
			postcodeMatch,
		},
	}
}

/**
 * Probes `key_subregion` for the normalized subregion name and its county-suffix-stripped form.
 */
export async function probeSubregionLevel(
	runner: AddressStatementRunner,
	rawSubregion: string,
	variants: ReadonlyArray<{ street: string; streetMatch: StreetMatchKind }>,
	numberForms: ReadonlyArray<{ number: string; match: AddressKeyAnswer["numberMatch"] }>,
	cap: number,
	hasDisputedColumn = false
): Promise<AddressKeyAnswer | null> {
	const primary = normalizeLocalityForKey(rawSubregion)

	if (!primary) return null

	const stripped = primary.replace(/\s+(?:county|parish|borough)$/u, "").trim()
	const scopes = stripped && stripped !== primary ? [primary, stripped] : [primary]
	const cols = keyRowSelectColumns(hasDisputedColumn)

	for (const scopeValue of scopes) {
		for (const { street, streetMatch } of variants) {
			for (const form of numberForms) {
				const rows = await runner.query<KeyRow>(
					`SELECT ${cols} FROM key_subregion WHERE scope = ? AND street = ? AND number = ? LIMIT ${cap}`,
					[scopeValue, street, form.number]
				)

				if (rows.length) {
					return {
						level: "subregion",
						scopeValue,
						hits: rows.map((row) => toKeyHit(row, "subregion")),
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
