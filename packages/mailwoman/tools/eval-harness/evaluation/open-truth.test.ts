// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { repoRootPath } from "@mailwoman/core/paths"
import { JSONSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import {
	renderOpenTruthMarkdown,
	scoreOpenTruth,
	type OpenTruthResultRow,
} from "#tools/eval-harness/evaluation/open-truth"

describe("scoreOpenTruth", () => {
	it("reproduces the committed August 2026 three-arm counts and bootstrap bounds", async () => {
		const path = repoRootPath("docs", "static", "benchmarks", "open-truth-results.jsonl")
		const rows = await JSONSpliterator.fromAsync<OpenTruthResultRow>(path).toArray()
		const report = scoreOpenTruth(rows)

		expect(rows).toHaveLength(297)

		const mailwoman = report.pooled.find((row) => row.arm === "mailwoman")
		const pelias = report.pooled.find((row) => row.arm === "pelias")
		const photon = report.pooled.find((row) => row.arm === "photon")

		expect(mailwoman).toEqual({
			arm: "mailwoman",
			n: 297,
			within1km: 258,
			within5km: 286,
			within25km: 295,
			noResult: 1,
		})

		expect(pelias).toEqual({
			arm: "pelias",
			n: 297,
			within1km: 273,
			within5km: 275,
			within25km: 281,
			noResult: 0,
		})

		expect(photon).toEqual({
			arm: "photon",
			n: 297,
			within1km: 255,
			within5km: 273,
			within25km: 276,
			noResult: 20,
		})

		const pooled1km = report.bootstrap.find((row) => row.group === "pooled" && row.thresholdKm === 1)

		expect(pooled1km?.diffPP).toBeCloseTo(-5.05, 1)
		expect(pooled1km?.ciLowPP).toBeCloseTo(-9.8, 1)
		expect(pooled1km?.ciHighPP).toBeCloseTo(-0.7, 1)

		const markdown = renderOpenTruthMarkdown(report)

		expect(markdown).toContain("## Pooled over all published rows")
		expect(markdown).toContain("258/297 (86.9%)")
		expect(markdown).not.toContain("|,|")
	})
})
