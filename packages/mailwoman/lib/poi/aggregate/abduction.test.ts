// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CoverageBasis, EpistemicStatus, StatementKind } from "@mailwoman/evidence"
import { describe, expect, test } from "vitest"

import { buildAggregationDiagnostics } from "#poi/aggregate/abduction"
import { AggregationHypothesisKind, type POIAggregatePeerSummary, type POIAggregateRow } from "#poi/aggregate/types"

const PEER_SUMMARY: POIAggregatePeerSummary = {
	peerCount: 10,
	per100kResidents: { sampleSize: 10, min: 1, q1: 4, median: 8, q3: 12, iqr: 8, max: 20 },
	parentCategoryShare: { sampleSize: 10, min: 0.01, q1: 0.03, median: 0.06, q3: 0.1, iqr: 0.07, max: 0.18 },
	mappedParentPer100kResidents: { sampleSize: 10, min: 20, q1: 60, median: 120, q3: 180, iqr: 120, max: 300 },
}

function makeRow(overrides: Partial<Omit<POIAggregateRow, "diagnostics">> = {}): Omit<POIAggregateRow, "diagnostics"> {
	return {
		id: "PL",
		wofID: 85_633_723,
		name: "Poland",
		country: "PL",
		placetype: "country",
		poiCount: 120,
		poiCountStatus: EpistemicStatus.Observed,
		lowerBound: true,
		allPOICount: 45_000,
		occupiedH3R6Cells: 1800,
		coverageBasis: CoverageBasis.SourcePresent,
		containmentBasis: "country_partition",
		per100kResidents: 0.32,
		per100kStatus: EpistemicStatus.Derived,
		population: {
			status: "resolved",
			value: 37_500_000,
			epistemicStatus: EpistemicStatus.Observed,
			source: "wof",
			vintage: "2026-01-01",
			placeID: "wof:85633723",
			conflictCount: 1,
			absenceReason: null,
		},
		transcontinental: null,
		induction: {
			parentCategoryID: "restaurant",
			parentCategoryPOICount: 2000,
			immediateParentCategoryID: "asian_restaurant",
			immediateParentPOICount: 450,
			parentCategoryShare: 0.06,
			allPOIShare: 0.0027,
			mappedParentPer100kResidents: 5.33,
			perCapitaPercentile: 0.1,
			categorySharePercentile: 0.5,
			countRank: 8,
			perCapitaRank: 9,
			categoryShareRank: 4,
			rankDivergence: 5,
		},
		...overrides,
	}
}

describe("epistemic POI aggregation abduction", () => {
	test("emits four competing hypotheses with typed StatementKind when sparse coverage and taxonomy overflow trigger", () => {
		const diagnostics = buildAggregationDiagnostics({
			row: makeRow(),
			categoryID: "chinese_restaurant",
			peerSummary: PEER_SUMMARY,
			sourceName: "overture-places",
			sourceVintage: "2026-11-18",
		})

		expect(diagnostics).not.toBeNull()
		expect(diagnostics!.triggers).toContain("low_per_capita_rate")
		expect(diagnostics!.triggers).toContain("per_capita_vs_category_share_rank_divergence")
		expect(diagnostics!.triggers).toContain("population_source_conflict")

		expect(diagnostics!.facts[0]?.kind).toBe(StatementKind.Fact)
		expect(diagnostics!.deductions[0]?.kind).toBe(StatementKind.Deduction)

		expect(diagnostics!.hypotheses.map((h) => h.kind)).toEqual([
			AggregationHypothesisKind.LowerLocalDensity,
			AggregationHypothesisKind.SparseSourceCoverage,
			AggregationHypothesisKind.TaxonomyGranularity,
			AggregationHypothesisKind.BoundaryOrDenominatorMismatch,
		])

		const sparse = diagnostics!.hypotheses.find((h) => h.kind === AggregationHypothesisKind.SparseSourceCoverage)!
		expect(sparse.supporting.length).toBeGreaterThanOrEqual(2)

		const taxonomy = diagnostics!.hypotheses.find((h) => h.kind === AggregationHypothesisKind.TaxonomyGranularity)!
		expect(taxonomy.supporting).toHaveLength(1)

		const boundary = diagnostics!.hypotheses.find(
			(h) => h.kind === AggregationHypothesisKind.BoundaryOrDenominatorMismatch
		)!

		expect(boundary.supporting).toHaveLength(1)
	})

	test("returns null when a place has no anomaly trigger", () => {
		const diagnostics = buildAggregationDiagnostics({
			row: makeRow({
				id: "GB",
				name: "United Kingdom",
				country: "GB",
				poiCount: 8000,
				per100kResidents: 12,
				population: {
					status: "resolved",
					value: 67_000_000,
					epistemicStatus: EpistemicStatus.Observed,
					source: "wof",
					vintage: "2026-01-01",
					placeID: "wof:85633159",
					conflictCount: 0,
					absenceReason: null,
				},
				induction: {
					parentCategoryID: "restaurant",
					parentCategoryPOICount: 80_000,
					immediateParentCategoryID: "asian_restaurant",
					immediateParentPOICount: 9000,
					parentCategoryShare: 0.1,
					allPOIShare: 0.01,
					mappedParentPer100kResidents: 119.4,
					perCapitaPercentile: 0.8,
					categorySharePercentile: 0.8,
					countRank: 1,
					perCapitaRank: 2,
					categoryShareRank: 2,
					rankDivergence: 0,
				},
			}),
			categoryID: "chinese_restaurant",
			peerSummary: PEER_SUMMARY,
			sourceName: "overture-places",
			sourceVintage: "2026-11-18",
		})

		expect(diagnostics).toBeNull()
	})
})
