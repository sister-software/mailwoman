// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Shared request and response types for epistemic POI spatial aggregation.
 */

import type { CoverageBasis, EpistemicStatus, RegionClaim, StatementKind } from "@mailwoman/evidence"
import type { POIContainmentBasis } from "@mailwoman/resolver-wof-sqlite/poi"

/**
 * Partition grain for a POI aggregation query.
 */
export const POIAggregateGroupBy = {
	Country: "country",
	Locality: "locality",
	Region: "region",
} as const

export type POIAggregateGroupBy = (typeof POIAggregateGroupBy)[keyof typeof POIAggregateGroupBy]

/**
 * Metric used to order aggregation rows.
 */
export const POIAggregateMetric = {
	Count: "count",
	PerCapita: "per_capita",
	CategoryShare: "category_share",
} as const

export type POIAggregateMetric = (typeof POIAggregateMetric)[keyof typeof POIAggregateMetric]

/**
 * Input options for {@link aggregatePOIs}.
 */
export interface POIAggregateQuery {
	/**
	 * Canonical `@mailwoman/poi-taxonomy` category id (such as `chinese_restaurant`)
	 * or a natural-language category phrase (such as `"Chinese restaurant"`).
	 */
	category: string
	/**
	 * Disjoint geographic partition level.
	 */
	groupBy: POIAggregateGroupBy
	/**
	 * Optional ISO 3166-1 alpha-2 country code filter (required or recommended for `locality` / `region` queries).
	 */
	country?: string | null
	/**
	 * Optional `@mailwoman/registry/groupings` identifier (such as `"europe"`, `"eu"`, `"nordic"`).
	 */
	grouping?: string | null
	/**
	 * Whether transcontinental grouping members (for example `TR`, `RU`, `CY`,
	 * `KZ`, `GE`, `AZ`) stay in the result.
	 *
	 * Defaults to `true` so callers inspect transcontinental provenance explicitly
	 * instead of seeing silent omissions.
	 */
	includeTranscontinental?: boolean
	/**
	 * Metric used to sort returned rows.
	 *
	 * Defaults to `"count"`.
	 */
	metric?: POIAggregateMetric
	/**
	 * Maximum rows returned in the ranked table.
	 *
	 * Defaults to `20`.
	 */
	limit?: number
	/**
	 * Whether to attach structured abductive competing hypotheses to anomalous rows.
	 *
	 * Defaults to `true`.
	 */
	includeDiagnostics?: boolean
}

/**
 * Distribution summary across comparable peer units.
 */
export interface DistributionSummary {
	sampleSize: number
	min: number | null
	q1: number | null
	median: number | null
	q3: number | null
	iqr: number | null
	max: number | null
}

/**
 * One typed statement inside an abductive diagnostic explanation.
 */
export interface AggregationStatement {
	kind: StatementKind
	text: string
	sources: readonly string[]
}

/**
 * The four candidate explanations evaluated when an aggregation row has zero hits,
 * low per-capita rate, missing denominator, or large rank divergence.
 */
export const AggregationHypothesisKind = {
	LowerLocalDensity: "lower_local_density",
	SparseSourceCoverage: "sparse_source_coverage",
	TaxonomyGranularity: "taxonomy_granularity",
	BoundaryOrDenominatorMismatch: "boundary_or_denominator_mismatch",
} as const

export type AggregationHypothesisKind = (typeof AggregationHypothesisKind)[keyof typeof AggregationHypothesisKind]

/**
 * One competing abductive hypothesis attached to an aggregation row.
 */
export interface AggregationHypothesis {
	kind: AggregationHypothesisKind
	hypothesis: AggregationStatement
	supporting: readonly AggregationStatement[]
	conflicting: readonly AggregationStatement[]
	missing: readonly string[]
	discriminatingCheck: string
}

/**
 * Structured abductive diagnostic summary attached to a row when triggered.
 */
