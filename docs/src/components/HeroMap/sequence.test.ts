// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { buildRibbonSegments, typingStepDurationMs } from "./sequence.ts"
import { TourStops } from "./tour.ts"

describe("buildRibbonSegments", () => {
	it("reconstructs every tour stop address verbatim from alternating gaps and tagged spans", () => {
		for (const stop of TourStops) {
			const segments = buildRibbonSegments(stop.query, stop.spans)
			const reconstructed = segments.map((segment) => segment.text).join("")

			expect(reconstructed).toBe(stop.query)

			const tagged = segments.filter((segment) => segment.kind === "span")
			expect(tagged).toHaveLength(stop.spans.length)
			expect(tagged.map((segment) => segment.index)).toEqual(stop.spans.map((_, index) => index))
		}
	})

	it("preserves leading untagged symbols such as the Japanese postal mark", () => {
		const shibuya = TourStops.find((stop) => stop.lang === "ja")!
		const segments = buildRibbonSegments(shibuya.query, shibuya.spans)

		expect(segments[0]).toEqual({ kind: "gap", text: "〒" })
		expect(segments[1]).toMatchObject({ kind: "span", text: "150-0043", tag: "postcode", index: 0 })
	})
})

describe("typingStepDurationMs", () => {
	it("clamps per-character cadence across short CJK and long Latin addresses", () => {
		expect(typingStepDurationMs(15)).toBe(55)
		expect(typingStepDurationMs(31)).toBe(44)
		expect(typingStepDurationMs(60)).toBe(28)
	})
})
