// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { summarizeClarityComparison, summarizeLadderComparison } from "#dev-mcp/compare/degradation"

describe("summarizeLadderComparison", () => {
	it("computes firstHitChars, firstHitFraction, full hits, and churn per arm", () => {
		const summary = summarizeLadderComparison([
			{ id: "us-1@2", input: "12", hitA: false, hitB: true },
			{ id: "us-1@5", input: "123 M", hitA: true, hitB: false },
			{ id: "us-1@10", input: "123 Main S", hitA: true, hitB: true },
		])

		expect(summary.a).toEqual({
			families: 1,
			ever_hit: 1,
			full_hit: 1,
			first_hit_chars_median: 5,
			first_hit_fraction_median: 0.5,
			churn_families: 0,
		})

		expect(summary.b).toEqual({
			families: 1,
			ever_hit: 1,
			full_hit: 1,
			first_hit_chars_median: 2,
			first_hit_fraction_median: 0.2,
			churn_families: 1,
		})
	})
})

describe("summarizeClarityComparison", () => {
	it("computes holdsDownTo histograms and per-level hit counts", () => {
		const summary = summarizeClarityComparison([
			{ id: "fr-1#full", level: "full", hitA: true, hitB: true },
			{ id: "fr-1#no_postcode", level: "no_postcode", hitA: true, hitB: true },
			{ id: "fr-1#street_locality", level: "street_locality", hitA: false, hitB: true },
			{ id: "fr-2#full", level: "full", hitA: false, hitB: true },
			{ id: "fr-2#locality_only", level: "locality_only", hitA: true, hitB: true },
		])

		expect(summary.families).toBe(2)
		expect(summary.holds_down_to_a).toEqual({ no_postcode: 1, none: 1 })
		expect(summary.holds_down_to_b).toEqual({ street_locality: 1, locality_only: 1 })
		expect(summary.by_level["full"]).toEqual({ n: 2, hit_a: 1, hit_b: 2 })
		expect(summary.by_level["street_locality"]).toEqual({ n: 1, hit_a: 0, hit_b: 1 })
	})
})
