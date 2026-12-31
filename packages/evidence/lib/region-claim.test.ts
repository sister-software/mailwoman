// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	buildRegionClaim,
	classifyNegativeOutcome,
	CoverageBasis,
	NegativeOutcomeKind,
	RegionClaimSchema,
	RegionClaimUnit,
	RegionExclusionKind,
} from "#index"

describe("buildRegionClaim", () => {
	it("computes coverageFraction and plausibleFraction separately on a weakly covered region", () => {
		const claim = buildRegionClaim({
			unit: RegionClaimUnit.KM2,
			domain: "city-example",
			domainBasis: "WOF locality boundary",
			evaluated: "surveyed-cells",
			evaluatedBasis: CoverageBasis.Surveyed,
			excluded: [
				{
					region: "harbor-water",
					kind: RegionExclusionKind.PhysicalConstraint,
					reason: "open water",
					source: "hydrography",
					basis: null,
					area: 7,
				},
				{
					region: "surveyed-empty-core",
					kind: RegionExclusionKind.LayerAbsence,
					reason: "zero observed records in surveyed cells",
					source: "uprn.db",
					basis: CoverageBasis.Designated,
					area: 10,
				},
			],
			remaining: "residual-city-cells",
			scopeArea: 100,
			evaluatedArea: 42,
		})

		expect(claim.excludedArea).toBe(17)
		expect(claim.remainingArea).toBe(25)
		expect(claim.coverageFraction).toBeCloseTo(0.42, 6)
		expect(claim.plausibleFraction).toBeCloseTo(25 / 42, 6)
		expect(RegionClaimSchema.parse(claim)).toEqual(claim)
	})

	it("returns null plausibleFraction when evaluatedArea is zero", () => {
		const claim = buildRegionClaim({
			unit: RegionClaimUnit.KM2,
			domain: "unmapped-region",
			domainBasis: "WOF region boundary",
			evaluated: "none",
			evaluatedBasis: CoverageBasis.SourcePresent,
			excluded: [],
			remaining: "none",
			scopeArea: 120,
			evaluatedArea: 0,
		})

		expect(claim.coverageFraction).toBe(0)
		expect(claim.plausibleFraction).toBeNull()
	})

	it("refuses a layer_absence exclusion backed by source_present coverage", () => {
		expect(() =>
			buildRegionClaim({
				unit: RegionClaimUnit.KM2,
				domain: "london",
				domainBasis: "WOF locality",
				evaluated: "poi-cells",
				evaluatedBasis: CoverageBasis.SourcePresent,
				excluded: [
					{
						region: "empty-cell",
						kind: RegionExclusionKind.LayerAbsence,
						reason: "no rows in poi.db",
						source: "overture-places",
						basis: CoverageBasis.SourcePresent,
						area: 5,
					},
				],
				remaining: "rest",
				scopeArea: 100,
				evaluatedArea: 100,
			})
		).toThrow(/designated or surveyed/i)
	})

	it("validates denominator arithmetic across the four-rung closed-region ladder", () => {
		const rungs = [
			{ name: "Vatican City", scopeArea: 0.49, evaluatedArea: 0.49, excludedArea: 0.12 },
			{ name: "Luxembourg", scopeArea: 2586, evaluatedArea: 2200, excludedArea: 400 },
			{ name: "Hawaii", scopeArea: 28_300, evaluatedArea: 24_000, excludedArea: 12_000 },
			{ name: "Iceland", scopeArea: 103_000, evaluatedArea: 30_000, excludedArea: 22_000 },
		]

		for (const rung of rungs) {
			const claim = buildRegionClaim({
				unit: RegionClaimUnit.KM2,
				domain: rung.name,
				domainBasis: "closed geographic region",
				evaluated: `${rung.name}-evaluated`,
				evaluatedBasis: CoverageBasis.Surveyed,
				excluded: [
					{
						region: `${rung.name}-excluded`,
						kind: RegionExclusionKind.PhysicalConstraint,
						reason: "uninhabited interior or water",
						source: "terrain",
						basis: null,
						area: rung.excludedArea,
					},
				],
				remaining: `${rung.name}-remaining`,
				scopeArea: rung.scopeArea,
				evaluatedArea: rung.evaluatedArea,
			})

			expect(claim.coverageFraction).toBeCloseTo(rung.evaluatedArea / rung.scopeArea, 6)
			expect(claim.plausibleFraction).toBeCloseTo((rung.evaluatedArea - rung.excludedArea) / rung.evaluatedArea, 6)
		}
	})

	it("supports discrete multi-place aggregation domains with source_present coverage", () => {
		const claim = buildRegionClaim({
			unit: RegionClaimUnit.Places,
			domain: "grouping:europe",
			domainBasis: "Wikidata P30 continent grouping",
			evaluated: "europe-countries-with-rollups-and-population",
			evaluatedBasis: CoverageBasis.SourcePresent,
			excluded: [],
			remaining: "europe-countries-with-rollups-and-population",
			scopeArea: 44,
			evaluatedArea: 41,
		})

		expect(claim.unit).toBe("places")
		expect(claim.coverageFraction).toBeCloseTo(41 / 44, 6)
		expect(claim.plausibleFraction).toBe(1)
	})

	it("rejects out-of-range areas", () => {
		expect(() =>
			buildRegionClaim({
				unit: RegionClaimUnit.KM2,
				domain: "bad",
				domainBasis: "test",
				evaluated: "bad",
				evaluatedBasis: CoverageBasis.Surveyed,
				excluded: [],
				remaining: "bad",
				scopeArea: 0,
				evaluatedArea: 0,
			})
		).toThrow(/scopeArea/)

		expect(() =>
			buildRegionClaim({
				unit: RegionClaimUnit.KM2,
				domain: "bad",
				domainBasis: "test",
				evaluated: "bad",
				evaluatedBasis: CoverageBasis.Surveyed,
				excluded: [],
				remaining: "bad",
				scopeArea: 10,
				evaluatedArea: 12,
			})
		).toThrow(/evaluatedArea/)

		expect(() =>
			buildRegionClaim({
				unit: RegionClaimUnit.KM2,
				domain: "bad",
				domainBasis: "test",
				evaluated: "bad",
				evaluatedBasis: CoverageBasis.Surveyed,
				excluded: [],
				remaining: "bad",
				scopeArea: 10,
				evaluatedArea: 8,
				excludedArea: 9,
			})
		).toThrow(/excludedArea/)
	})
})

describe("classifyNegativeOutcome", () => {
	it("distinguishes refusal, searched_miss, and inferential_miss", () => {
		expect(classifyNegativeOutcome({ hasSearchScope: false })).toBe(NegativeOutcomeKind.Refusal)
		expect(classifyNegativeOutcome({ hasSearchScope: true })).toBe(NegativeOutcomeKind.SearchedMiss)

		const claim = buildRegionClaim({
			unit: RegionClaimUnit.KM2,
			domain: "iceland",
			domainBasis: "island boundary",
			evaluated: "iceland-surveyed",
			evaluatedBasis: CoverageBasis.Surveyed,
			excluded: [
				{
					region: "glaciers",
					kind: RegionExclusionKind.PhysicalConstraint,
					reason: "glacier cover",
					source: "landcover",
					basis: null,
					area: 11_000,
				},
			],
			remaining: "iceland-habitable",
			scopeArea: 103_000,
			evaluatedArea: 30_000,
		})

		expect(classifyNegativeOutcome({ hasSearchScope: true, claim })).toBe(NegativeOutcomeKind.InferentialMiss)
	})
})
