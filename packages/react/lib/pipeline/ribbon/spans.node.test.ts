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
	test("staggers colliding captions across two rows without overlap or crossing leader ticks", () => {
		const placed = placeRibbonCaptions(
			[
				{
					key: "house",
					tag: "house_number",
					labelWidth: 86,
					fragments: [{ left: 12, right: 44, top: 20, bottom: 42, width: 32, height: 22 }],
				},
				{
					key: "street",
					tag: "street",
					labelWidth: 43,
					fragments: [{ left: 55, right: 87, top: 20, bottom: 42, width: 32, height: 22 }],
				},
				{
					key: "suffix",
					tag: "street_suffix",
					labelWidth: 94,
					fragments: [{ left: 98, right: 130, top: 20, bottom: 42, width: 32, height: 22 }],
				},
				{
					key: "locality",
					tag: "locality",
					labelWidth: 58,
					fragments: [{ left: 152, right: 238, top: 20, bottom: 42, width: 86, height: 22 }],
				},
				{
					key: "region",
					tag: "region",
					labelWidth: 43,
					fragments: [{ left: 260, right: 282, top: 20, bottom: 42, width: 22, height: 22 }],
				},
				{
					key: "postcode",
					tag: "postcode",
					labelWidth: 58,
					fragments: [{ left: 293, right: 347, top: 20, bottom: 42, width: 54, height: 22 }],
				},
			],
			{ frameLeft: 0, frameTop: 0, frameWidth: 720, frameHeight: 110 },
			12
		)

		expect(placed.map((entry) => entry.tag)).toEqual([
			"house_number",
			"street",
			"street_suffix",
			"locality",
			"region",
			"postcode",
		])

		const row0 = placed.filter((entry) => entry.row === 0)
		const row1 = placed.filter((entry) => entry.row === 1)

		expect(row0.length).toBeGreaterThan(0)
		expect(row1.length).toBeGreaterThan(0)

		for (const entry of placed) {
			expect(entry.anchorX).toBeGreaterThanOrEqual(entry.left)
			expect(entry.anchorX).toBeLessThanOrEqual(entry.left + entry.width)
		}

		// Lower-row leader ticks stay clear of upper-row captions.
		for (const lower of row1) {
			expect(lower.tickHeight).toBeGreaterThan(0)

			for (const upper of row0) {
				const crossesUpper = lower.anchorX >= upper.left && lower.anchorX <= upper.left + upper.width
				expect(crossesUpper).toBe(false)
			}
		}
	})

	test("staggers five contiguous CJK spans into two collision-free rows", () => {
		const placed = placeRibbonCaptions(
			[
				{
					key: "prefecture",
					tag: "prefecture",
					labelWidth: 72,
					fragments: [{ left: 12, right: 66, top: 20, bottom: 42, width: 54, height: 22 }],
				},
				{
					key: "municipality",
					tag: "municipality",
					labelWidth: 86,
					fragments: [{ left: 66, right: 138, top: 20, bottom: 42, width: 72, height: 22 }],
				},
				{
					key: "district",
					tag: "district",
					labelWidth: 58,
					fragments: [{ left: 138, right: 192, top: 20, bottom: 42, width: 54, height: 22 }],
				},
				{
					key: "block",
					tag: "block",
					labelWidth: 36,
					fragments: [{ left: 192, right: 239, top: 20, bottom: 42, width: 47, height: 22 }],
				},
				{
					key: "house",
					tag: "house_number",
					labelWidth: 86,
					fragments: [{ left: 239, right: 271, top: 20, bottom: 42, width: 32, height: 22 }],
				},
			],
			{ frameLeft: 0, frameTop: 0, frameWidth: 720, frameHeight: 110 },
			12
		)

		expect(placed.map((entry) => entry.tag)).toEqual([
			"prefecture",
			"municipality",
			"district",
			"block",
			"house_number",
		])
	})

	test("places a wrapped span's caption once on its widest fragment", () => {
		const placed = placeRibbonCaptions(
			[
				{
					key: "wrapped",
					tag: "locality",
					labelWidth: 56,
					fragments: [
						{ left: 260, right: 320, top: 20, bottom: 42, width: 60, height: 22 },
						{ left: 12, right: 132, top: 80, bottom: 102, width: 120, height: 22 },
					],
				},
			],
			{ frameLeft: 0, frameTop: 0, frameWidth: 340, frameHeight: 160 },
			12
		)

		expect(placed).toHaveLength(1)
		expect(placed[0]?.top).toBe(110)
		expect(placed[0]?.left).toBe(44)
		expect(placed[0]?.row).toBe(0)
	})
})
