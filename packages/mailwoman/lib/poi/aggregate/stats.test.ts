// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	computeDistributionSummary,
	computePercentileRank,
	computeRankDivergence,
	computeRankMap,
	computeShare,
	ratePer100k,
} from "#poi/aggregate/stats"

describe("epistemic POI aggregation statistics", () => {
	test("computeDistributionSummary computes quartiles and IQR deterministically", () => {
		const summary = computeDistributionSummary([40, 10, 20, 30, 50])

		expect(summary).toEqual({
			sampleSize: 5,
			min: 10,
			q1: 20,
			median: 30,
			q3: 40,
			iqr: 20,
			max: 50,
		})

		expect(computeDistributionSummary([])).toEqual({
			sampleSize: 0,
			min: null,
			q1: null,
			median: null,
			q3: null,
			iqr: null,
			max: null,
		})
	})

	test("ratePer100k and computeShare return null on missing or zero denominators", () => {
		expect(ratePer100k(877, 8_982_000)).toBeCloseTo(9.764, 3)
		expect(ratePer100k(10, null)).toBeNull()
		expect(ratePer100k(10, 0)).toBeNull()

		expect(computeShare(100, 1000)).toBe(0.1)
		expect(computeShare(100, 0)).toBeNull()
	})

	test("computePercentileRank and computeRankMap handle ties and nulls", () => {
		expect(computePercentileRank(20, [10, 20, 20, 40])).toBe(0.5)
		expect(computePercentileRank(null, [10, 20])).toBeNull()

		const ranks = computeRankMap([
			{ id: "GB", value: 12.5 },
			{ id: "IE", value: 12.5 },
			{ id: "DE", value: 6.1 },
			{ id: "MC", value: null },
		])

		expect(ranks.get("GB")).toBe(1)
		expect(ranks.get("IE")).toBe(1)
		expect(ranks.get("DE")).toBe(3)
		expect(ranks.has("MC")).toBe(false)
		expect(computeRankDivergence(1, 5)).toBe(4)
		expect(computeRankDivergence(null, 5)).toBeNull()
	})
})
