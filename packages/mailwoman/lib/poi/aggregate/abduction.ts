// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Deterministic abductive hypothesis generator for anomalous POI aggregation rows.
 *
 *   Evaluates four competing explanations using {@link StatementKind} from `@mailwoman/evidence`
 *   when a place or country has zero category hits, low per-capita rate, missing population,
 *   bbox containment fallback, or wide rank divergence between per-capita and category share.
 */

import { CoverageBasis, StatementKind, supportsExclusion } from "@mailwoman/evidence"

import {
	AggregationHypothesisKind,
	type AggregationHypothesis,
	type AggregationStatement,
	type POIAggregatePeerSummary,
	type POIAggregateRow,
	type RowAbductionDiagnostics,
} from "#poi/aggregate/types"

/**
 * Minimum absolute rank difference between per-capita and category-share rankings
 * that triggers abductive rank-divergence diagnostics.
 */
const MIN_RANK_DIVERGENCE_POSITIONS = 3

/**
 * Minimum fraction of peer count by which per-capita and category-share ranks
 * must diverge when peer groups are small.
 */
const MIN_RANK_DIVERGENCE_FRACTION = 0.25

/**
 * Fraction of immediate-parent POIs outside the requested leaf category that
 * supports a taxonomy-granularity explanation.
 */
const BROAD_TAXONOMY_OVERFLOW_SHARE = 0.35

/**
 * Context required to evaluate abductive hypotheses for one aggregated row.
 */
export interface AbductionInput {
	row: Omit<POIAggregateRow, "diagnostics">
	categoryID: string
	peerSummary: POIAggregatePeerSummary
	sourceName: string
	sourceVintage: string
}

function makeStatement(kind: StatementKind, text: string, sources: readonly string[] = []): AggregationStatement {
	return { kind, text, sources }
}

function detectTriggers(input: AbductionInput): string[] {
	const { row, peerSummary } = input
	const triggers: string[] = []

	if (row.poiCount === 0) {
		triggers.push("zero_category_hits")
	}

	if (
		row.per100kResidents != null &&
		peerSummary.per100kResidents.q1 != null &&
		row.per100kResidents < peerSummary.per100kResidents.q1
	) {
		triggers.push("low_per_capita_rate")
	}

	const divergenceThreshold = Math.max(
		MIN_RANK_DIVERGENCE_POSITIONS,
		Math.ceil(peerSummary.peerCount * MIN_RANK_DIVERGENCE_FRACTION)
	)

	if (row.induction.rankDivergence != null && row.induction.rankDivergence >= divergenceThreshold) {
		triggers.push("per_capita_vs_category_share_rank_divergence")
	}

	if (row.population.status === "absent") {
		triggers.push("missing_population_denominator")
	}

	if (row.population.conflictCount > 0) {
		triggers.push("population_source_conflict")
	}

	if (row.containmentBasis === "bbox") {
		triggers.push("bbox_containment_fallback")
	}

	return triggers
}

function buildLowerDensityHypothesis(input: AbductionInput, sourceRef: string): AggregationHypothesis {
	const { row, categoryID, peerSummary } = input
	const supporting: AggregationStatement[] = []
	const conflicting: AggregationStatement[] = []

	const share = row.induction.parentCategoryShare
	const shareQ1 = peerSummary.parentCategoryShare.q1
	const shareMedian = peerSummary.parentCategoryShare.median
	const mappedParent = row.induction.mappedParentPer100kResidents
	const mappedQ1 = peerSummary.mappedParentPer100kResidents.q1

	if (share != null && shareQ1 != null && share < shareQ1) {
		supporting.push(
			makeStatement(
				StatementKind.Estimate,
				`Category share (${(share * 100).toFixed(2)}%) falls below the peer Q1 threshold (${(shareQ1 * 100).toFixed(2)}%).`,
				[sourceRef]
			)
		)
	}

	if (mappedParent != null && mappedQ1 != null && mappedParent >= mappedQ1) {
		supporting.push(
			makeStatement(
				StatementKind.Estimate,
				`Mapped parent-category density (${mappedParent} per 100k residents) meets or exceeds peer Q1 (${mappedQ1} per 100k), indicating baseline mapping is present.`,
				[sourceRef]
			)
		)
	}

	if (share != null && shareMedian != null && share >= shareMedian) {
		conflicting.push(
			makeStatement(
				StatementKind.Estimate,
				`Category share (${(share * 100).toFixed(2)}%) meets or exceeds the peer median (${(shareMedian * 100).toFixed(2)}%).`,
				[sourceRef]
			)
		)
	}

	return {
		kind: AggregationHypothesisKind.LowerLocalDensity,
		hypothesis: makeStatement(
			StatementKind.Hypothesis,
			`${row.name} may have genuinely fewer physical ${categoryID} venues per resident than peer units.`
		),
		supporting,
		conflicting,
		missing: [`an independent local business or food-service registry census for ${row.name}`],
		discriminatingCheck: `Compare ${row.name}'s ${categoryID} count and share against an independent national or municipal business registry.`,
	}
}

