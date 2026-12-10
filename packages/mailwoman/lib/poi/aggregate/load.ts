// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Rollup table loaders and population joiners for {@link aggregatePOIs}.
 */

import type { CoverageBasis } from "@mailwoman/evidence"
import { EpistemicStatus } from "@mailwoman/evidence"
import type { POIContainmentBasis, POIRollupDatabase, POIRollupPlacetype } from "@mailwoman/resolver-wof-sqlite/poi"
import {
	PopulationStatus,
	resolveCountryPopulations,
	resolvePlacePopulations,
	type PlacePopulationResult,
	type PopulationDatabase,
} from "@mailwoman/resolver-wof-sqlite/population"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import { computeShare, ratePer100k } from "#poi/aggregate/stats"
import {
	POIAggregateGroupBy,
	type POIAggregatePopulationInfo,
	type POIAggregateTranscontinentalInfo,
} from "#poi/aggregate/types"

/**
 * SQL `IN (...)` batch size when hydrating secondary rollup tables by place id.
 */
const SQL_PLACE_ID_CHUNK_SIZE = 500

const REGION_DISPLAY_NAMES = new Intl.DisplayNames(["en"], { type: "region" })

/**
 * Internal hydrated row before peer-distribution induction and ranking.
 */
export interface WorkingAggregateRow {
	id: string
	wofID: number | null
	name: string
	country: string
	placetype: POIAggregateGroupBy
	poiCount: number
	parentCategoryID: string | null
	parentCategoryPOICount: number
	immediateParentCategoryID: string | null
	immediateParentPOICount: number | null
	allPOICount: number
	occupiedH3R6Cells: number
	coverageBasis: CoverageBasis
	containmentBasis: POIContainmentBasis | "country_partition"
	population: POIAggregatePopulationInfo
	per100kResidents: number | null
	per100kStatus: EpistemicStatus
	parentCategoryShare: number | null
	allPOIShare: number | null
	mappedParentPer100kResidents: number | null
	transcontinental: POIAggregateTranscontinentalInfo | null
}

/**
 * Result of hydrating one rollup partition (`country`, `locality`, or `region`).
 */
export interface LoadedRollupPartition {
	workingRows: WorkingAggregateRow[]
	totalPlacesInScope: number
}

/**
 * Shared scope and taxonomy inputs passed to rollup partition loaders.
 */
export interface RollupLoaderInput {
	rollupsDB: DatabaseClient<POIRollupDatabase>
	adminDB?: DatabaseClient<PopulationDatabase> | null
	categoryID: string
	parentCategoryID: string | null
	immediateParentCategoryID: string | null
	scopedCountries: readonly string[] | null
	transcontinentalByCountry: ReadonlyMap<string, POIAggregateTranscontinentalInfo>
	defaultCoverageBasis: CoverageBasis
}

function countryDisplayName(code: string, canonicalName: string | null | undefined): string {
	if (canonicalName && canonicalName.trim().length) return canonicalName

	try {
		return REGION_DISPLAY_NAMES.of(code) ?? code
	} catch {
		return code
	}
}

function toPopulationInfo(result: PlacePopulationResult | undefined): POIAggregatePopulationInfo {
	if (!result || result.status === PopulationStatus.Absent || result.population == null) {
		return {
			status: "absent",
			value: null,
			epistemicStatus: EpistemicStatus.Unresolved,
			source: null,
			vintage: null,
			placeID: result?.canonical?.formattedID ?? null,
			conflictCount: result?.conflicts.length ?? 0,
			absenceReason: result?.absenceReason ?? "admin_database_unavailable",
		}
	}

	return {
		status: "resolved",
		value: result.population,
		epistemicStatus: EpistemicStatus.Observed,
		source: result.canonical?.source ?? null,
		vintage: result.canonical?.vintage ?? null,
		placeID: result.canonical?.formattedID ?? null,
		conflictCount: result.conflicts.length,
		absenceReason: null,
	}
}

