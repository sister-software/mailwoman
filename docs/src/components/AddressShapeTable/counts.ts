// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

export interface ShapeCounts {
	shape: string
	trainingRows: number
	corpusRows: number | null
	trainingCountries?: number
	corpusCountries?: number | null
}

export interface StageTotals {
	trainingRows: number
	corpusRows: number | null
}

/**
 * Smallest percentage or percentage-point magnitude shown with two decimal places.
 */
const DISPLAY_PRECISION = 0.01

export function sharePercent(count: number | null, total: number | null): number | null {
	return count != null && total != null && total > 0 ? (100 * count) / total : null
}

export function displayPercent(value: number | null, available = true): string {
	if (value == null) return available ? "—" : "Unavailable"

	return value > 0 && value < DISPLAY_PRECISION ? "<0.01%" : `${value.toFixed(2)}%`
}

export function shapeShares(row: ShapeCounts, totals: StageTotals) {
	const training = sharePercent(row.trainingRows, totals.trainingRows)
	const corpus = sharePercent(row.corpusRows, totals.corpusRows)

	return { ...row, training, corpus, gap: training != null && corpus != null ? training - corpus : null }
}

/**
 * Keep the published ranks, then rank the remaining shapes by the generator's count and name tie-breaks.
 */
export function rankGlobalShapes(top: readonly ShapeCounts[], all: readonly ShapeCounts[]): ShapeCounts[] {
	const published = new Set(top.map((row) => row.shape))

	const tail = all
		.filter((row) => !published.has(row.shape))
		.toSorted(
			(a, b) =>
				b.trainingRows - a.trainingRows ||
				(b.corpusRows ?? 0) - (a.corpusRows ?? 0) ||
				a.shape.localeCompare(b.shape, "en")
		)

	return [...top, ...tail]
}

export function displayGap(value: number | null): string {
	if (value == null) return "—"

	if (value === 0) return "0.00 pp"

	const magnitude = Math.abs(value)

	return `${value < 0 ? "−" : "+"}${magnitude < DISPLAY_PRECISION ? "<0.01" : magnitude.toFixed(2)} pp`
}

/**
 * Equal counts retain the generator's tie order (also deterministic in the country tuples).
 */
export function cumulativeShares(rows: readonly ShapeCounts[], totals: StageTotals, limit: number) {
	let trainingSum = 0
	let corpusSum: number | null = 0

	return rows
		.filter((row) => row.trainingRows > 0)
		.toSorted((a, b) => b.trainingRows - a.trainingRows)
		.slice(0, limit)
		.map((row, index) => {
			trainingSum += row.trainingRows
			corpusSum = corpusSum != null && row.corpusRows != null ? corpusSum + row.corpusRows : null

			return {
				rank: index + 1,
				shape: row.shape,
				training: sharePercent(trainingSum, totals.trainingRows),
				corpus: sharePercent(corpusSum, totals.corpusRows),
			}
		})
}

export function decodeCountryShapes(
	tuples: readonly (readonly (number | null)[])[],
	dictionary: readonly string[]
): ShapeCounts[] {
	return tuples.map(([index, trainingRows, corpusRows]) => {
		const shape = index == null ? null : dictionary[index]

		if (!shape || trainingRows == null || corpusRows === undefined)
			throw new Error(`Invalid shape tuple at index ${index}`)

		return { shape, trainingRows, corpusRows }
	})
}
