// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Three-move epistemic POI spatial aggregation engine (deduction, induction, abduction).
 *
 *   Reads precomputed rollups from `poi-rollups.db`, verifies layer coverage via
 *   `defaultLayerCoverageProvider`, resolves continent and political groupings via
 *   `@mailwoman/registry/groupings`, joins canonical population denominators from
 *   `admin-global-priority.db`, and emits explicit `RegionClaim` and `StatementKind` diagnostics
 *   so presence-only Overture coverage is never presented as a uniform census.
 */

import { CoverageQuestionKind, defaultLayerCoverageProvider } from "@mailwoman/core/layers"
import { isoDate } from "@mailwoman/core/utils"
import { buildRegionClaim, EpistemicStatus, RegionClaimUnit } from "@mailwoman/evidence"
import { POI_TAXONOMY_VERSION, resolveAggregationCategory } from "@mailwoman/poi-taxonomy"
import { getGrouping, groupingMembers, isGroupingID, type GroupingMember } from "@mailwoman/registry/groupings"
import { POIContainmentBasis, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import { buildAggregationDiagnostics } from "#poi/aggregate/abduction"
import { loadCountryWorkingRows, loadPlaceWorkingRows } from "#poi/aggregate/load"
import {
	computeDistributionSummary,
	computePercentileRank,
	computeRankDivergence,
	computeRankMap,
} from "#poi/aggregate/stats"
import {
	POIAggregateGroupBy,
	POIAggregateMetric,
	type POIAggregatePeerSummary,
	type POIAggregateProvenance,
	type POIAggregateQuery,
	type POIAggregateResult,
	type POIAggregateRow,
	type POIAggregateTranscontinentalInfo,
} from "#poi/aggregate/types"

/**
 * Default row cap returned by {@link aggregatePOIs}.
 */
const DEFAULT_AGGREGATE_LIMIT = 20

/**
 * Maximum row cap accepted by {@link aggregatePOIs}.
 */
const MAX_AGGREGATE_LIMIT = 200

/**
 * Dependencies injected into {@link aggregatePOIs}.
 */
export interface AggregatePOIsDeps {
	/**
	 * Read-only handle to the sealed `poi-rollups.db` sidecar.
	 */
	rollupsDB: DatabaseClient<POIRollupDatabase>
	/**
	 * Optional read-only handle to `admin-global-priority.db` for canonical population denominators.
	 *
	 * When omitted, population fields return explicit `status: "absent"` instead of zero.
	 */
	adminDB?: DatabaseClient<PopulationDatabase> | null
	/**
	 * Reference ISO date (`YYYY-MM-DD`) used to evaluate date-scoped country groupings.
	 * Defaults to today's UTC date.
	 */
	asOf?: string
}

function parseManifestStamp(transformations: readonly string[] | null | undefined, prefix: string): string | null {
	const found = transformations?.find((entry) => entry.startsWith(prefix)) ?? null

	if (!found) return null

	const value = found.slice(prefix.length)

	return value === "none" ? null : value
}

function resolveGroupingScope(
	groupingRaw: string | null | undefined,
	countryRaw: string | null | undefined,
	includeTranscontinental: boolean,
	asOf: string
): {
	groupingID: string | null
	groupingName: string | null
	scopedCountries: readonly string[] | null
	transcontinentalByCountry: Map<string, POIAggregateTranscontinentalInfo>
	transcontinentalIncluded: string[]
	transcontinentalExcluded: string[]
} {
	const normalizedCountry = countryRaw?.trim().toUpperCase() || null
	const transcontinentalByCountry = new Map<string, POIAggregateTranscontinentalInfo>()
	const transcontinentalIncluded: string[] = []
	const transcontinentalExcluded: string[] = []

	if (!groupingRaw || !groupingRaw.trim()) {
		return {
			groupingID: null,
			groupingName: null,
			scopedCountries: normalizedCountry ? [normalizedCountry] : null,
			transcontinentalByCountry,
			transcontinentalIncluded,
			transcontinentalExcluded,
		}
	}

	const candidateID = groupingRaw.trim().toLowerCase()

	if (!isGroupingID(candidateID)) {
		throw new Error(
			`aggregatePOIs: unknown grouping "${groupingRaw}". Pass a declared @mailwoman/registry/groupings id (for example "europe", "eu", "asia", "africa", "north-america", "south-america", "oceania").`
		)
	}

	const groupingRecord = getGrouping(candidateID)
	const members: GroupingMember[] = groupingMembers(candidateID, { at: asOf })
	const includedCodes: string[] = []

	for (const member of members) {
		const code = member.code.trim().toUpperCase()

		if (!code) continue

		const isTranscontinental = Boolean(member.transcontinental)

		if (isTranscontinental) {
			transcontinentalByCountry.set(code, {
				transcontinental: true,
				continents: member.continents ?? [],
				evidence: member.evidence,
			})

			if (!includeTranscontinental) {
				transcontinentalExcluded.push(code)

				continue
			}

			transcontinentalIncluded.push(code)
		} else if (member.continents?.length) {
			transcontinentalByCountry.set(code, {
				transcontinental: false,
				continents: member.continents,
				evidence: member.evidence,
			})
		}

		includedCodes.push(code)
	}

	const finalCountries = normalizedCountry
		? includedCodes.filter((code) => code === normalizedCountry)
		: [...new Set(includedCodes)].toSorted()

	return {
		groupingID: candidateID,
		groupingName: groupingRecord.name,
		scopedCountries: finalCountries,
		transcontinentalByCountry,
		transcontinentalIncluded: transcontinentalIncluded.toSorted(),
		transcontinentalExcluded: transcontinentalExcluded.toSorted(),
	}
}

function compareRowsByMetric(a: POIAggregateRow, b: POIAggregateRow, metric: POIAggregateMetric): number {
	const valueOf = (row: POIAggregateRow): number | null => {
		switch (metric) {
			case POIAggregateMetric.PerCapita:
				return row.per100kResidents
			case POIAggregateMetric.CategoryShare:
				return row.induction.parentCategoryShare
			case POIAggregateMetric.Count:
				return row.poiCount
		}
	}

	const va = valueOf(a)
	const vb = valueOf(b)

	if (va == null && vb != null) return 1

	if (va != null && vb == null) return -1

	if (va != null && vb != null && va !== vb) {
		return vb - va
	}

	if (a.poiCount !== b.poiCount) {
		return b.poiCount - a.poiCount
	}

	return a.id.localeCompare(b.id)
}

function buildAggregationCaveats(input: {
	supportsExclusion: boolean
	provenance: POIAggregateProvenance
	transcontinentalIncluded: readonly string[]
	transcontinentalExcluded: readonly string[]
	missingPopulationPlaces: number
	populationConflictPlaces: number
	bboxFallbackPlaces: number
}): string[] {
	const caveats: string[] = []

	if (!input.supportsExclusion) {
		caveats.push(
			`All counts are observed lower bounds from ${input.provenance.source} (${input.provenance.sourceVintage}) on a "${input.provenance.coverageBasis}" basis. Absence or low per-capita rates can reflect uneven mapping recall rather than physical scarcity. Inspect parentCategoryShare and diagnostics before comparing across regions.`
		)
	}

	if (input.transcontinentalIncluded.length) {
		caveats.push(
			`Transcontinental states included via Wikidata P30 membership: ${input.transcontinentalIncluded.join(", ")}. Their country-wide totals include venues outside one continent. Pass include_transcontinental: false to exclude them.`
		)
	}

	if (input.transcontinentalExcluded.length) {
		caveats.push(
			`Transcontinental states excluded by caller option (include_transcontinental: false): ${input.transcontinentalExcluded.join(", ")}.`
		)
	}

	if (input.missingPopulationPlaces > 0) {
		caveats.push(
			`${input.missingPopulationPlaces} place(s) in scope lacked a positive population record in admin-global-priority.db and report per100kResidents: null.`
		)
	}

	if (input.populationConflictPlaces > 0) {
		caveats.push(
			`${input.populationConflictPlaces} place(s) had alternate source population records disagreeing with the canonical WOF denominator (conflictCount > 0).`
		)
	}

	if (input.bboxFallbackPlaces > 0) {
		caveats.push(
			`${input.bboxFallbackPlaces} place(s) used bounding-box containment fallback (containmentBasis: "bbox") because they lacked a polygon in the WOF polygon sidecar.`
		)
	}

	return caveats
}

/**
 * Runs a three-move epistemic POI aggregation (deduction, induction, abduction)
 * over `poi-rollups.db` and `admin-global-priority.db`.
 *
 * @public
 */
export async function aggregatePOIs(query: POIAggregateQuery, deps: AggregatePOIsDeps): Promise<POIAggregateResult> {
	const resolvedCategory = resolveAggregationCategory(query.category)

	if (!resolvedCategory) {
		throw new Error(
			`aggregatePOIs: unrecognized POI category "${query.category}". Pass a canonical @mailwoman/poi-taxonomy id (for example "chinese_restaurant") or category phrase.`
		)
	}

	const asOf = deps.asOf ?? isoDate(new Date())
	const metric = query.metric ?? POIAggregateMetric.Count
	const includeTranscontinental = query.includeTranscontinental ?? true
	const includeDiagnostics = query.includeDiagnostics ?? true
	const limit = Math.min(MAX_AGGREGATE_LIMIT, Math.max(1, Math.floor(query.limit ?? DEFAULT_AGGREGATE_LIMIT)))
	const normalizedCountry = query.country?.trim().toUpperCase() || null

	const coverage = await defaultLayerCoverageProvider.answer(deps.rollupsDB, {
		kind: CoverageQuestionKind.POICategoryAggregation,
		country: normalizedCountry,
	})

	if (!coverage.answerable) {
		throw new Error(`aggregatePOIs: coverage unanswerable (${coverage.reason}): ${coverage.detail}`)
	}

	const provenance: POIAggregateProvenance = {
		rollupsLayerName: coverage.manifest.name,
		rollupsLayerVersion: coverage.manifest.version,
		source: coverage.manifest.source,
		sourceVintage: coverage.manifest.sourceVintage,
		coverageBasis: coverage.basis,
		supportsExclusion: coverage.supportsExclusion,
		occupiedCoverageCells: coverage.occupiedCells,
		poiMD5: parseManifestStamp(coverage.manifest.transformations, "poi_md5:"),
		adminMD5: parseManifestStamp(coverage.manifest.transformations, "admin_md5:"),
		polygonsMD5: parseManifestStamp(coverage.manifest.transformations, "polygons_md5:"),
		taxonomyVersion: parseManifestStamp(coverage.manifest.transformations, "taxonomy_version:") ?? POI_TAXONOMY_VERSION,
	}

	const scope = resolveGroupingScope(query.grouping, normalizedCountry, includeTranscontinental, asOf)
	const categoryID = resolvedCategory.category.id
	const parentCategoryID = resolvedCategory.parentCategoryID
	const immediateParentCategoryID = resolvedCategory.immediateParentCategoryID

	const loaderInput = {
		rollupsDB: deps.rollupsDB,
		adminDB: deps.adminDB,
		categoryID,
		parentCategoryID,
		immediateParentCategoryID,
		scopedCountries: scope.scopedCountries,
		transcontinentalByCountry: scope.transcontinentalByCountry,
		defaultCoverageBasis: coverage.basis,
	}

	const { workingRows, totalPlacesInScope } =
		query.groupBy === POIAggregateGroupBy.Country
			? await loadCountryWorkingRows(loaderInput)
			: await loadPlaceWorkingRows(loaderInput, query.groupBy)

	const per100kPeers = workingRows.map((row) => row.per100kResidents).filter((value): value is number => value != null)

	const sharePeers = workingRows.map((row) => row.parentCategoryShare).filter((value): value is number => value != null)

	const mappedParentPeers = workingRows
		.map((row) => row.mappedParentPer100kResidents)
		.filter((value): value is number => value != null)

	const peerSummary: POIAggregatePeerSummary = {
		peerCount: workingRows.length,
		per100kResidents: computeDistributionSummary(per100kPeers),
		parentCategoryShare: computeDistributionSummary(sharePeers),
		mappedParentPer100kResidents: computeDistributionSummary(mappedParentPeers),
	}

	const countRanks = computeRankMap(workingRows.map((row) => ({ id: row.id, value: row.poiCount })))
	const perCapitaRanks = computeRankMap(workingRows.map((row) => ({ id: row.id, value: row.per100kResidents })))
	const shareRanks = computeRankMap(workingRows.map((row) => ({ id: row.id, value: row.parentCategoryShare })))

	const assembledRows: Omit<POIAggregateRow, "diagnostics">[] = workingRows.map((row) => {
		const countRank = countRanks.get(row.id) ?? workingRows.length
		const perCapitaRank = perCapitaRanks.get(row.id) ?? null
		const categoryShareRank = shareRanks.get(row.id) ?? null

		return {
			id: row.id,
			wofID: row.wofID,
			name: row.name,
			country: row.country,
			placetype: row.placetype,
			poiCount: row.poiCount,
			poiCountStatus: EpistemicStatus.Observed,
			lowerBound: true,
			allPOICount: row.allPOICount,
			occupiedH3R6Cells: row.occupiedH3R6Cells,
			coverageBasis: row.coverageBasis,
			containmentBasis: row.containmentBasis,
			per100kResidents: row.per100kResidents,
			per100kStatus: row.per100kStatus,
			population: row.population,
			transcontinental: row.transcontinental,
			induction: {
				parentCategoryID: row.parentCategoryID,
				parentCategoryPOICount: row.parentCategoryPOICount,
				immediateParentCategoryID: row.immediateParentCategoryID,
				immediateParentPOICount: row.immediateParentPOICount,
				parentCategoryShare: row.parentCategoryShare,
				allPOIShare: row.allPOIShare,
				mappedParentPer100kResidents: row.mappedParentPer100kResidents,
				perCapitaPercentile: computePercentileRank(row.per100kResidents, per100kPeers),
				categorySharePercentile: computePercentileRank(row.parentCategoryShare, sharePeers),
				countRank,
				perCapitaRank,
				categoryShareRank,
				rankDivergence: computeRankDivergence(perCapitaRank, categoryShareRank),
			},
		}
	})

	const sortedRows = assembledRows.toSorted((a, b) =>
		compareRowsByMetric({ ...a, diagnostics: null }, { ...b, diagnostics: null }, metric)
	)

	const topRows: POIAggregateRow[] = sortedRows.slice(0, limit).map((row) => ({
		...row,
		diagnostics: includeDiagnostics
			? buildAggregationDiagnostics({
					row,
					categoryID,
					peerSummary,
					sourceName: provenance.source,
					sourceVintage: provenance.sourceVintage,
				})
			: null,
	}))

	const zeroCategoryHitPlaces =
		query.groupBy === POIAggregateGroupBy.Country
			? workingRows.filter((row) => row.poiCount === 0).length
			: Math.max(0, totalPlacesInScope - workingRows.length)

	const missingPopulationPlaces = workingRows.filter((row) => row.population.status === "absent").length
	const populationConflictPlaces = workingRows.filter((row) => row.population.conflictCount > 0).length
	const bboxFallbackPlaces = workingRows.filter((row) => row.containmentBasis === POIContainmentBasis.BBox).length

	const scopeLabel = scope.groupingName
		? `${scope.groupingName} (${scope.groupingID}) ${query.groupBy} partition`
		: normalizedCountry
			? `${normalizedCountry} ${query.groupBy} partition`
			: `global ${query.groupBy} partition`

	const evaluatedPlaces = Math.max(workingRows.length, totalPlacesInScope)
	const scopeArea = Math.max(1, evaluatedPlaces)

	const regionClaim = buildRegionClaim({
		unit: RegionClaimUnit.Places,
		domain: scopeLabel,
		domainBasis: scope.groupingID
			? `registry grouping ${scope.groupingID} as of ${asOf}`
			: normalizedCountry
				? `ISO 3166-1 country ${normalizedCountry}`
				: `global poi-rollups partition (${query.groupBy})`,
		evaluated: `${workingRows.length} ${query.groupBy} unit(s) with rollup rows across ${evaluatedPlaces} total ${query.groupBy} unit(s) in scope`,
		evaluatedBasis: coverage.basis,
		excluded: [],
		remaining: `${evaluatedPlaces} unit(s) remain unexcluded because coverage basis "${coverage.basis}" records presence only`,
		scopeArea,
		evaluatedArea: evaluatedPlaces,
	})

	const caveats = buildAggregationCaveats({
		supportsExclusion: coverage.supportsExclusion,
		provenance,
		transcontinentalIncluded: scope.transcontinentalIncluded,
		transcontinentalExcluded: scope.transcontinentalExcluded,
		missingPopulationPlaces,
		populationConflictPlaces,
		bboxFallbackPlaces,
	})

	return {
		query: {
			requestedCategory: query.category,
			resolvedCategoryID: categoryID,
			resolvedCategoryLabel: resolvedCategory.category.label,
			parentCategoryID,
			immediateParentCategoryID,
			groupBy: query.groupBy,
			country: normalizedCountry,
			grouping: scope.groupingID,
			includeTranscontinental,
			metric,
			limit,
		},
		provenance,
		regionClaim,
		scopeSummary: {
			totalPlacesInScope: evaluatedPlaces,
			evaluatedPlaces: workingRows.length,
			zeroCategoryHitPlaces,
			missingPopulationPlaces,
			populationConflictPlaces,
			bboxFallbackPlaces,
			transcontinentalIncluded: scope.transcontinentalIncluded,
			transcontinentalExcluded: scope.transcontinentalExcluded,
		},
		peerSummary,
		rows: topRows,
		caveats,
	}
}
