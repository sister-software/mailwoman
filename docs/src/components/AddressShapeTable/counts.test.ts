// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { expect, test } from "vitest"

import {
	cumulativeShares,
	decodeCountryShapes,
	displayGap,
	displayPercent,
	rankGlobalShapes,
	type ShapeCounts,
	shapeShares,
} from "./counts.ts"

const dataset = await readLocalJSONFile<{
	releaseVersion: string | null
	training: { consumedRows: number }
	corpus: { trainRows: number } | null
	topGlobal: ShapeCounts[]
}>(resolvePackagePath("@mailwoman/docs", "static", "data", "address-shape-frequencies.json"))

test("accumulates both stages in training order against full denominators", () => {
	const totals = { trainingRows: 100, corpusRows: 100 }

	const rows = decodeCountryShapes(
		[
			[1, 20, 70],
			[2, 0, 20],
			[0, 60, 10],
		],
		["A", "B", "C"]
	)

	expect(cumulativeShares(rows, totals, 50)).toEqual([
		{ shape: "A", rank: 1, training: 60, corpus: 10 },
		{ shape: "B", rank: 2, training: 80, corpus: 80 },
	])

	expect(rows.map((row) => shapeShares(row, totals).gap)).toEqual([-50, -20, 50])
})

test("preserves tie order, unavailable counts, zero denominators and tiny shares", () => {
	const rows = decodeCountryShapes(
		[
			[0, 1, null],
			[1, 1, null],
		],
		["B", "A"]
	)

	const totals = { trainingRows: 20_000, corpusRows: null }
	expect(cumulativeShares(rows, totals, 1)).toEqual([{ shape: "B", rank: 1, training: 0.005, corpus: null }])
	expect(cumulativeShares(rows, totals, 2).map((row) => row.shape)).toEqual(["B", "A"])
	expect(cumulativeShares([{ ...rows[0]!, trainingRows: 0 }], totals, 50)).toEqual([])
	expect(displayPercent(shapeShares(rows[0]!, totals).training)).toBe("<0.01%")
	expect(displayPercent(null, false)).toBe("Unavailable")
	expect(displayPercent(shapeShares({ ...rows[0]!, corpusRows: 0 }, { ...totals, corpusRows: 0 }).corpus)).toBe("—")
	expect(displayPercent(0)).toBe("0.00%")
	expect(displayGap(-0.002)).toBe("−<0.01 pp")
	expect(displayGap(-0)).toBe("0.00 pp")
	expect(() => decodeCountryShapes([[1, 0]], ["A", "B"])).toThrow("Invalid shape tuple")
})

test("keeps published ties and ranks a shuffled global tail before the table assigns rank numbers", () => {
	const top = [
		{ shape: "B", trainingRows: 20, corpusRows: 2 },
		{ shape: "A", trainingRows: 20, corpusRows: 2 },
	]

	const rows = [
		{ shape: "C", trainingRows: 2, corpusRows: 50 },
		{ shape: "E", trainingRows: 10, corpusRows: 3 },
		...top,
		{ shape: "F", trainingRows: 10, corpusRows: 5 },
		{ shape: "D", trainingRows: 10, corpusRows: 3 },
	]

	expect(rankGlobalShapes(top, rows).map((row) => row.shape)).toEqual(["B", "A", "F", "D", "E", "C"])
})

test.runIf(dataset.releaseVersion === "12.2.0")("reproduces the published 12.2.0 comparison from counts", () => {
	const totals = { trainingRows: dataset.training.consumedRows, corpusRows: dataset.corpus?.trainRows ?? null }
	const end = cumulativeShares(dataset.topGlobal, totals, 50).at(-1)!
	expect([displayPercent(end.training), displayPercent(end.corpus)]).toEqual(["79.42%", "79.69%"])
	expect(displayGap(shapeShares(dataset.topGlobal[1]!, totals).gap)).toBe("−5.85 pp")
})
