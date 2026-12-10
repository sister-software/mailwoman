// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Pure deterministic statistical helpers for epistemic POI aggregation.
 *
 *   Kept free of SQLite or registry I/O so peer normalization, quantile bounds,
 *   and rank-divergence calculations stay directly unit-testable.
 */

import type { DistributionSummary } from "#poi/aggregate/types"

/**
 * Standard population scaling factor for per-capita POI rates (venues per 100,000 residents).
 */
export const PER_CAPITA_SCALE = 100_000

/**
 * First-quartile fraction (`25th` percentile).
 */
const FIRST_QUARTILE = 0.25

/**
 * Median fraction (`50th` percentile).
 */
const MEDIAN_QUANTILE = 0.5

/**
 * Third-quartile fraction (`75th` percentile).
 */
const THIRD_QUARTILE = 0.75

/**
 * Rounds a finite floating-point metric to four decimal places for stable wire output.
 */
export function roundMetric(value: number): number {
	return Math.round(value * 10_000) / 10_000
}

/**
 * Computes linear-interpolated quantile over an ascending array of finite numbers.
 */
export function quantileSorted(sorted: readonly number[], p: number): number | null {
	if (!sorted.length) return null

	if (sorted.length === 1) return sorted[0]!

	const clamped = Math.min(1, Math.max(0, p))
	const index = clamped * (sorted.length - 1)
	const lower = Math.floor(index)
	const upper = Math.ceil(index)

	if (lower === upper) return sorted[lower]!

	const fraction = index - lower

	return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * fraction
}

/**
 * Computes min, Q1, median, Q3, IQR, and max over finite peer measurements.
 */
export function computeDistributionSummary(values: readonly number[]): DistributionSummary {
	const finite = values.filter((value) => Number.isFinite(value)).toSorted((a, b) => a - b)

	if (!finite.length) {
		return { sampleSize: 0, min: null, q1: null, median: null, q3: null, iqr: null, max: null }
	}

	const q1 = quantileSorted(finite, FIRST_QUARTILE)!
	const median = quantileSorted(finite, MEDIAN_QUANTILE)!
	const q3 = quantileSorted(finite, THIRD_QUARTILE)!

	return {
		sampleSize: finite.length,
		min: roundMetric(finite[0]!),
		q1: roundMetric(q1),
		median: roundMetric(median),
		q3: roundMetric(q3),
		iqr: roundMetric(q3 - q1),
		max: roundMetric(finite.at(-1)!),
	}
}

/**
 * Computes mid-rank percentile in `[0, 1]` for one observation against peer values.
 *
 * Returns `null` when the peer sample is empty or the value is non-finite.
 */
export function computePercentileRank(value: number | null, peers: readonly number[]): number | null {
	if (value == null || !Number.isFinite(value)) return null

	const finite = peers.filter((peer) => Number.isFinite(peer))

	if (!finite.length) return null

	let below = 0
	let equal = 0

	for (const peer of finite) {
		if (peer < value) {
			below += 1
		} else if (peer === value) {
			equal += 1
		}
	}

	return roundMetric((below + equal * 0.5) / finite.length)
}

/**
 * Computes observed count per 100,000 residents, returning `null` when population is absent or non-positive.
 */
export function ratePer100k(count: number, population: number | null): number | null {
	if (population == null || !Number.isFinite(population) || population <= 0) return null

	if (!Number.isFinite(count) || count < 0) return null

	return roundMetric((count / population) * PER_CAPITA_SCALE)
}

/**
 * Computes share `numerator / denominator` in `[0, 1]`, returning `null` when denominator is non-positive.
 */
export function computeShare(numerator: number, denominator: number): number | null {
	if (!Number.isFinite(denominator) || denominator <= 0) return null

	if (!Number.isFinite(numerator) || numerator < 0) return null

	return roundMetric(Math.min(1, numerator / denominator))
}

/**
 * Assigns 1-based descending competition ranks over finite numeric values keyed by item id.
 *
 * Items with `null` or non-finite values are omitted from the rank map.
 */
export function computeRankMap(entries: ReadonlyArray<{ id: string; value: number | null }>): Map<string, number> {
	const ranked = entries
		.filter((entry): entry is { id: string; value: number } => entry.value != null && Number.isFinite(entry.value))
		.toSorted((a, b) => b.value - a.value || a.id.localeCompare(b.id))

	const ranks = new Map<string, number>()

	let previousValue: number | null = null
	let currentRank = 0

	for (let index = 0; index < ranked.length; index++) {
		const entry = ranked[index]!

		if (previousValue == null || entry.value < previousValue) {
			currentRank = index + 1
			previousValue = entry.value
		}

		ranks.set(entry.id, currentRank)
	}

	return ranks
}

/**
 * Absolute gap between a place's per-capita rank and its category-share rank.
 */
export function computeRankDivergence(perCapitaRank: number | null, categoryShareRank: number | null): number | null {
	if (perCapitaRank == null || categoryShareRank == null) return null

	return Math.abs(perCapitaRank - categoryShareRank)
}
