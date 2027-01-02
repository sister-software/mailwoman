// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Canonical place and country population denominators over an admin SQLite
 *   database (`spr` joined with `place_population`).
 *
 *   Unified admin databases can hold more than one active `is_current != 0` row for
 *   the same ISO 3166-1 country (for example, a canonical Who's On First row beside
 *   an Overture-synthesized row with a different population figure).
 *   This module selects one canonical candidate, prefers real Who's On First IDs over
 *   synthetic IDs, and surfaces every disagreeing active candidate in `conflicts`
 *   instead of summing or hiding disagreements.
 *
 *   Places with no `place_population` row or a non-positive population return
 *   `status: "absent"` and `population: null` rather than `0`.
 */

import { formatPlaceID, isWOFPlaceID, placeIDSource } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { isoDate } from "@mailwoman/sdk/values/time"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import type { WOFDatabase } from "#schema"

/**
 * The subset of {@link WOFDatabase} read by population denominator queries.
 */
export type PopulationDatabase = Pick<WOFDatabase, "spr" | "place_population">

/**
 * Outcome status for a population denominator lookup.
 */
export const PopulationStatus = {
	Resolved: "resolved",
	ResolvedWithConflicts: "resolved_with_conflicts",
	Absent: "absent",
} as const

export type PopulationStatus = (typeof PopulationStatus)[keyof typeof PopulationStatus]

/**
 * Why a population lookup returned `status: "absent"`.
 */
export const PopulationAbsenceReason = {
	PlaceNotFound: "place_not_found",
	PopulationMissing: "population_missing",
} as const

export type PopulationAbsenceReason = (typeof PopulationAbsenceReason)[keyof typeof PopulationAbsenceReason]

/**
 * One active `spr` + `place_population` candidate row with provenance.
 */
export interface PopulationCandidate {
	placeID: number
	formattedID: string
	source: string
	name: string
	placetype: string
	country: string
	population: number | null
	lastmodified: number
	/**
	 * UTC date derived from `spr.lastmodified` when positive, or `null` when unstated.
	 */
	vintage: string | null
}

/**
 * Canonical population denominator result for one country or place.
 */
export interface PlacePopulationResult {
	status: PopulationStatus
	population: number | null
	canonical: PopulationCandidate | null
	/**
	 * Active candidates whose positive population disagrees with `canonical.population`.
	 */
	conflicts: readonly PopulationCandidate[]
	absenceReason: PopulationAbsenceReason | null
}

interface RawPopulationRow {
	id: number
	name: string | null
	placetype: string | null
	country: string | null
	lastmodified: number | null
	population: number | null
}

function toCandidate(row: RawPopulationRow): PopulationCandidate {
	const population = typeof row.population === "number" && row.population > 0 ? row.population : null
	const lastmodified = typeof row.lastmodified === "number" ? row.lastmodified : 0

	return {
		placeID: row.id,
		formattedID: formatPlaceID(row.id),
		source: placeIDSource(row.id) ?? "unknown",
		name: row.name ?? "",
		placetype: row.placetype ?? "",
		country: row.country ?? "",
		population,
		lastmodified,
		vintage: lastmodified > 0 ? isoDate(new Date(lastmodified * 1000)) : null,
	}
}

/**
 * Orders candidates so the canonical selection comes first: positive population
 * before missing, real WOF ID before synthetic ID, newer `lastmodified` before older,
 * and lower `placeID` as a deterministic tie-breaker.
 */
function compareCandidates(a: PopulationCandidate, b: PopulationCandidate): number {
	const aHasPop = a.population !== null ? 1 : 0
	const bHasPop = b.population !== null ? 1 : 0

	if (aHasPop !== bHasPop) return bHasPop - aHasPop

	const aWOF = isWOFPlaceID(a.placeID) ? 1 : 0
	const bWOF = isWOFPlaceID(b.placeID) ? 1 : 0

	if (aWOF !== bWOF) return bWOF - aWOF

	if (a.lastmodified !== b.lastmodified) return b.lastmodified - a.lastmodified

	return a.placeID - b.placeID
}

/**
 * Selects one canonical population candidate and surfaces any disagreeing positive candidates.
 *
 * @public
 */
