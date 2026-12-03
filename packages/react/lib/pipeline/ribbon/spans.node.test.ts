// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { mergeLineRects, placeRibbonCaptions, resolveRibbonSpans } from "#pipeline/ribbon/spans"

describe("resolveRibbonSpans", () => {
	test("applies the shortest-span rule for nested components and keeps gaps untagged", () => {
		const input = "350 5th Ave, New York, NY 10118"

		const segments = resolveRibbonSpans(input, [
			{ tag: "house_number", value: "350", confidence: 0.96, start: 0, end: 3 },
			{ tag: "street", value: "5th Ave", confidence: 0.97, start: 4, end: 11 },
			{ tag: "street_suffix", value: "Ave", confidence: 0.96, start: 8, end: 11 },
			{ tag: "locality", value: "New York", confidence: 0.62, start: 13, end: 21 },
			{ tag: "region", value: "NY", confidence: 0.35, start: 23, end: 25 },
			{ tag: "postcode", value: "10118", confidence: null, start: 26, end: 31 },
		])

		expect(
			segments.map((s) => ({
				tag: s.node.tag,
				text: s.text,
				start: s.start,
				end: s.end,
				tier: s.tier,
			}))
		).toEqual([
			{ tag: "house_number", text: "350", start: 0, end: 3, tier: "high" },
			{ tag: "street", text: "5th ", start: 4, end: 8, tier: "high" },
			{ tag: "street_suffix", text: "Ave", start: 8, end: 11, tier: "high" },
			{ tag: "locality", text: "New York", start: 13, end: 21, tier: "mid" },
			{ tag: "region", text: "NY", start: 23, end: 25, tier: "low" },
			{ tag: "postcode", text: "10118", start: 26, end: 31, tier: "neutral" },
		])
	})

	test("drops out-of-bounds or null-offset nodes", () => {
		const segments = resolveRibbonSpans("350 5th", [
			{ tag: "house_number", value: "350", confidence: 0.95, start: 0, end: 3 },
			{ tag: "street", value: "5th", confidence: 0.9, start: null, end: null },
			{ tag: "locality", value: "overflow", confidence: 0.9, start: 0, end: 99 },
		])

		expect(segments).toHaveLength(1)
		expect(segments[0]?.text).toBe("350")
	})
})

describe("mergeLineRects", () => {
	test("merges contiguous rects on the same visual line while keeping separate wrapped lines apart", () => {
		const merged = mergeLineRects([
			{ left: 10, right: 40, top: 20, bottom: 42, width: 30, height: 22 },
			{ left: 40, right: 72, top: 20, bottom: 42, width: 32, height: 22 },
			{ left: 10, right: 90, top: 64, bottom: 86, width: 80, height: 22 },
		])

		expect(merged).toEqual([
			{ left: 10, right: 72, top: 20, bottom: 42, width: 62, height: 22 },
			{ left: 10, right: 90, top: 64, bottom: 86, width: 80, height: 22 },
		])
	})
})

describe("placeRibbonCaptions", () => {
	test("centers a fitting caption on the widest wrapped fragment and omits narrow or overlapping labels", () => {
		const placed = placeRibbonCaptions(
			[
				{
					key: "short",
					tag: "street_suffix",
					labelWidth: 94,
					fragments: [{ left: 100, right: 132, top: 20, bottom: 42, width: 32, height: 22 }],
				},
				{
					key: "wrapped",
					tag: "locality",
					labelWidth: 56,
					fragments: [
						{ left: 260, right: 320, top: 20, bottom: 42, width: 60, height: 22 },
						{ left: 12, right: 132, top: 64, bottom: 86, width: 120, height: 22 },
					],
				},
			],
			{ frameLeft: 0, frameTop: 0, frameWidth: 340, frameHeight: 130 },
			12
		)

		expect(placed).toEqual([
			{
				key: "wrapped",
				tag: "locality",
				left: 44,
				top: 90,
				width: 56,
			},
		])
	})
})