async function queryCountryCategoryCounts(
	rollupsDB: DatabaseClient<POIRollupDatabase>,
	categoryID: string | null,
	excludeCategoryID: string,
	scopedCountries: readonly string[] | null
): Promise<Map<string, number>> {
	if (!categoryID || categoryID === excludeCategoryID) return new Map()

	if (scopedCountries && !scopedCountries.length) return new Map()

	const base = rollupsDB
		.selectFrom("poi_rollup_country")
		.select(["country", "poi_count"])
		.where("category_id", "=", categoryID)

	const rows = scopedCountries ? await base.where("country", "in", scopedCountries).execute() : await base.execute()

	return new Map(rows.map((row) => [row.country, row.poi_count]))
}

/**
 * Loads country-level POI rollup rows and canonical country population denominators.
 */
export async function loadCountryWorkingRows(input: RollupLoaderInput): Promise<LoadedRollupPartition> {
	const { rollupsDB, adminDB, categoryID, parentCategoryID, immediateParentCategoryID, scopedCountries } = input

	const totalsQuery = rollupsDB.selectFrom("poi_rollup_country_totals").selectAll()

	const totalsRows =
		scopedCountries && scopedCountries.length
			? await totalsQuery.where("country", "in", scopedCountries).execute()
			: scopedCountries
				? []
				: await totalsQuery.execute()

	const categoryQuery = rollupsDB.selectFrom("poi_rollup_country").selectAll().where("category_id", "=", categoryID)

	const categoryRows =
		scopedCountries && scopedCountries.length
			? await categoryQuery.where("country", "in", scopedCountries).execute()
			: scopedCountries
				? []
				: await categoryQuery.execute()

	const [parentByCountry, immediateByCountry] = await Promise.all([
		queryCountryCategoryCounts(rollupsDB, parentCategoryID, categoryID, scopedCountries),
		queryCountryCategoryCounts(rollupsDB, immediateParentCategoryID, categoryID, scopedCountries),
	])

	const totalsByCountry = new Map(totalsRows.map((row) => [row.country, row]))
	const categoryByCountry = new Map(categoryRows.map((row) => [row.country, row]))

	const countrySet = scopedCountries ? new Set<string>(scopedCountries) : new Set<string>()

	for (const row of totalsRows) {
		countrySet.add(row.country)
	}

	for (const row of categoryRows) {
		countrySet.add(row.country)
	}

	const countries = [...countrySet].toSorted()
	const populations = adminDB ? await resolveCountryPopulations(adminDB, countries) : new Map()
	const workingRows: WorkingAggregateRow[] = []

	for (const code of countries) {
		const totalRow = totalsByCountry.get(code)
		const catRow = categoryByCountry.get(code)
		const popResult = populations.get(code)
		const popInfo = toPopulationInfo(popResult)

		const poiCount = catRow?.poi_count ?? 0
		const allPOICount = catRow?.all_poi_count ?? totalRow?.all_poi_count ?? 0

		const parentCount =
			catRow?.parent_category_poi_count ?? (parentCategoryID ? (parentByCountry.get(code) ?? 0) : allPOICount)

		const immediateCount = immediateParentCategoryID ? (immediateByCountry.get(code) ?? 0) : null
		const occupiedH3R6Cells = totalRow?.occupied_h3_r6_cells ?? catRow?.occupied_h3_r6_cells ?? 0
		const per100kResidents = ratePer100k(poiCount, popInfo.value)

		workingRows.push({
			id: code,
			wofID: popResult?.canonical?.placeID ?? null,
			name: countryDisplayName(code, popResult?.canonical?.name),
			country: code,
			placetype: POIAggregateGroupBy.Country,
			poiCount,
			parentCategoryID,
			parentCategoryPOICount: parentCount,
			immediateParentCategoryID,
			immediateParentPOICount: immediateCount,
			allPOICount,
			occupiedH3R6Cells,
			coverageBasis: catRow?.coverage_basis ?? totalRow?.coverage_basis ?? input.defaultCoverageBasis,
			containmentBasis: "country_partition",
			population: popInfo,
			per100kResidents,
			per100kStatus: per100kResidents != null ? EpistemicStatus.Derived : EpistemicStatus.Unresolved,
			parentCategoryShare: computeShare(poiCount, parentCount),
			allPOIShare: computeShare(poiCount, allPOICount),
			mappedParentPer100kResidents: ratePer100k(parentCount, popInfo.value),
			transcontinental: input.transcontinentalByCountry.get(code) ?? null,
		})
	}

	return { workingRows, totalPlacesInScope: countries.length }
}

