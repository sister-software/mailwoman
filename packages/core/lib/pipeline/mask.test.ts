// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { queryShapeMask } from "#pipeline/mask"
import type { QueryShapeLite } from "#pipeline/types"

function shapeFromSegments(
	segments: ReadonlyArray<{ body: string; start: number; end: number }>,
	tokens: ReadonlyArray<{ body: string; start: number; end: number; class: string }>
): QueryShapeLite {
	return {
		knownFormats: [],
		characterClass: null,
		scripts: null,
		totalLength: segments.at(-1)?.end ?? 0,
		segments: segments.map((segment, index) => ({
			body: segment.body,
			index,
			span: { start: segment.start, end: segment.end },
		})),
		tokenClasses: tokens.map((token) => ({
			span: { start: token.start, end: token.end, body: token.body },
			class: token.class,
			script: null,
		})),
	}
}

describe("queryShapeMask", () => {
	it("returns null when tokenClasses or segments is null", () => {
		const base: QueryShapeLite = {
			knownFormats: [],
			characterClass: null,
			scripts: null,
			totalLength: null,
			segments: null,
			tokenClasses: null,
		}

		expect(queryShapeMask(base)).toBeNull()
		expect(queryShapeMask({ ...base, segments: [] })).toBeNull()
		expect(queryShapeMask({ ...base, tokenClasses: [] })).toBeNull()
	})

	it("returns an empty string when tokenClasses is empty and segments is non-null", () => {
		expect(queryShapeMask(shapeFromSegments([], []))).toBe("")
	})

	it("matches the four fixed addresses from the issue specification", () => {
		// 18 Route du Pendedis, 48160 Saint-Martin-de-Boubaux
		const fr = shapeFromSegments(
			[
				{ body: "18 Route du Pendedis", start: 0, end: 20 },
				{ body: "48160 Saint-Martin-de-Boubaux", start: 22, end: 51 },
			],
			[
				{ body: "18", start: 0, end: 2, class: "digit" },
				{ body: "Route", start: 3, end: 8, class: "alpha" },
				{ body: "du", start: 9, end: 11, class: "alpha" },
				{ body: "Pendedis", start: 12, end: 20, class: "alpha" },
				{ body: "48160", start: 22, end: 27, class: "digit" },
				{ body: "Saint-Martin-de-Boubaux", start: 28, end: 51, class: "alpha" },
			]
		)

		expect(queryShapeMask(fr)).toBe("99 A+ , 99999 A+")

		// Konrad-Zuse-Straße 10, 02977 Hoyerswerda
		const de = shapeFromSegments(
			[
				{ body: "Konrad-Zuse-Straße 10", start: 0, end: 21 },
				{ body: "02977 Hoyerswerda", start: 23, end: 40 },
			],
			[
				{ body: "Konrad-Zuse-Straße", start: 0, end: 18, class: "alpha" },
				{ body: "10", start: 19, end: 21, class: "digit" },
				{ body: "02977", start: 23, end: 28, class: "digit" },
				{ body: "Hoyerswerda", start: 29, end: 40, class: "alpha" },
			]
		)

		expect(queryShapeMask(de)).toBe("A+ 99 , 99999 A+")

		// Kārklu iela 17, Rīga, LV-1029
		const lv = shapeFromSegments(
			[
				{ body: "Kārklu iela 17", start: 0, end: 14 },
				{ body: "Rīga", start: 16, end: 20 },
				{ body: "LV-1029", start: 22, end: 29 },
			],
			[
				{ body: "Kārklu", start: 0, end: 6, class: "alpha" },
				{ body: "iela", start: 7, end: 11, class: "alpha" },
				{ body: "17", start: 12, end: 14, class: "digit" },
				{ body: "Rīga", start: 16, end: 20, class: "alpha" },
				{ body: "LV-1029", start: 22, end: 29, class: "mixed" },
			]
		)

		expect(queryShapeMask(lv)).toBe("A+ 99 , A+ , X+")

		// 3004 SCOTT ROAD, OXFORD, OH 45056
		const us = shapeFromSegments(
			[
				{ body: "3004 SCOTT ROAD", start: 0, end: 15 },
				{ body: "OXFORD", start: 17, end: 23 },
				{ body: "OH 45056", start: 25, end: 33 },
			],
			[
				{ body: "3004", start: 0, end: 4, class: "digit" },
				{ body: "SCOTT", start: 5, end: 10, class: "alpha" },
				{ body: "ROAD", start: 11, end: 15, class: "alpha" },
				{ body: "OXFORD", start: 17, end: 23, class: "alpha" },
				{ body: "OH", start: 25, end: 27, class: "alpha" },
				{ body: "45056", start: 28, end: 33, class: "digit" },
			]
		)

		expect(queryShapeMask(us)).toBe("9999 A+ , A+ , A+ 99999")
	})

	it("keeps digit lengths up to 6, maps 7+ digits to 9+, and never collapses consecutive 9+ tokens", () => {
		const shape = shapeFromSegments(
			[{ body: "1 123456 1234567 89012345", start: 0, end: 25 }],
			[
				{ body: "1", start: 0, end: 1, class: "digit" },
				{ body: "123456", start: 2, end: 8, class: "digit" },
				{ body: "1234567", start: 9, end: 16, class: "digit" },
				{ body: "89012345", start: 17, end: 25, class: "digit" },
			]
		)

		expect(queryShapeMask(shape)).toBe("9 999999 9+ 9+")
	})

	it("maps cjk, cyrillic, arabic, mixed, and punct tokens and collapses adjacent non-digit + symbols", () => {
		const shape = shapeFromSegments(
			[
				{ body: "東京都 渋谷区", start: 0, end: 7 },
				{ body: "Москва Тверская", start: 9, end: 24 },
				{ body: "شارع الملك # 1A 2B", start: 26, end: 44 },
			],
			[
				{ body: "東京都", start: 0, end: 3, class: "cjk" },
				{ body: "渋谷区", start: 4, end: 7, class: "cjk" },
				{ body: "Москва", start: 9, end: 15, class: "cyrillic" },
				{ body: "Тверская", start: 16, end: 24, class: "cyrillic" },
				{ body: "شارع", start: 26, end: 30, class: "arabic" },
				{ body: "الملك", start: 31, end: 36, class: "arabic" },
				{ body: "#", start: 37, end: 38, class: "punct" },
				{ body: "1A", start: 39, end: 41, class: "mixed" },
				{ body: "2B", start: 42, end: 44, class: "mixed" },
			]
		)

		expect(queryShapeMask(shape)).toBe("C+ , K+ , R+ # X+")
	})
})
