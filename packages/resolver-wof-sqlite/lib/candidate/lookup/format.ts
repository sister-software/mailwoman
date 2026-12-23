// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Filter-clause builders and row-to-candidate mappers for {@link WOFCandidateTableLookup}.
 */

import { expandPlacetypeFilter } from "@mailwoman/codex/labels/placetype-map"
import { type Ancestor, populationScoreUnmeasured, referentialFromPopulation } from "@mailwoman/core/resolver"

import type { CandidateAncestorTable } from "#candidate/ancestors/schema"
import type { CandidateTable } from "#candidate/schema"
import type { PostalCityCandidateTable } from "#labels/locality/postal-city/candidate-schema"
import type { FindPlaceQuery, PlaceCandidate, WOFPlacetype } from "#lookup/types"
import type { RankedRow } from "#ranking/primary-preference"
import { parseStoredNameMatch } from "#schema/name-variant"

/**
 * Row shape selected from `candidate` by {@link WOFCandidateTableLookup}.
 */
export type CandidateRow = Pick<
	CandidateTable,
	| "spr_id"
	| "name"
	| "country_id"
	| "region_id"
	| "placetype_id"
	| "latitude"
	| "longitude"
	| "min_lat"
	| "min_lon"
	| "max_lat"
	| "max_lon"
	| "neg_rank"
	| "is_primary"
	| "population"
> &
	// Optional because older artifacts may not include `importance`, `name_role`, or name-variant columns.
	Partial<Pick<CandidateTable, "importance" | "name_role" | "name_script" | "name_kind" | "name_attestation">>

/**
 * Compiled SQL filter clauses and parameter arrays for one `findPlace` query.
 */
export interface CompiledQueryFilters {
	queryCountryID: number | undefined
	filters: string[]
	filterParams: Array<string | number>
	shapeFilters: string[]
	shapeParams: Array<string | number>
	bandShapeFilters: string[]
	bandShapeParams: Array<string | number>
}

/**
 * Compiles SQL `WHERE` clauses for `query`.
 *
 * Returns `null` when a stated country or placetype has zero codes in the artifact.
 */
export function compileQueryFilters(
	query: FindPlaceQuery,
	outcomeFilter: { sql: string; params: number[] } | null,
	tables: {
		countryToID: ReadonlyMap<string, number>
		placetypeToID: ReadonlyMap<string, number>
		hasNameRole: boolean
		hasNameScript: boolean
	}
): CompiledQueryFilters | null {
	const filters: string[] = []
	const filterParams: Array<string | number> = []
	const shapeFilters: string[] = []
	const shapeParams: Array<string | number> = []
	const bandShapeFilters: string[] = []
	const bandShapeParams: Array<string | number> = []

	let queryCountryID: number | undefined

	if (query.country) {
		const cid = tables.countryToID.get(query.country.toUpperCase())

		if (typeof cid !== "number") return null
		queryCountryID = cid
		filters.push("country_id = ?")
		filterParams.push(cid)
	}

	if (query.placetype) {
		const want = Array.isArray(query.placetype) ? query.placetype : [query.placetype]

		const ids = expandPlacetypeFilter(want as readonly string[])
			.map((t) => tables.placetypeToID.get(t))
			.filter((v) => typeof v === "number")

		if (!ids.length) return null
		shapeFilters.push(`placetype_id IN (${ids.map(() => "?").join(",")})`)
		shapeParams.push(...ids)
	}

	if (query.bbox) {
		const b = query.bbox
		shapeFilters.push("latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?")
		shapeParams.push(b.minLat, b.maxLat, b.minLon, b.maxLon)
		bandShapeFilters.push("latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?")
		bandShapeParams.push(b.minLat, b.maxLat, b.minLon, b.maxLon)
	}

	if (query.primaryOnly) {
		shapeFilters.push("is_primary = 1")
		bandShapeFilters.push("is_primary = 1")
	}

	if (query.excludeNameRoles?.length && tables.hasNameRole) {
		const roleSQL = `(name_role IS NULL OR name_role NOT IN (${query.excludeNameRoles.map(() => "?").join(",")}))`
		shapeFilters.push(roleSQL)
		shapeParams.push(...query.excludeNameRoles)
		bandShapeFilters.push(roleSQL)
		bandShapeParams.push(...query.excludeNameRoles)
	}

	if (query.script?.trim() && tables.hasNameScript) {
		shapeFilters.push("name_script = ?")
		shapeParams.push(query.script.trim())
		bandShapeFilters.push("name_script = ?")
		bandShapeParams.push(query.script.trim())
	}

	if (outcomeFilter) {
		shapeFilters.push(outcomeFilter.sql)
		shapeParams.push(...outcomeFilter.params)
		bandShapeFilters.push(outcomeFilter.sql)
		bandShapeParams.push(...outcomeFilter.params)
	}

	filters.push(...shapeFilters)
	filterParams.push(...shapeParams)

	return {
		queryCountryID,
		filters,
		filterParams,
		shapeFilters,
		shapeParams,
		bandShapeFilters,
		bandShapeParams,
	}
}

/**
 * Formats a `postal_city_candidate` hit as a {@link PlaceCandidate}.
 */
