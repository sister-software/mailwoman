// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { MaskProfileSnapshot } from "@mailwoman/core/pipeline"
import { describe, expect, it } from "vitest"

import { buildMaskProfileReport, formatMaskProfileReport } from "#tools/dev-tools/census/mask/profile/report"

const SAMPLE_SNAPSHOT: MaskProfileSnapshot = {
	version: 1,
	shapeGeneration: "legacy",
	maxMasks: 4096,
	maxTailHashes: 65_536,
	rows: 10,
	evictedRows: 2,
	evictedTotalMs: 5,
	histogramUpperBoundsMs: [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096],
	entries: [
		{
			mask: "99 A+ , 99999 A+",
			rows: 7,
			totalMs: 28,
			stages: {
				normalize: { sumMs: 0.7, maxMs: 0.2 },
				"token-classify": { sumMs: 21, maxMs: 4 },
				resolve: { sumMs: 6.3, maxMs: 1.5 },
			},
			histogram: [0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
			labelSequences: [
				{ sequence: "house_number street postcode locality", rows: 6 },
				{ sequence: "house_number street locality", rows: 1 },
			],
			otherLabelSequenceRows: 0,
			tailRepeats: 5,
			tailHashes: ["100", "200"],
		},
		{
			mask: "9999 A+ , A+ , A+ 99999",
			rows: 3,
			totalMs: 72,
			stages: {
				normalize: { sumMs: 0.3, maxMs: 0.1 },
				"token-classify": { sumMs: 12, maxMs: 5 },
				resolve: { sumMs: 59.7, maxMs: 25 },
			},
			histogram: [0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0],
			labelSequences: [{ sequence: "house_number street locality region postcode", rows: 2 }],
			otherLabelSequenceRows: 1,
			tailRepeats: 2,
			tailHashes: ["300"],
		},
	],
}

describe("mask-profile-report", () => {
	it("orders masks by descending time share and computes row share against rows + evictedRows", () => {
		const report = buildMaskProfileReport(SAMPLE_SNAPSHOT)

		expect(report.totalRows).toBe(12)
		expect(report.retainedRows).toBe(10)
		expect(report.evictedRows).toBe(2)
		expect(report.allMasksTotalMs).toBe(100)
		expect(report.overallTailRepetition).toEqual({ repeats: 7, rows: 10, share: 0.7 })

		// The 3-row mask spent 72% of total time, so it sorts ahead of the 7-row mask (28% of time).
		expect(report.masks[0]?.mask).toBe("9999 A+ , A+ , A+ 99999")
		expect(report.masks[0]?.timeShare).toBeCloseTo(0.72, 6)
		expect(report.masks[0]?.rowShare).toBeCloseTo(3 / 12, 6)
		expect(report.masks[0]?.slowestStage.stage).toBe("resolve")
		expect(report.masks[0]?.slowestStage.sumMs).toBeCloseTo(59.7, 6)
		expect(report.masks[0]?.slowestStage.meanMs).toBeCloseTo(19.9, 6)
		expect(report.masks[0]?.slowestStage.maxMs).toBe(25)

		expect(report.masks[0]?.labelSpread).toEqual({
			topSequence: "house_number street locality region postcode",
			topRows: 2,
			rows: 3,
			topShare: 2 / 3,
			distinctRetained: 1,
			hasOverflow: true,
			otherRows: 1,
		})

		expect(report.masks[0]?.tailRepeats).toBe(2)
		expect(report.masks[0]?.tailRepeatShare).toBeCloseTo(2 / 3, 6)

		expect(report.masks[1]?.mask).toBe("99 A+ , 99999 A+")
		expect(report.masks[1]?.timeShare).toBeCloseTo(0.28, 6)
		expect(report.masks[1]?.rowShare).toBeCloseTo(7 / 12, 6)
		expect(report.masks[1]?.slowestStage.stage).toBe("token-classify")

		// Cumulative row share ranks by row count (7 rows first, then 7+3=10 out of 12 total).
		expect(report.cumulativeRowShares).toEqual([
			{ topK: 1, masksCounted: 1, rows: 7, totalRows: 12, share: 7 / 12 },
			{ topK: 10, masksCounted: 2, rows: 10, totalRows: 12, share: 10 / 12 },
			{ topK: 100, masksCounted: 2, rows: 10, totalRows: 12, share: 10 / 12 },
			{ topK: 1000, masksCounted: 2, rows: 10, totalRows: 12, share: 10 / 12 },
		])
	})

	it("formats markdown tables with numerators, denominators, and slowest stage means", () => {
		const report = buildMaskProfileReport(SAMPLE_SNAPSHOT)
		const text = formatMaskProfileReport(report)

		expect(text).toContain("Recorded 12 rows (10 retained across 2 masks, 2 evicted).")
		expect(text).toContain("Overall administrative-tail repetition: 7 / 10 (70.0%).")
		expect(text).toContain("resolve (19.90 ms)")
		expect(text).toContain("token-classify (3.00 ms)")
		expect(text).toContain("7 / 12")
		expect(text).toContain("10 / 12")
		expect(text).toContain("1+")
	})
})
