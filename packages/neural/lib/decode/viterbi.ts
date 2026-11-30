// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The Viterbi decoder over BIO labels, with its transition masks and the
 *   per-piece argmax and softmax beside it.
 */

import type { BIOLabel } from "@mailwoman/codex/component"

const NEG_INF = -1e9

/**
 * Builds a `numLabels × numLabels` additive log-score mask that permits every transition
 * except entering `I-Y` from anything other than `B-Y` or `I-Y`.
 */
export function buildBIOTransitionMask(labels: readonly string[]): number[][] {
	const n = labels.length
	const mask: number[][] = []

	for (let from = 0; from < n; from++) {
		const row = new Array<number>(n)
		const fromLabel = labels[from]!

		for (let to = 0; to < n; to++) {
			const toLabel = labels[to]!
			row[to] = isValidTransition(fromLabel, toLabel) ? 0 : NEG_INF
		}

		mask.push(row)
	}

	return mask
}

/**
 * Returns the per-label vector of valid start-of-sequence transitions (0 or -inf).
 */
export function buildBIOStartMask(labels: readonly string[]): number[] {
	return labels.map((l) => (l.startsWith("I-") ? NEG_INF : 0))
}

/**
 * Returns an all-zero end-of-sequence mask, since any BIO label is a valid final label.
 */
export function buildBIOEndMask(labels: readonly string[]): number[] {
	return labels.map(() => 0)
}

function isValidTransition(from: string, to: string): boolean {
	if (to === "O") return true

	if (to.startsWith("B-")) return true

	if (to.startsWith("I-")) {
		const tag = to.slice(2)

		return from === `B-${tag}` || from === `I-${tag}`
	}

	return false
}

/**
 * A bonus added to the transition into label `toLabel` at timestep `timestep`.
 */
export interface ViterbiTransitionAdjustment {
	timestep: number

	toLabel: number

	bonus: number
}

/**
 * The scores that {@link viterbi} decodes: emissions, transitions and optional start,
 * end and per-timestep bonuses.
 */
export interface ViterbiInput {
	/**
	 * The log-emission score `emissions[t][k]` for label `k` at timestep `t`,
	 * as raw logits or log-softmax values.
	 */
	emissions: number[][]

	/**
	 * The additive log-score `transitions[from][to]`, such as the mask from {@link buildBIOTransitionMask}.
	 */
	transitions: number[][]

	/**
	 * The per-label log-score for starting the sequence, defaulting to zeros.
	 */
	startTransitions?: number[]

	/**
	 * The per-label log-score for ending the sequence, defaulting to zeros.
	 */
	endTransitions?: number[]

	/**
	 * Bonuses added to the transition into one label at one timestep.
	 *
	 * When several adjustments target the same timestep and label, only the largest bonus applies.
	 */
	transitionAdjustments?: ReadonlyArray<ViterbiTransitionAdjustment>
}

/**
 * The highest-scoring label-index path and its total score.
 */
export interface ViterbiResult {
	/**
	 * The best label index at each timestep.
	 */
	path: number[]

	/**
	 * The total log-score of the path.
	 */
	score: number
}

/**
 * Finds the highest-scoring label sequence under the CRF emissions
 * and transitions in O(seqLen × numLabels²) time.
 */
export function viterbi(input: ViterbiInput): ViterbiResult {
	const { emissions, transitions } = input
	const T = emissions.length

	if (T === 0) return { path: [], score: 0 }

	const numLabels = emissions[0]!.length
	const startTrans = input.startTransitions ?? new Array<number>(numLabels).fill(0)
	const endTrans = input.endTransitions ?? new Array<number>(numLabels).fill(0)

	const dp: number[][] = []
	const back: number[][] = []
	const adjustAt = adjustmentLookup(input.transitionAdjustments)

	const firstAdjust = adjustAt?.get(0)
	const first = new Array<number>(numLabels)

	for (let k = 0; k < numLabels; k++) {
		first[k] = startTrans[k]! + (firstAdjust?.get(k) ?? 0) + emissions[0]![k]!
	}

	dp.push(first)
	back.push(new Array<number>(numLabels).fill(-1))

	for (let t = 1; t < T; t++) {
		const cur = new Array<number>(numLabels)
		const ptr = new Array<number>(numLabels)
		const tAdjust = adjustAt?.get(t)

		for (let k = 0; k < numLabels; k++) {
			let bestScore = NEG_INF
			let bestPrev = 0

			for (let j = 0; j < numLabels; j++) {
				const s = dp[t - 1]![j]! + transitions[j]![k]!

				if (s > bestScore) {
					bestScore = s
					bestPrev = j
				}
			}

			cur[k] = bestScore + (tAdjust?.get(k) ?? 0) + emissions[t]![k]!
			ptr[k] = bestPrev
		}

		dp.push(cur)
		back.push(ptr)
	}

	let bestEndScore = NEG_INF
	let bestEnd = 0

	for (let k = 0; k < numLabels; k++) {
		const s = dp[T - 1]![k]! + endTrans[k]!

		if (s > bestEndScore) {
			bestEndScore = s
			bestEnd = k
		}
	}

	const path = new Array<number>(T)
	path[T - 1] = bestEnd

	for (let t = T - 1; t > 0; t--) {
		path[t - 1] = back[t]![path[t]!]!
	}

	return { path, score: bestEndScore }
}

