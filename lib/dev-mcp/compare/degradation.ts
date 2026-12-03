// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Progressive-stripping and prefix-ladder comparison summaries for `mwdev_compare`.
 */

import { percentile } from "@mailwoman/core/math/stats"
import { CLARITY_LEVELS, holdsDownTo } from "mailwoman/tools/eval-harness/gauntlet/clarity"

/**
 * Per-arm prefix-ladder metrics over a `{ kind: "ladder" }` comparison.
 */
interface LadderArmSummary {
	families: number
	ever_hit: number
	full_hit: number
	first_hit_chars_median: number | null
	first_hit_fraction_median: number | null
	churn_families: number
}

/**
 * Two-arm prefix-ladder degradation comparison summary.
 */
export interface LadderComparisonSummary {
	a: LadderArmSummary
	b: LadderArmSummary
}

/**
 * One input row's binary hit outcome on both arms for prefix-ladder aggregation.
 */
interface LadderRowOutcome {
	id: string
	input: string
	hitA: boolean
	hitB: boolean
}

function summarizeOneLadderArm(
	families: ReadonlyMap<string, ReadonlyArray<{ length: number; hit: boolean }>>
): LadderArmSummary {
	let everHit = 0
	let fullHit = 0
	let churnFamilies = 0
	const firstChars: number[] = []
	const firstFractions: number[] = []

	for (const rungs of families.values()) {
		const ordered = rungs.toSorted((x, y) => x.length - y.length)
		const fullLength = ordered.at(-1)?.length ?? 0

		if (ordered.at(-1)?.hit) {
			fullHit++
		}

		let seenHit = false
		let churned = false

		for (const rung of ordered) {
			if (rung.hit) {
				if (!seenHit) {
					seenHit = true

					everHit++
					firstChars.push(rung.length)

					if (fullLength > 0) {
						firstFractions.push(rung.length / fullLength)
					}
				}
			} else if (seenHit) {
				churned = true
			}
		}

		if (churned) {
			churnFamilies++
		}
	}

	return {
		families: families.size,
		ever_hit: everHit,
		full_hit: fullHit,
		first_hit_chars_median: percentile(firstChars, 50),
		first_hit_fraction_median: percentile(firstFractions, 50),
		churn_families: churnFamilies,
	}
}

/**
 * Aggregates prefix-ladder metrics (`firstHitChars`, `firstHitFraction`, full hit count, and churn)
 * for both arms of a `{ kind: "ladder" }` comparison.
 */
export function summarizeLadderComparison(rows: readonly LadderRowOutcome[]): LadderComparisonSummary {
	const familiesA = new Map<string, Array<{ length: number; hit: boolean }>>()
	const familiesB = new Map<string, Array<{ length: number; hit: boolean }>>()

	for (const row of rows) {
		const at = row.id.lastIndexOf("@")
		const baseID = at > 0 ? row.id.slice(0, at) : row.id
		const length = row.input.length

		const bucketA = familiesA.get(baseID)

		if (bucketA) {
			bucketA.push({ length, hit: row.hitA })
		} else {
			familiesA.set(baseID, [{ length, hit: row.hitA }])
		}

		const bucketB = familiesB.get(baseID)

		if (bucketB) {
			bucketB.push({ length, hit: row.hitB })
		} else {
			familiesB.set(baseID, [{ length, hit: row.hitB }])
		}
	}

	return {
		a: summarizeOneLadderArm(familiesA),
		b: summarizeOneLadderArm(familiesB),
	}
}

/**
 * Two-arm progressive-stripping clarity comparison summary.
 */
export interface ClarityComparisonSummary {
	families: number
	holds_down_to_a: Record<string, number>
	holds_down_to_b: Record<string, number>
	by_level: Record<string, { n: number; hit_a: number; hit_b: number }>
}

/**
 * One input row's binary hit outcome on both arms for clarity aggregation.
 */
interface ClarityRowOutcome {
	id: string
	level: string | null
	hitA: boolean
	hitB: boolean
}

function holdsHistogram(
	families: ReadonlyMap<string, ReadonlyArray<{ level: string; hit: boolean }>>
): Record<string, number> {
	const counts: Record<string, number> = {}

	for (const rows of families.values()) {
		const level =
			holdsDownTo(rows.map((row) => ({ level: row.level, outcome: row.hit ? "exact" : "wrong_place" }))) ?? "none"

		counts[level] = (counts[level] ?? 0) + 1
	}

	return counts
}

/**
 * Aggregates progressive-stripping clarity metrics (`holdsDownTo` histograms and per-level hit counts)
 * for both arms of a `{ kind: "clarity" }` comparison.
 */
export function summarizeClarityComparison(rows: readonly ClarityRowOutcome[]): ClarityComparisonSummary {
	const familiesA = new Map<string, Array<{ level: string; hit: boolean }>>()
	const familiesB = new Map<string, Array<{ level: string; hit: boolean }>>()
	const byLevelMap = new Map<string, { n: number; hit_a: number; hit_b: number }>()

	for (const row of rows) {
		const hash = row.id.lastIndexOf("#")
		const baseID = hash > 0 ? row.id.slice(0, hash) : row.id
		const level = row.level ?? (hash > 0 ? row.id.slice(hash + 1) : "full")

		const bucketA = familiesA.get(baseID)

		if (bucketA) {
			bucketA.push({ level, hit: row.hitA })
		} else {
			familiesA.set(baseID, [{ level, hit: row.hitA }])
		}

		const bucketB = familiesB.get(baseID)

		if (bucketB) {
			bucketB.push({ level, hit: row.hitB })
		} else {
			familiesB.set(baseID, [{ level, hit: row.hitB }])
		}

		const stats = byLevelMap.get(level) ?? { n: 0, hit_a: 0, hit_b: 0 }

		stats.n++
		stats.hit_a += row.hitA ? 1 : 0
		stats.hit_b += row.hitB ? 1 : 0
		byLevelMap.set(level, stats)
	}

	const order = ["full", ...CLARITY_LEVELS.map((level) => level.id)]

	const sortedLevels = [...byLevelMap.entries()].toSorted(
		([a], [b]) => (order.indexOf(a) + 1 || order.length + 1) - (order.indexOf(b) + 1 || order.length + 1)
	)

	return {
		families: familiesA.size,
		holds_down_to_a: holdsHistogram(familiesA),
		holds_down_to_b: holdsHistogram(familiesB),
		by_level: Object.fromEntries(sortedLevels),
	}
}