export function selectCanonicalPopulation(candidates: readonly PopulationCandidate[]): PlacePopulationResult {
	if (!candidates.length) {
		return {
			status: PopulationStatus.Absent,
			population: null,
			canonical: null,
			conflicts: [],
			absenceReason: PopulationAbsenceReason.PlaceNotFound,
		}
	}

	const ordered = candidates.toSorted(compareCandidates)
	const canonical = ordered[0]!

	if (canonical.population === null) {
		return {
			status: PopulationStatus.Absent,
			population: null,
			canonical,
			conflicts: [],
			absenceReason: PopulationAbsenceReason.PopulationMissing,
		}
	}

	const conflicts = ordered
		.slice(1)
		.filter((candidate) => candidate.population !== null && candidate.population !== canonical.population)

	return {
		status: conflicts.length ? PopulationStatus.ResolvedWithConflicts : PopulationStatus.Resolved,
		population: canonical.population,
		canonical,
		conflicts,
		absenceReason: null,
	}
}

/**
 * Resolves canonical population denominators for a batch of ISO 3166-1 alpha-2 country codes.
 *
 * Every requested code appears as an uppercase key in the returned map.
 * Countries absent from `spr` or lacking a positive population record map to `status: "absent"`.
 *
 * @public
 */
export async function resolveCountryPopulations(
	db: DatabaseClient<PopulationDatabase>,
	countryCodes: readonly string[]
): Promise<Map<string, PlacePopulationResult>> {
	const normalized = [
		...new Set(countryCodes.map((code) => code.trim().toUpperCase()).filter((code) => code.length > 0)),
	]

	const results = new Map<string, PlacePopulationResult>()

	if (!normalized.length) return results

	const rows = await db
		.selectFrom("spr")
		.leftJoin("place_population", "place_population.id", "spr.id")
		.select([
			"spr.id as id",
			"spr.name as name",
			"spr.placetype as placetype",
			"spr.country as country",
			"spr.lastmodified as lastmodified",
			"place_population.population as population",
		])
		.where("spr.placetype", "=", "country")
		.where("spr.is_current", "!=", 0)
		.where("spr.is_deprecated", "=", 0)
		.where("spr.country", "in", normalized)
		.execute()

	const grouped = new Map<string, PopulationCandidate[]>()

	for (const row of rows) {
		const code = (row.country ?? "").toUpperCase()

		if (!code) continue

		const list = grouped.get(code) ?? []

		list.push(toCandidate(row))
		grouped.set(code, list)
	}

	for (const code of normalized) {
		results.set(code, selectCanonicalPopulation(grouped.get(code) ?? []))
	}

	return results
}

/**
 * Resolves the canonical population denominator for one ISO 3166-1 alpha-2 country code.
 *
 * @public
 */
export async function resolveCountryPopulation(
	db: DatabaseClient<PopulationDatabase>,
	countryCode: string
): Promise<PlacePopulationResult> {
	const normalized = countryCode.trim().toUpperCase()
	const batch = await resolveCountryPopulations(db, [normalized])

	return (
		batch.get(normalized) ?? {
			status: PopulationStatus.Absent,
			population: null,
			canonical: null,
			conflicts: [],
			absenceReason: PopulationAbsenceReason.PlaceNotFound,
		}
	)
}

/**
 * Resolves canonical population denominators for a batch of WOF or synthetic place IDs.
 *
 * Every requested place ID appears as a key in the returned map.
 * Places absent from `spr` or lacking a positive population record map to `status: "absent"`.
 *
 * @public
 */
export async function resolvePlacePopulations(
	db: DatabaseClient<PopulationDatabase>,
	placeIDs: readonly number[]
): Promise<Map<number, PlacePopulationResult>> {
	const unique = [...new Set(placeIDs)]
	const results = new Map<number, PlacePopulationResult>()

	if (!unique.length) return results

	const rows = await db
		.selectFrom("spr")
		.leftJoin("place_population", "place_population.id", "spr.id")
		.select([
			"spr.id as id",
			"spr.name as name",
			"spr.placetype as placetype",
			"spr.country as country",
			"spr.lastmodified as lastmodified",
			"place_population.population as population",
		])
		.where("spr.id", "in", unique)
		.execute()

	const byID = new Map<number, PopulationCandidate>()

	for (const row of rows) {
		byID.set(row.id, toCandidate(row))
	}

	for (const id of unique) {
		const candidate = byID.get(id)

		results.set(id, selectCanonicalPopulation(candidate ? [candidate] : []))
	}

	return results
}

/**
 * Resolves the canonical population denominator for one place ID.
 *
 * @public
 */
export async function resolvePlacePopulation(
	db: DatabaseClient<PopulationDatabase>,
	placeID: number
): Promise<PlacePopulationResult> {
	const batch = await resolvePlacePopulations(db, [placeID])

	return batch.get(placeID)!
}