/**
 * Loads `locality` or `region` POI rollup rows and canonical place population denominators.
 */
export async function loadPlaceWorkingRows(
	input: RollupLoaderInput,
	placetype: POIRollupPlacetype
): Promise<LoadedRollupPartition> {
	const { rollupsDB, adminDB, categoryID, immediateParentCategoryID, scopedCountries } = input

	const totalsCountQuery = rollupsDB
		.selectFrom("poi_rollup_place_totals")
		.select((eb) => eb.fn.count<number>("wof_id").as("n"))
		.where("placetype", "=", placetype)

	const scopedTotalsCount =
		scopedCountries && scopedCountries.length
			? await totalsCountQuery.where("country", "in", scopedCountries).executeTakeFirst()
			: scopedCountries
				? { n: 0 }
				: await totalsCountQuery.executeTakeFirst()

	const totalPlacesInScope = Number(scopedTotalsCount?.n ?? 0)

	const catQuery = rollupsDB
		.selectFrom("poi_rollup_place")
		.selectAll()
		.where("category_id", "=", categoryID)
		.where("placetype", "=", placetype)

	const placeRows =
		scopedCountries && scopedCountries.length
			? await catQuery.where("country", "in", scopedCountries).execute()
			: scopedCountries
				? []
				: await catQuery.execute()

	const wofIDs = placeRows.map((row) => row.wof_id)
	const immediateByWOFID = new Map<number, number>()

	if (immediateParentCategoryID && immediateParentCategoryID !== categoryID && wofIDs.length) {
		for (let offset = 0; offset < wofIDs.length; offset += SQL_PLACE_ID_CHUNK_SIZE) {
			const chunk = wofIDs.slice(offset, offset + SQL_PLACE_ID_CHUNK_SIZE)

			const rows = await rollupsDB
				.selectFrom("poi_rollup_place")
				.select(["wof_id", "poi_count"])
				.where("category_id", "=", immediateParentCategoryID)
				.where("placetype", "=", placetype)
				.where("wof_id", "in", chunk)
				.execute()

			for (const row of rows) {
				immediateByWOFID.set(row.wof_id, row.poi_count)
			}
		}
	}

	const populations = new Map<number, PlacePopulationResult>()

	if (adminDB && wofIDs.length) {
		for (let offset = 0; offset < wofIDs.length; offset += SQL_PLACE_ID_CHUNK_SIZE) {
			const chunk = wofIDs.slice(offset, offset + SQL_PLACE_ID_CHUNK_SIZE)
			const batch = await resolvePlacePopulations(adminDB, chunk)

			for (const [id, value] of batch) {
				populations.set(id, value)
			}
		}
	}

	const workingRows: WorkingAggregateRow[] = []

	for (const row of placeRows) {
		const popResult = populations.get(row.wof_id)
		const popInfo = toPopulationInfo(popResult)
		const per100kResidents = ratePer100k(row.poi_count, popInfo.value)

		workingRows.push({
			id: `wof:${row.wof_id}`,
			wofID: row.wof_id,
			name: row.name,
			country: row.country,
			placetype,
			poiCount: row.poi_count,
			parentCategoryID: row.parent_category_id,
			parentCategoryPOICount: row.parent_category_poi_count,
			immediateParentCategoryID,
			immediateParentPOICount: immediateParentCategoryID ? (immediateByWOFID.get(row.wof_id) ?? row.poi_count) : null,
			allPOICount: row.all_poi_count,
			occupiedH3R6Cells: row.occupied_h3_r6_cells,
			coverageBasis: row.coverage_basis,
			containmentBasis: row.containment_basis,
			population: popInfo,
			per100kResidents,
			per100kStatus: per100kResidents != null ? EpistemicStatus.Derived : EpistemicStatus.Unresolved,
			parentCategoryShare: computeShare(row.poi_count, row.parent_category_poi_count),
			allPOIShare: computeShare(row.poi_count, row.all_poi_count),
			mappedParentPer100kResidents: ratePer100k(row.parent_category_poi_count, popInfo.value),
			transcontinental: input.transcontinentalByCountry.get(row.country) ?? null,
		})
	}

	return { workingRows, totalPlacesInScope }
}