export function formatPostalCityCandidate(
	hit: Pick<PostalCityCandidateTable, "spr_id" | "name" | "latitude" | "longitude">,
	country?: string
): PlaceCandidate & { sitelinkProminence?: number | null } {
	return {
		id: Number(hit.spr_id),
		name: String(hit.name ?? ""),
		placetype: "locality" as WOFPlacetype,
		country: country?.toUpperCase() ?? "",
		lat: Number(hit.latitude),
		lon: Number(hit.longitude),
		parent_id: null,
		score: 1,
		distanceKm: null,
		exactMatch: true,
		prominence: null,
		population: null,
		referential: null,
		encyclopedic: null,
		importance: null,
		bbox: null,
		mismatch: null,
		containedByQualifier: null,
		regionScopeMiss: null,
		variantAliasExempted: null,
	}
}

/**
 * Maps one ranked `candidate` row into a {@link PlaceCandidate}.
 */
export function formatCandidateRow(
	row: RankedRow<CandidateRow>,
	regionScopeMiss: boolean,
	context: {
		idToPlacetype: ReadonlyMap<number, string>
		idToCountry: ReadonlyMap<number, string>
		parentID: number | null
		wikidata: string | null
		sitelinkProminence: number | null
	}
): PlaceCandidate & { sitelinkProminence?: number | null } {
	const sprID = Number(row.spr_id)
	const hasBbox = row.min_lat != null && row.max_lat != null && row.min_lon != null && row.max_lon != null
	const hasPopulation = row.population !== null && row.population > 0
	const match = parseStoredNameMatch(row.name_kind, row.name_attestation, row.name_script)

	return {
		id: sprID,
		name: String(row.name ?? ""),
		placetype: (context.idToPlacetype.get(Number(row.placetype_id)) ?? "") as WOFPlacetype,

		country: context.idToCountry.get(Number(row.country_id)) ?? "",
		lat: Number(row.latitude),
		lon: Number(row.longitude),

		parent_id: context.parentID,

		score: -Number(row.neg_rank),
		scoreUnmeasured: populationScoreUnmeasured(row.population, Number(row.neg_rank)),
		distanceKm: null,

		prominence: -Number(row.effectiveNegRank),

		exactMatch: !row.demoted && !row.fuzzy,
		...(row.fuzzy ? { fuzzyMatch: true as const } : {}),

		regionScopeMiss: regionScopeMiss ? true : null,

		containedByQualifier: row.containedByQualifier ?? null,

		variantAliasExempted: row.variantExempted ? true : null,

		matchedAlias: row.is_primary === 0 ? true : null,

		nameRole: typeof row.name_role === "string" ? row.name_role : null,

		population: hasPopulation ? row.population : null,
		referential: hasPopulation ? referentialFromPopulation(row.population) : null,
		encyclopedic: null,

		importance: typeof row.importance === "number" && Number.isFinite(row.importance) ? row.importance : null,
		bbox: hasBbox
			? {
					minLat: Number(row.min_lat),
					maxLat: Number(row.max_lat),
					minLon: Number(row.min_lon),
					maxLon: Number(row.max_lon),
				}
			: null,
		mismatch: null,
		...(context.wikidata ? { wikidata: context.wikidata } : {}),
		...(context.sitelinkProminence != null ? { sitelinkProminence: context.sitelinkProminence } : {}),
		...(match ? { match } : {}),
	}
}

/**
 * Deduplicates fetched candidate rows by `spr_id`, keeping the primary row over any alias.
 */
export function dedupeCandidateRowsBySPR<T extends { spr_id: number; is_primary?: number | null }>(
	fetched: readonly T[]
): T[] {
	const bySPR = new Map<number, T>()

	for (const row of fetched) {
		const sprID = Number(row.spr_id)
		const prev = bySPR.get(sprID)

		if (!prev || (prev.is_primary !== 1 && row.is_primary === 1)) {
			bySPR.set(sprID, row)
		}
	}

	return [...bySPR.values()]
}

/**
 * Formats stored `candidate_ancestor` rows into an ordered {@link Ancestor} chain.
 */
export function formatAncestorLineage(
	rows: ReadonlyArray<
		Pick<CandidateAncestorTable, "parent_spr_id" | "parent_placetype_id" | "parent_name"> & {
			is_primary?: number
		}
	>,
	idToPlacetype: ReadonlyMap<number, string>,
	hasAncestorPrimary: boolean
): Ancestor[] {
	const placetypeCounts = new Map<string, number>()

	if (hasAncestorPrimary) {
		for (const r of rows) {
			const placetype = idToPlacetype.get(Number(r.parent_placetype_id)) ?? ""
			placetypeCounts.set(placetype, (placetypeCounts.get(placetype) ?? 0) + 1)
		}
	}

	return rows.map((r) => {
		const placetype = idToPlacetype.get(Number(r.parent_placetype_id)) ?? ""

		const base: Ancestor = {
			id: Number(r.parent_spr_id),
			placetype,
			name: String(r.parent_name ?? ""),
		}

		if (hasAncestorPrimary && ((placetypeCounts.get(placetype) ?? 0) > 1 || r.is_primary === 0)) {
			base.isPrimary = r.is_primary === 1
		}

		return base
	})
}
