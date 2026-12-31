// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { scoreConstrainedCandidateDecode } from "#decode/constrained"
import { buildBIOEndMask, buildBIOStartMask, buildBIOTransitionMask, viterbi, type ViterbiInput } from "#decode/viterbi"
import { STAGE2_BIO_LABELS, STAGE3_BIO_LABELS } from "#labels"

function makeEmissions(
	labels: readonly string[],
	preferred: ReadonlyArray<readonly [string, number, Readonly<Record<string, number>>?]>
): number[][] {
	return preferred.map(([bestLabel, bestScore, extras]) => {
		const row = new Array<number>(labels.length).fill(-2)
		const bestIdx = labels.indexOf(bestLabel)

		if (bestIdx === -1) {
			throw new Error(`Unknown label in test fixture: ${bestLabel}`)
		}

		row[bestIdx] = bestScore

		if (extras) {
			for (const [label, score] of Object.entries(extras)) {
				const idx = labels.indexOf(label)

				if (idx !== -1) {
					row[idx] = score
				}
			}
		}

		return row
	})
}

function makeViterbiInput(
	labels: readonly string[],
	emissions: number[][]
): {
	viterbiInput: ViterbiInput
	unconstrainedScore: number
} {
	const viterbiInput: ViterbiInput = {
		emissions,
		transitions: buildBIOTransitionMask(labels),
		startTransitions: buildBIOStartMask(labels),
		endTransitions: buildBIOEndMask(labels),
	}

	const unconstrainedScore = viterbi(viterbiInput).score

	return { viterbiInput, unconstrainedScore }
}