function buildSparseCoverageHypothesis(input: AbductionInput, sourceRef: string): AggregationHypothesis {
	const { row, peerSummary } = input
	const supporting: AggregationStatement[] = []
	const conflicting: AggregationStatement[] = []

	const mappedParent = row.induction.mappedParentPer100kResidents
	const mappedQ1 = peerSummary.mappedParentPer100kResidents.q1
	const mappedMedian = peerSummary.mappedParentPer100kResidents.median

	if (row.allPOICount === 0 || row.occupiedH3R6Cells === 0) {
		supporting.push(
			makeStatement(
				StatementKind.Fact,
				`${row.name} has ${row.allPOICount} total mapped POIs across ${row.occupiedH3R6Cells} occupied res-6 H3 cells.`,
				[sourceRef]
			)
		)
	}

	if (mappedParent != null && mappedQ1 != null && mappedParent < mappedQ1) {
		supporting.push(
			makeStatement(
				StatementKind.Estimate,
				`Mapped parent-category density (${mappedParent} per 100k residents) falls below peer Q1 (${mappedQ1} per 100k), indicating sparse Overture recall.`,
				[sourceRef]
			)
		)
	}

	if (
		row.induction.perCapitaRank != null &&
		row.induction.categoryShareRank != null &&
		row.induction.categoryShareRank < row.induction.perCapitaRank
	) {
		supporting.push(
			makeStatement(
				StatementKind.Deduction,
				`Category-share rank (#${row.induction.categoryShareRank}) outperforms per-capita rank (#${row.induction.perCapitaRank}), consistent with under-mapping of all venues in ${row.name}.`,
				[sourceRef]
			)
		)
	}

	if (mappedParent != null && mappedMedian != null && mappedParent >= mappedMedian) {
		conflicting.push(
			makeStatement(
				StatementKind.Estimate,
				`Mapped parent-category density (${mappedParent} per 100k residents) meets or exceeds the peer median (${mappedMedian} per 100k).`,
				[sourceRef]
			)
		)
	}

	return {
		kind: AggregationHypothesisKind.SparseSourceCoverage,
		hypothesis: makeStatement(
			StatementKind.Hypothesis,
			`Overture Places may have lower overall mapping recall in ${row.name} than in higher-ranked peers.`
		),
		supporting,
		conflicting,
		missing: [
			`a surveyed completeness measurement upgrading coverage_basis from "${row.coverageBasis}" to "surveyed" in ${row.name}`,
		],
		discriminatingCheck: `Audit sample res-6 H3 cells in ${row.name} against an independent street or business directory to measure source recall.`,
	}
}

function buildTaxonomyGranularityHypothesis(input: AbductionInput, sourceRef: string): AggregationHypothesis {
	const { row, categoryID } = input
	const supporting: AggregationStatement[] = []
	const conflicting: AggregationStatement[] = []

	const immID = row.induction.immediateParentCategoryID
	const immCount = row.induction.immediateParentPOICount
	const parentID = row.induction.parentCategoryID
	const parentCount = row.induction.parentCategoryPOICount

	if (immID && immCount != null) {
		const overflow = Math.max(0, immCount - row.poiCount)
		const overflowShare = immCount > 0 ? overflow / immCount : 0

		if (overflow > 0 && (row.poiCount === 0 || overflowShare >= BROAD_TAXONOMY_OVERFLOW_SHARE)) {
			supporting.push(
				makeStatement(
					StatementKind.Fact,
					`${row.name} holds ${immCount} mapped ${immID} venues (${overflow} outside ${categoryID}), alongside ${parentCount} ${parentID ?? "parent"} venues.`,
					[sourceRef]
				)
			)
		} else if (immCount === row.poiCount && immCount > 0) {
			conflicting.push(
				makeStatement(
					StatementKind.Fact,
					`All ${immCount} mapped ${immID} venues in ${row.name} already resolve to ${categoryID}.`,
					[sourceRef]
				)
			)
		}
	} else if (row.poiCount === 0 && parentID && parentCount > 0) {
		supporting.push(
			makeStatement(
				StatementKind.Fact,
				`${row.name} holds ${parentCount} mapped ${parentID} venues despite 0 rows tagged ${categoryID}.`,
				[sourceRef]
			)
		)
	}

	return {
		kind: AggregationHypothesisKind.TaxonomyGranularity,
		hypothesis: makeStatement(
			StatementKind.Hypothesis,
			`Venues in ${row.name} may be tagged under broader parent categories (${immID ?? parentID ?? "parent"}) rather than ${categoryID}.`
		),
		supporting,
		conflicting,
		missing: [`manual category-label audit of ${immID ?? parentID ?? "parent"} rows in ${row.name}`],
		discriminatingCheck: `Sample ${immID ?? parentID ?? "parent"} rows inside ${row.name} in poi.db to measure leaf-category specificity.`,
	}
}

