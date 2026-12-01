// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { describe, expect, it } from "vitest"

import {
	boardArcKm,
	decodeAllSpans,
	decodeRuns,
	normalizeCentroidKey,
	projectUnitLabelsToCodePoints,
} from "#tools/eval-harness/cjk/board/decode"

const LABELS = [
	"O",
	"B-unit",
	"I-unit",
	"B-municipality",
	"I-municipality",
	"B-region",
	"I-region",
	"B-house_number",
	"I-house_number",
	"B-venue",
	"I-venue",
]

describe("the CJK board decoder", () => {
	it("splits runs at a B label and at a change of tag, in code points", () => {
		// 𠮷 is outside the Basic Multilingual Plane, so a UTF-16 offset would differ from the code-point offset.
		expect(decodeRuns("𠮷野市1", [3, 4, 4, 1], LABELS)).toEqual(
			new Map([
				["municipality", [[0, 3]]],
				["unit", [[3, 4]]],
			])
		)

		expect(decodeRuns("ab", [3, 3], LABELS)).toEqual(
			new Map([
				[
					"municipality",
					[
						[0, 1],
						[1, 2],
					],
				],
			])
		)

		expect(decodeRuns("ab", [-100, 3], LABELS)).toEqual(new Map([["municipality", [[1, 2]]]]))
	})

	it("adds the surface of same-tag runs that only whitespace separates", () => {
		const raw = "1층 141호"
		const ids = [1, 2, 0, 1, 2, 2, 2]

		expect(decodeAllSpans(raw, ids, LABELS).get("unit")).toEqual(["1층", "141호", "1층 141호"])
	})

	it("refuses a label id outside the head", () => {
		expect(() => decodeRuns("a", [99], LABELS)).toThrow(/outside the 11-label head/)
	})

	it("keys the centroid table without whitespace, ideographic spaces included", () => {
		expect(normalizeCentroidKey("東京都 |　千代田区")).toBe("東京都|千代田区")
	})

	it("measures at the board's registered radius", () => {
		expect(boardArcKm(0, 0, 0, 1)).toBeCloseTo((6371.0088 * Math.PI) / 180, 9)
	})

	it("projects multi-character byte-stem units onto code-point BIO ids", () => {
		const raw = "강원특별자치도 415-12"
		const units = segmentByteUnits(raw)
		// Units: ["강", "원", "특", "별", "자", "치", "도", "415", "-", "12"]
		const ids = projectUnitLabelsToCodePoints(raw, units, [5, 6, 6, 6, 6, 6, 6, 7, 8, 8], LABELS)

		expect(decodeAllSpans(raw, ids, LABELS)).toEqual(
			new Map([
				["region", ["강원특별자치도"]],
				["house_number", ["415-12"]],
			])
		)
	})

	it("bridges intervening whitespace on I- continuation and preserves astral code-point offsets", () => {
		const raw = "𠮷野市 헬스기구 할인마트"
		const units = segmentByteUnits(raw)
		// Units: ["𠮷", "野", "市", "헬", "스", "기", "구", "할", "인", "마", "트"]
		const ids = projectUnitLabelsToCodePoints(raw, units, [3, 4, 4, 9, 10, 10, 10, 10, 10, 10, 10], LABELS)

		expect(decodeRuns(raw, ids, LABELS)).toEqual(
			new Map([
				["municipality", [[0, 3]]],
				["venue", [[4, 13]]],
			])
		)

		expect(decodeAllSpans(raw, ids, LABELS)).toEqual(
			new Map([
				["municipality", ["𠮷野市"]],
				["venue", ["헬스기구 할인마트"]],
			])
		)
	})

	it("keeps consecutive B- units separated by whitespace as distinct spans", () => {
		const raw = "1층 141호"
		const units = segmentByteUnits(raw)
		// Units: ["1", "층", "141", "호"]
		const ids = projectUnitLabelsToCodePoints(raw, units, [1, 2, 1, 2], LABELS)

		expect(decodeAllSpans(raw, ids, LABELS).get("unit")).toEqual(["1층", "141호", "1층 141호"])
	})

	it("refuses mismatched unit and label lengths", () => {
		expect(() => projectUnitLabelsToCodePoints("abc", [{ start: 0, end: 3 }], [], LABELS)).toThrow(
			/unit\/label length mismatch/
		)
	})
})