describe("decode/constrained", () => {
	it("returns gap === 0 when candidate fields agree with the unconstrained Viterbi parse", () => {
		const tokens = ["123", "Main", "St", "Redmond", "WA", "98052"]

		const emissions = makeEmissions(STAGE3_BIO_LABELS, [
			["B-house_number", 6],
			["B-street", 5],
			["B-street_suffix", 4.5],
			["B-locality", 5.5],
			["B-region", 4],
			["B-postcode", 6],
		])

		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE3_BIO_LABELS, emissions)

		const scored = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE3_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				house_number: "123",
				street: "Main St",
				locality: "Redmond",
				region: "WA",
				postcode: "98052",
			},
		})

		expect(scored.gap).toBe(0)
		expect(Object.is(scored.gap, 0)).toBe(true)
		expect(scored.constrainedScore).toBeCloseTo(unconstrainedScore, 9)
		expect(scored.constrainedTokenCount).toBe(6)
		expect(scored.matchedFieldCount).toBe(5)
	})

	it("produces a negative gap when candidate fields swap street and locality roles", () => {
		const tokens = ["123", "Paris", "St", "London"]

		const emissions = makeEmissions(STAGE3_BIO_LABELS, [
			["B-house_number", 6],
			["B-street", 5.2, { "B-locality": -1.5 }],
			["B-street_suffix", 4.5],
			["B-locality", 5.8, { "B-street": -1.8 }],
		])

		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE3_BIO_LABELS, emissions)

		const aligned = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE3_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				street: "Paris St",
				locality: "London",
			},
		})

		const swapped = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE3_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				street: "London",
				locality: "Paris",
			},
		})

		expect(aligned.gap).toBe(0)
		expect(swapped.gap).toBeLessThan(-10)
		expect(swapped.constrainedTokenCount).toBe(2)
		expect(swapped.matchedFieldCount).toBe(2)
		expect(swapped.constrainedScore).toBeLessThan(unconstrainedScore)
	})

	it("leaves unmatched noise tokens, punctuation, and unindexed unit words unconstrained", () => {
		const tokens = ["123", "Main", "St", ",", "Apt", "4B", "Redmond"]

		const emissions = makeEmissions(STAGE3_BIO_LABELS, [
			["B-house_number", 5],
			["B-street", 5],
			["B-street_suffix", 4],
			["O", 3],
			["B-unit", 4],
			["I-unit", 4],
			["B-locality", 5.5],
		])

		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE3_BIO_LABELS, emissions)

		const scored = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE3_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				house_number: "123",
				street: "Main St",
				locality: "Redmond",
			},
		})

		expect(scored.gap).toBe(0)
		expect(Number.isFinite(scored.constrainedScore)).toBe(true)
		expect(scored.constrainedScore).toBeCloseTo(unconstrainedScore, 9)
		expect(scored.constrainedTokenCount).toBe(4)
		expect(scored.matchedFieldCount).toBe(3)
	})

	it("never mutates the cached emission matrix", () => {
		const tokens = ["123", "Paris", "St", "London"]

		const emissions = makeEmissions(STAGE2_BIO_LABELS, [
			["B-house_number", 6],
			["B-street", 5, { "B-locality": -1 }],
			["I-street", 4],
			["B-locality", 5.5, { "B-street": -1 }],
		])

		const snapshot = emissions.map((row) => [...row])
		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE2_BIO_LABELS, emissions)

		const scored = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE2_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				locality: "Paris",
				street: "London",
			},
		})

		expect(scored.gap).toBeLessThan(0)
		expect(viterbiInput.emissions).toEqual(snapshot)
	})

	it("matches folded multilingual scripts, SentencePiece subword pieces, and CJK character runs", () => {
		// Latin diacritics, sharp-s, Saint expansion, and SentencePiece subword split ("▁Red" + "mond").
		const latinTokens = ["▁St.", "▁Etienne", "▁Straße", "▁Red", "mond"]

		const latinEmissions = makeEmissions(STAGE2_BIO_LABELS, [
			["B-street", 4],
			["I-street", 4],
			["I-street", 4],
			["B-locality", 5],
			["I-locality", 5],
		])

		const latin = makeViterbiInput(STAGE2_BIO_LABELS, latinEmissions)

		const latinScore = scoreConstrainedCandidateDecode({
			viterbiInput: latin.viterbiInput,
			labels: STAGE2_BIO_LABELS,
			unconstrainedScore: latin.unconstrainedScore,
			tokens: latinTokens,
			candidateFields: {
				street: "Saint-Étienne Strasse",
				locality: "Redmond",
			},
		})

		expect(latinScore.gap).toBe(0)
		expect(latinScore.constrainedTokenCount).toBe(5)
		expect(latinScore.matchedFieldCount).toBe(2)

		// Japanese kyūjitai/shinjitai and ヶ/が folding over single-character tokens.
		const jpTokens = ["霞", "ヶ", "関"]

		const jpEmissions = makeEmissions(STAGE2_BIO_LABELS, [
			["B-locality", 5],
			["I-locality", 5],
			["I-locality", 5],
		])

		const jp = makeViterbiInput(STAGE2_BIO_LABELS, jpEmissions)

		const jpScore = scoreConstrainedCandidateDecode({
			viterbiInput: jp.viterbiInput,
			labels: STAGE2_BIO_LABELS,
			unconstrainedScore: jp.unconstrainedScore,
			tokens: jpTokens,
			candidateFields: {
				locality: "霞が関",
			},
		})

		expect(jpScore.gap).toBe(0)
		expect(jpScore.constrainedTokenCount).toBe(3)
		expect(jpScore.matchedFieldCount).toBe(1)
	})

	it("matches multi-word country names only as full phrases without constraining street words", () => {
		const tokens = ["100", "United", "Way", "Redmond", "United", "States"]

		const emissions = makeEmissions(STAGE3_BIO_LABELS, [
			["B-house_number", 5],
			["B-street", 5, { "B-country": -2 }],
			["B-street_suffix", 4],
			["B-locality", 5],
			["B-country", 5],
			["I-country", 5],
		])

		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE3_BIO_LABELS, emissions)

		const scored = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE3_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				locality: "Redmond",
				country: "United States",
			},
		})

		// Tokens "Redmond", "United", and "States" match; "United" in "United Way" stays unconstrained.
		expect(scored.gap).toBe(0)
		expect(scored.constrainedTokenCount).toBe(3)
		expect(scored.matchedFieldCount).toBe(2)
	})

	it("selects the highest-emission occurrence when a locality name repeats inside a venue", () => {
		const tokens = ["Spire", "Bristol", "Hospital", ",", "Bristol", "BS6", "6UT"]

		const emissions = makeEmissions(STAGE3_BIO_LABELS, [
			["B-venue", 5],
			["I-venue", 5, { "B-locality": -1 }],
			["I-venue", 5],
			["O", 3],
			["B-locality", 5.5],
			["B-postcode", 5],
			["I-postcode", 5],
		])

		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE3_BIO_LABELS, emissions)

		const scored = scoreConstrainedCandidateDecode({
			viterbiInput,
			labels: STAGE3_BIO_LABELS,
			unconstrainedScore,
			tokens,
			candidateFields: {
				locality: "Bristol",
			},
		})

		expect(scored.gap).toBe(0)
		expect(scored.constrainedTokenCount).toBe(1)
		expect(scored.matchedFieldCount).toBe(1)
	})

	it("runs well within sub-millisecond latency budget on a 16-token Stage 3 matrix", () => {
		const tokens = [
			"15860",
			"NE",
			"One",
			"Microsoft",
			"Way",
			",",
			"Bldg",
			"92",
			",",
			"Redmond",
			",",
			"WA",
			"98052",
			"-",
			"6399",
			"USA",
		]

		const emissions = makeEmissions(STAGE3_BIO_LABELS, [
			["B-house_number", 6],
			["B-street_prefix", 4],
			["B-street", 5],
			["I-street", 5],
			["B-street_suffix", 4.5],
			["O", 3],
			["B-unit", 4],
			["I-unit", 4],
			["O", 3],
			["B-locality", 5.5],
			["O", 3],
			["B-region", 5],
			["B-postcode", 6],
			["I-postcode", 3],
			["I-postcode", 5],
			["B-country", 5],
		])

		const { viterbiInput, unconstrainedScore } = makeViterbiInput(STAGE3_BIO_LABELS, emissions)
		const fields = { street: "NE One Microsoft Way", locality: "Redmond", region: "WA", postcode: "98052" }

		// Warm JIT before timing.
		for (let i = 0; i < 50; i++) {
			scoreConstrainedCandidateDecode({
				viterbiInput,
				labels: STAGE3_BIO_LABELS,
				unconstrainedScore,
				tokens,
				candidateFields: fields,
			})
		}

		const iterations = 200
		const start = performance.now()

		for (let i = 0; i < iterations; i++) {
			const res = scoreConstrainedCandidateDecode({
				viterbiInput,
				labels: STAGE3_BIO_LABELS,
				unconstrainedScore,
				tokens,
				candidateFields: fields,
			})

			expect(res.gap).toBe(0)
		}

		const meanMs = (performance.now() - start) / iterations

		expect(meanMs).toBeLessThan(0.5)
	})
})