function buildBoundaryMismatchHypothesis(input: AbductionInput, sourceRef: string): AggregationHypothesis {
	const { row } = input
	const supporting: AggregationStatement[] = []
	const conflicting: AggregationStatement[] = []

	if (row.containmentBasis === "bbox") {
		supporting.push(
			makeStatement(
				StatementKind.Fact,
				`${row.name} fell back to bounding-box containment because no polygon row existed in the WOF polygon sidecar.`,
				[sourceRef]
			)
		)
	}

	if (row.population.status === "absent") {
		supporting.push(
			makeStatement(
				StatementKind.Fact,
				`Canonical population is absent for ${row.name} (${row.population.absenceReason ?? "no_record"}).`,
				["admin-global-priority.db"]
			)
		)
	}

	if (row.population.conflictCount > 0) {
		supporting.push(
			makeStatement(
				StatementKind.Fact,
				`${row.population.conflictCount} alternate source population record(s) disagreed with the canonical denominator for ${row.name}.`,
				["admin-global-priority.db"]
			)
		)
	}

	if (row.transcontinental?.transcontinental) {
		supporting.push(
			makeStatement(
				StatementKind.Fact,
				`${row.name} (${row.country}) is transcontinental across ${row.transcontinental.continents.join(", ")}, so country-wide totals include venues outside one continent.`,
				row.transcontinental.evidence
			)
		)
	}

	if (
		row.containmentBasis !== "bbox" &&
		row.population.status === "resolved" &&
		row.population.conflictCount === 0 &&
		!row.transcontinental?.transcontinental
	) {
		conflicting.push(
			makeStatement(
				StatementKind.Fact,
				`${row.name} used ${row.containmentBasis} containment with one unconflicted canonical population (${row.population.value?.toLocaleString("en-US")}).`,
				[sourceRef, "admin-global-priority.db"]
			)
		)
	}

	return {
		kind: AggregationHypothesisKind.BoundaryOrDenominatorMismatch,
		hypothesis: makeStatement(
			StatementKind.Hypothesis,
			`Administrative boundary definitions or population denominator scope may distort ${row.name}'s rate relative to peers.`
		),
		supporting,
		conflicting,
		missing: [`metro-area boundary alignment and census verification for ${row.name}`],
		discriminatingCheck: `Compare ${row.name}'s ${row.placetype} count against its enclosing region and verify its WOF population against national census tables.`,
	}
}

/**
 * Evaluates abductive diagnostics for one aggregation row.
 *
 * Returns `null` when no anomaly trigger fires on the row.
 */
export function buildAggregationDiagnostics(input: AbductionInput): RowAbductionDiagnostics | null {
	const triggers = detectTriggers(input)

	if (!triggers.length) return null

	const { row, categoryID, sourceName, sourceVintage } = input
	const sourceRef = `${sourceName}@${sourceVintage}`

	const facts: AggregationStatement[] = [
		makeStatement(
			StatementKind.Fact,
			`${row.name} records ${row.poiCount} observed ${categoryID} POIs out of ${row.allPOICount} total mapped POIs across ${row.occupiedH3R6Cells} occupied res-6 H3 cells.`,
			[sourceRef]
		),
	]

	const deductions: AggregationStatement[] = [
		makeStatement(
			StatementKind.Deduction,
			supportsExclusion({ basis: row.coverageBasis })
				? `Coverage basis "${row.coverageBasis}" licenses absence claims for surveyed cells.`
				: `Coverage basis "${row.coverageBasis}" (${CoverageBasis.SourcePresent}) records observed presence only and doesn't license exclusion or uniform-census comparisons.`,
			[sourceRef]
		),
	]

	const hypotheses: AggregationHypothesis[] = [
		buildLowerDensityHypothesis(input, sourceRef),
		buildSparseCoverageHypothesis(input, sourceRef),
		buildTaxonomyGranularityHypothesis(input, sourceRef),
		buildBoundaryMismatchHypothesis(input, sourceRef),
	]

	return { triggers, facts, deductions, hypotheses }
}