/**
 * The `k` highest-scoring label sequences under the same scores {@linkcode viterbi}
 * decodes, best first, each with its total score.
 *
 * Each cell keeps its `k` best partial paths in O(seqLen × numLabels² × k) time.
 * Ties order by the lower previous label and then the lower rank.
 *
 * `viterbi` resolves ties in that order, so the first path equals `viterbi`'s.
 *
 * A path that crosses a forbidden transition (a score at or below half the mask's `-1e9`)
 * is left out, so fewer than `k` paths can return.
 */
export function viterbiKBest(input: ViterbiInput, k: number): ViterbiResult[] {
	const { emissions, transitions } = input
	const T = emissions.length

	if (T === 0) return [{ path: [], score: 0 }]

	const numLabels = emissions[0]!.length
	const startTrans = input.startTransitions ?? new Array<number>(numLabels).fill(0)
	const endTrans = input.endTransitions ?? new Array<number>(numLabels).fill(0)
	const adjustAt = adjustmentLookup(input.transitionAdjustments)

	interface Entry {
		score: number
		previous: number
		rank: number
	}

	const byScore = (a: Entry, b: Entry) =>
		(a.score === b.score ? 0 : a.score > b.score ? -1 : 1) || a.previous - b.previous || a.rank - b.rank

	const cells: Entry[][][] = []
	const firstAdjust = adjustAt?.get(0)

	cells.push(
		Array.from({ length: numLabels }, (_, label) => [
			{ score: startTrans[label]! + (firstAdjust?.get(label) ?? 0) + emissions[0]![label]!, previous: -1, rank: -1 },
		])
	)

	for (let t = 1; t < T; t++) {
		const tAdjust = adjustAt?.get(t)
		const row: Entry[][] = []

		for (let label = 0; label < numLabels; label++) {
			const candidates: Entry[] = []
			const add = (tAdjust?.get(label) ?? 0) + emissions[t]![label]!

			for (let previous = 0; previous < numLabels; previous++) {
				for (const [rank, entry] of cells[t - 1]![previous]!.entries()) {
					candidates.push({ score: entry.score + transitions[previous]![label]! + add, previous, rank })
				}
			}

			row.push(candidates.toSorted(byScore).slice(0, k))
		}

		cells.push(row)
	}

	const ends: Entry[] = []

	for (let label = 0; label < numLabels; label++) {
		for (const [rank, entry] of cells[T - 1]![label]!.entries()) {
			ends.push({ score: entry.score + endTrans[label]!, previous: label, rank })
		}
	}

	return ends
		.toSorted(byScore)
		.slice(0, k)
		.filter((end) => end.score > NEG_INF / 2)
		.map((end) => {
			const path = new Array<number>(T)
			let label = end.previous
			let rank = end.rank

			for (let t = T - 1; t >= 0; t--) {
				path[t] = label
				const entry = cells[t]![label]![rank]!

				label = entry.previous
				rank = entry.rank
			}

			return { path, score: end.score }
		})
}

/**
 * Indexes transition adjustments by timestep and label, keeping the largest bonus
 * where several target the same cell, or returns `null` when there are none.
 */
function adjustmentLookup(adjustments: ViterbiInput["transitionAdjustments"]): Map<number, Map<number, number>> | null {
	if (!adjustments?.length) return null

	const adjustAt = new Map<number, Map<number, number>>()

	for (const adj of adjustments) {
		let byLabel = adjustAt.get(adj.timestep)

		if (!byLabel) {
			byLabel = new Map()
			adjustAt.set(adj.timestep, byLabel)
		}

		byLabel.set(adj.toLabel, Math.max(byLabel.get(adj.toLabel) ?? NEG_INF, adj.bonus))
	}

	return adjustAt
}

/**
 * The three parts of a path's score under one {@link ViterbiInput}.
 */
export interface ViterbiPathTerms {
	/**
	 * The sum of `emissions[t][path[t]]`.
	 */
	emissions: number

	/**
	 * The start transition into the first label, every pairwise transition,
	 * and the end transition out of the last label.
	 */
	transitions: number

	/**
	 * The sum of the transition adjustments the path collects, under the
	 * largest-bonus rule {@link viterbi} applies.
	 */
	adjustments: number
}

/**
 * Scores any label path under the objective {@link viterbi} maximizes,
 * split into its emission, transition and adjustment parts.
 *
 * For the path {@link viterbi} returns, the three parts sum to its `score`.
 */