export interface RowAbductionDiagnostics {
	triggers: readonly string[]
	facts: readonly AggregationStatement[]
	deductions: readonly AggregationStatement[]
	hypotheses: readonly AggregationHypothesis[]
}

/**
 * Population denominator metadata attached to one aggregated row.
 */
export interface POIAggregatePopulationInfo {
	status: "resolved" | "absent"
	value: number | null
	epistemicStatus: EpistemicStatus
	source: string | null
	vintage: string | null
	placeID: string | null
	conflictCount: number
	absenceReason: string | null
}

/**
 * Explicit transcontinental membership metadata for grouping queries.
 */
export interface POIAggregateTranscontinentalInfo {
	transcontinental: boolean
	continents: readonly string[]
	evidence: readonly string[]
}

/**
 * Peer-normalized inductive metrics attached to one aggregated row.
 */
export interface POIAggregateInductionMetrics {
	parentCategoryID: string | null
	parentCategoryPOICount: number
	immediateParentCategoryID: string | null
	immediateParentPOICount: number | null
	parentCategoryShare: number | null
	allPOIShare: number | null
	mappedParentPer100kResidents: number | null
	perCapitaPercentile: number | null
	categorySharePercentile: number | null
	countRank: number
	perCapitaRank: number | null
	categoryShareRank: number | null
	rankDivergence: number | null
}

/**
 * One ranked row in an epistemic POI aggregation result.
 */
export interface POIAggregateRow {
	id: string
	wofID: number | null
	name: string
	country: string
	placetype: POIAggregateGroupBy
	poiCount: number
	poiCountStatus: EpistemicStatus
	lowerBound: boolean
	allPOICount: number
	occupiedH3R6Cells: number
	coverageBasis: CoverageBasis
	containmentBasis: POIContainmentBasis | "country_partition"
	per100kResidents: number | null
	per100kStatus: EpistemicStatus
	population: POIAggregatePopulationInfo
	transcontinental: POIAggregateTranscontinentalInfo | null
	induction: POIAggregateInductionMetrics
	diagnostics: RowAbductionDiagnostics | null
}

/**
 * Peer distribution baselines emitted once per aggregation response.
 */
export interface POIAggregatePeerSummary {
	peerCount: number
	per100kResidents: DistributionSummary
	parentCategoryShare: DistributionSummary
	mappedParentPer100kResidents: DistributionSummary
}

/**
 * Layer and source provenance metadata emitted with every aggregation response.
 */
export interface POIAggregateProvenance {
	rollupsLayerName: string
	rollupsLayerVersion: string
	source: string
	sourceVintage: string
	coverageBasis: CoverageBasis
	supportsExclusion: boolean
	occupiedCoverageCells: number
	poiMD5: string | null
	adminMD5: string | null
	polygonsMD5: string | null
	taxonomyVersion: string
}

/**
 * Complete epistemic POI aggregation result covering deduction, induction, and abduction.
 */
export interface POIAggregateResult {
	query: {
		requestedCategory: string
		resolvedCategoryID: string
		resolvedCategoryLabel: string
		parentCategoryID: string | null
		immediateParentCategoryID: string | null
		groupBy: POIAggregateGroupBy
		country: string | null
		grouping: string | null
		includeTranscontinental: boolean
		metric: POIAggregateMetric
		limit: number
	}
	provenance: POIAggregateProvenance
	regionClaim: RegionClaim
	scopeSummary: {
		totalPlacesInScope: number
		evaluatedPlaces: number
		zeroCategoryHitPlaces: number
		missingPopulationPlaces: number
		populationConflictPlaces: number
		bboxFallbackPlaces: number
		transcontinentalIncluded: readonly string[]
		transcontinentalExcluded: readonly string[]
	}
	peerSummary: POIAggregatePeerSummary
	rows: readonly POIAggregateRow[]
	caveats: readonly string[]
}
