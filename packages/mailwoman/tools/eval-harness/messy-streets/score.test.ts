// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { toGeohash } from "@mailwoman/spatial/coordinate/formats"
import { describe, expect, it } from "vitest"

import type { MessyStreetsGoldRow } from "#tools/eval-harness/messy-streets/dataset"
import {
	type MessyStreetsAnswerRow,
	renderMessyStreetsMarkdown,
	scoreMessyStreetsArm,
	summarizeRunPercentages,
} from "#tools/eval-harness/messy-streets/score"

describe("summarizeRunPercentages", () => {
	it("computes mean, unbiased sample SD (ddof=1), and 2*SEM matching upstream error_bars.py", () => {
		const stats = summarizeRunPercentages([80, 90, 80, 90, 80, 90, 80, 90, 80, 90])

		// Mean is 85, sample variance = (10 * 25) / 9 = 27.777..., sd = 5.2704627..., 2*SEM = 2 * sd / sqrt(10) = 3.3333...
		expect(stats.meanPct).toBeCloseTo(85, 6)
		expect(stats.sdPct).toBeCloseTo(Math.sqrt(250 / 9), 6)
		expect(stats.twoSEMPct).toBeCloseTo((2 * Math.sqrt(250 / 9)) / Math.sqrt(10), 6)
	})
})

describe("scoreMessyStreetsArm", () => {
	it("scores CRR, GH1, GH4, GH6, distances, and miss categories across runs", () => {
		const truthLat = 40.7651733
		const truthLon = -111.8860053
		const gh6 = toGeohash(truthLat, truthLon, 6)
		const gh4 = gh6.slice(0, 4)
		const gh1 = gh6.slice(0, 1)

		const rows: MessyStreetsGoldRow[] = []

		for (const resolution of [1, 4, 6] as const) {
			const target = resolution === 1 ? gh1 : resolution === 4 ? gh4 : gh6

			for (let run = 1; run <= 10; run += 1) {
				rows.push(
					{
						resolution,
						run,
						observation: 1,
						id: `${run}-1`,
						input: "165 East 200 South Salt Lake City UT 84111 USA",
						target,
						truthLat,
						truthLon,
						truthGeohash10: toGeohash(truthLat, truthLon, 10),
						country: "USA",
						source: "hq_10000",
					},
					{
						resolution,
						run,
						observation: 2,
						id: `${run}-2`,
						input: "Abstained Address",
						target,
						truthLat,
						truthLon,
						truthGeohash10: toGeohash(truthLat, truthLon, 10),
						country: "USA",
						source: "hq_10000",
					}
				)
			}
		}

		const answers = new Map<string, MessyStreetsAnswerRow>([
			[
				"165 East 200 South Salt Lake City UT 84111 USA",
				{
					input: "165 East 200 South Salt Lake City UT 84111 USA",
					lat: truthLat,
					lon: truthLon,
					resolutionTier: "address_point",
					coordinateSource: "us-nad",
					countryCode: "US",
					epistemicStatus: "designated",
					uncertaintyM: 15,
					latencyMs: 12.5,
				},
			],
			[
				"Abstained Address",
				{
					input: "Abstained Address",
					lat: null,
					lon: null,
					resolutionTier: null,
					coordinateSource: null,
					countryCode: null,
					epistemicStatus: "unresolved",
					uncertaintyM: null,
					latencyMs: 5,
				},
			],
		])

		const scored = scoreMessyStreetsArm("mailwoman-test", rows, answers)

		expect(scored.crr.meanPct).toBeCloseTo(50, 6)
		expect(scored.crr.twoSEMPct).toBeCloseTo(0, 6)
		expect(scored.gh1.meanPct).toBeCloseTo(50, 6)
		expect(scored.gh4.meanPct).toBeCloseTo(50, 6)
		expect(scored.gh6.meanPct).toBeCloseTo(50, 6)
		expect(scored.diagnostics.distinctInputs).toBe(2)
		expect(scored.diagnostics.answered).toBe(1)
		expect(scored.diagnostics.abstained).toBe(1)
		expect(scored.diagnostics.within100m).toBe(1)
		expect(scored.diagnostics.missCategories.abstain).toBe(1)

		const markdown = renderMessyStreetsMarkdown({
			provenance: {
				ranAt: "2026-12-18T00:00:00.000Z",
				gitHead: "abcdef1234567890",
				mailwomanVersion: "13.0.0",
				modelFile: "model.onnx",
				modelCard: "base@12.2.0",
				gazetteer: "candidate.db",
				upstreamRepo: "EdGaere/MessyStreets",
				upstreamCommit: "4a015b2da2bb4f155ccea19dfe3c47cf6c698bc0",
				goldSHA256: "0".repeat(64),
				workers: 4,
				armTiming: { "mailwoman-test": { wallMs: 1000, qps: 2 } },
			},
			arms: [scored],
			table4Reference: [
				{
					engine: "Nominatim API",
					crr: { mean: 68.2, twoSEM: 4.3 },
					gh1: { mean: 68.2, twoSEM: 4.3 },
					gh4: { mean: 66.6, twoSEM: 4.7 },
					gh6: { mean: 55.6, twoSEM: 3.6 },
					withheldFromPaper: false,
				},
			],
		})

		expect(markdown).toContain("**mailwoman-test**")
		expect(markdown).toContain("Nominatim API")
		expect(markdown).toContain("50.0 ± 0.0")
	})

	it("throws when any benchmark input is missing from the arm's answers", () => {
		const row: MessyStreetsGoldRow = {
			resolution: 6,
			run: 1,
			observation: 1,
			id: "1",
			input: "Missing Address",
			target: "u09tvw",
			truthLat: 48.8566,
			truthLon: 2.3522,
			truthGeohash10: "u09tvw0f6s",
			country: "FR",
			source: "hq_10000",
		}

		expect(() => scoreMessyStreetsArm("mailwoman-test", [row], new Map())).toThrow(/missing an answer/)
	})
})