export function viterbiPathTerms(input: ViterbiInput, path: readonly number[]): ViterbiPathTerms {
	const T = path.length

	if (T === 0) return { emissions: 0, transitions: 0, adjustments: 0 }

	const adjustAt = adjustmentLookup(input.transitionAdjustments)
	let emissions = 0
	let transitions = (input.startTransitions?.[path[0]!] ?? 0) + (input.endTransitions?.[path[T - 1]!] ?? 0)
	let adjustments = 0

	for (let t = 0; t < T; t++) {
		const label = path[t]!
		emissions += input.emissions[t]![label]!
		adjustments += adjustAt?.get(t)?.get(label) ?? 0

		if (t > 0) {
			transitions += input.transitions[path[t - 1]!]![label]!
		}
	}

	return { emissions, transitions, adjustments }
}

/**
 * Measures, for each timestep, the decoded label's emission lead over the best other label in the same row.
 *
 * The margin is `emissions[t][path[t]] - max(emissions[t][k] for k != path[t])`.
 * It is positive when the decoded label is also the row's own argmax, negative when the transition
 * constraints or a prior chose a label the row ranks lower, and `0` when the row holds one label.
 *
 * A per-token softmax measures how peaked a row is.
 * The margin measures how far the decision sits from flipping to its nearest competitor.
 */
export function pathMargins(emissions: ReadonlyArray<readonly number[]>, path: readonly number[]): number[] {
	return path.map((label, t) => {
		const row = emissions[t]!
		let best = NEG_INF

		for (let k = 0; k < row.length; k++) {
			if (k !== label && row[k]! > best) {
				best = row[k]!
			}
		}

		return best === NEG_INF ? 0 : row[label]! - best
	})
}

/**
 * Finds the highest-scoring label of another component tag in one emission row,
 * and the decoded label's lead over it.
 *
 * `B-x` and `I-x` share the tag `x`, so a label of the decoded tag is never
 * the runner-up, and neither is `O`.
 * Returns `null` when the row holds no other tag above the masked floor.
 */
// repo-health-ignore export-name-affix -- earth's `runnerUp` admits `O` and the decoded tag's own labels.
export function emissionRunnerUp(
	row: readonly number[],
	decoded: number,
	labels: readonly string[]
): { label: BIOLabel; margin: number } | null {
	const tagOf = (label: string | undefined) => (label && label !== "O" ? label.slice(label.indexOf("-") + 1) : null)
	const decodedTag = tagOf(labels[decoded])
	let best = -1

	for (let k = 0; k < row.length; k++) {
		const tag = tagOf(labels[k])

		if (k === decoded || !tag || tag === decodedTag) continue

		if (best === -1 || row[k]! > row[best]!) {
			best = k
		}
	}

	// A label the conventions mask removed sits at NEG_INF, and is unreachable rather than a reading.
	if (best === -1 || row[best]! <= NEG_INF) return null

	return { label: labels[best] as BIOLabel, margin: row[decoded]! - row[best]! }
}

/**
 * Picks the highest-scoring label for each token independently, ignoring transitions.
 */
export function perTokenArgmax(emissions: readonly number[][]): number[] {
	return emissions.map((row) => {
		let bestIdx = 0
		let bestVal = row[0]!

		for (let k = 1; k < row.length; k++) {
			if (row[k]! > bestVal) {
				bestVal = row[k]!
				bestIdx = k
			}
		}

		return bestIdx
	})
}

/**
 * Returns the winning label index of one logit row and its softmax probability
 * without materializing the full distribution.
 */
export function argmaxWithConfidence(row: number[]): { idx: number; conf: number } {
	let maxIdx = 0
	let maxVal = row[0]!

	for (let i = 1; i < row.length; i++) {
		if (row[i]! > maxVal) {
			maxVal = row[i]!
			maxIdx = i
		}
	}

	let sumExp = 0

	for (const v of row) {
		sumExp += Math.exp(v - maxVal)
	}

	const conf = 1 / sumExp

	return { idx: maxIdx, conf }
}

/**
 * Converts a logit row to probabilities that sum to 1, subtracting the maximum
 * first for numerical stability.
 */
export function softmax(row: readonly number[]): number[] {
	let max = row[0]!

	for (let i = 1; i < row.length; i++)
		if (row[i]! > max) {
			max = row[i]!
		}

	const exps = row.map((v) => Math.exp(v - max))
	const sum = exps.reduce((a, b) => a + b, 0)

	return exps.map((e) => e / sum)
}

/**
 * Learned CRF transition scores from `crf-transitions.json`.
 */
export interface CRFTransitions {
	transitions: number[][]
	startTransitions: number[]
	endTransitions: number[]
}

/**
 * Parses a parsed `crf-transitions.json` payload, returning `null` when malformed.
 */
export function parseCRFTransitions(parsed: unknown): CRFTransitions | null {
	if (typeof parsed !== "object" || !parsed) return null
	const obj = parsed as Record<string, unknown>
	const transitions = obj.transitions
	const start = obj.start_transitions
	const end = obj.end_transitions

	if (!Array.isArray(transitions) || !Array.isArray(start) || !Array.isArray(end)) return null

	if (!transitions.length || !start.length || !end.length) return null

	return {
		transitions: transitions as number[][],
		startTransitions: start as number[],
		endTransitions: end as number[],
	}
}
