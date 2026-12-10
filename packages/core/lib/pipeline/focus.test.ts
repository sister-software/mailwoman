// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { DEFAULT_DOMINANT_MINIMUM_SHARE, deriveFocusHints, focusToBounds } from "#pipeline/focus"
import { runPipeline } from "#pipeline/runtime-pipeline"

describe("focus hint derivation", () => {
	test("defaults to hintPolicy none and derives no locale hint", () => {
		const result = deriveFocusHints({ bbox: [-0.6, 51, 0.4, 52] }, [{ country: "GB", boxCoverageShare: 1 }])

		expect(result).toEqual({ localeHint: null, candidateHints: [], policy: "none" })
	})

	test("applies dominant policy only when top country meets dominantMinimumShare", () => {
		expect(DEFAULT_DOMINANT_MINIMUM_SHARE).toBe(0.8)

		const clearWinner = deriveFocusHints({ bbox: [-0.6, 51, 0.4, 52], hintPolicy: "dominant" }, [
			{ country: "GB", boxCoverageShare: 0.92 },
			{ country: "FR", boxCoverageShare: 0.08 },
		])

		expect(clearWinner).toEqual({ localeHint: "GB", candidateHints: ["GB"], policy: "dominant" })

		const splitBorder = deriveFocusHints(
			{ bbox: [7.45, 47.48, 7.72, 47.64], hintPolicy: "dominant", dominantMinimumShare: 0.8 },
			[
				{ country: "CH", boxCoverageShare: 0.45 },
				{ country: "DE", boxCoverageShare: 0.35 },
				{ country: "FR", boxCoverageShare: 0.2 },
			]
		)

		expect(splitBorder).toEqual({ localeHint: null, candidateHints: [], policy: "dominant" })
	})

	test("returns all ranked countries under policy each and preserves explicit localeHint", () => {
		const border = deriveFocusHints({ point: { lat: 47.56, lon: 7.59 }, hintPolicy: "each" }, [
			{ country: "DE", boxCoverageShare: 0.35 },
			{ country: "CH", boxCoverageShare: 0.45 },
			{ country: "FR", boxCoverageShare: 0.2 },
		])

		expect(border).toEqual({ localeHint: "CH", candidateHints: ["CH", "DE", "FR"], policy: "each" })

		const explicit = deriveFocusHints(
			{ point: { lat: 47.56, lon: 7.59 }, hintPolicy: "dominant" },
			[{ country: "CH", boxCoverageShare: 1 }],
			"GB"
		)

		expect(explicit.localeHint).toBe("GB")
	})

	test("focusToBounds converts point and bbox focuses", () => {
		expect(focusToBounds({ point: { lat: 51.5, lon: -0.1 } })).toEqual([-0.1, 51.5, -0.1, 51.5])
		expect(focusToBounds({ bbox: [-1, 51, 1, 52] })).toEqual([-1, 51, 1, 52])
	})

	test("runPipeline forwards focus-derived localeHint only when hintPolicy is opted in", async () => {
		const seenHints: Array<string | undefined> = []

		const classifier = {
			async parse(text: string, opts?: { localeHint?: string }) {
				seenHints.push(opts?.localeHint)

				return { raw: text, roots: [] }
			},
		}

		const stages = {
			classifier,
			resolveFocusCountries: () => [{ country: "GB", boxCoverageShare: 1 }],
		}

		await runPipeline("10 Downing Street", stages, {
			focus: { bbox: [-0.6, 51, 0.4, 52] },
		})

		await runPipeline("10 Downing Street", stages, {
			focus: { bbox: [-0.6, 51, 0.4, 52], hintPolicy: "dominant" },
		})

		expect(seenHints).toEqual([undefined, "GB"])
	})
})
