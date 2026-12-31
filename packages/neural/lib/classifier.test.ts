// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests that tracing leaves the parse unchanged and that the trace's decode explanation
 *   adds up to the score the decoder computed, with a stub runner whose logits vary by piece.
 */

import { buildAddressTree } from "@mailwoman/core/decoder"
import { mulberry32 } from "@mailwoman/core/math/random"
import { describe, expect, it } from "vitest"

import { NeuralAddressClassifier, type NeuralRunner } from "#classifier"
import { scoreConstrainedCandidateDecode, type CachedViterbiDecodeState } from "#decode/constrained"
import { DECODE_TERMS, type DecodeTermValues } from "#decode/explanation"
import type { NeuralParseTrace } from "#decode/trace"
import { buildBIOEndMask, buildBIOStartMask, buildBIOTransitionMask, viterbi } from "#decode/viterbi"
import { DEFAULT_BYTE_WINDOW } from "#input/byte-units"
import { STAGE2_BIO_LABELS } from "#labels"

const ADDRESSES = [
	"Apt 4B, 12 Main Street, Springfield",
	"350 5th Ave, New York, NY 10118",
	"10 Rue de Rivoli, 75004 Paris",
	"Wilmslow Road, Didsbury, Manchester, M20 2QZ",
	"PO Box 190, Gaborone, Botswana",
]

const byteStem = { byteWindow: DEFAULT_BYTE_WINDOW, maxLength: 128 }

/**
 * Logits drawn from a generator seeded by each unit's bytes, so a decode has several spans.
 */
const runner: NeuralRunner = {
	async inferByteStem(units) {
		return {
			logits: units.map((unit) => {
				let seed = 1

				for (const byte of unit.bytes) {
					seed = Math.imul(seed, 31) + byte
				}

				const random = mulberry32(seed >>> 0)

				return STAGE2_BIO_LABELS.map(() => (random() - 0.5) * 8)
			}),
			numLabels: STAGE2_BIO_LABELS.length,
			localeLogits: null,
			addressSystemLogits: null,
			spanScores: null,
			maxSpan: null,
		}
	},
}

function termTotal(values: DecodeTermValues): number {
	return DECODE_TERMS.reduce((total, term) => total + values[term], 0)
}

describe.each([
	{ name: "default priors", classifier: new NeuralAddressClassifier({ byteStem, runner }) },
	{
		name: "a pinned conventions mask",
		classifier: new NeuralAddressClassifier({ byteStem, runner, addressSystemConventions: "fr" }),
	},
	{ name: "argmax decoding", classifier: new NeuralAddressClassifier({ byteStem, runner, decode: "argmax" }) },
])("NeuralAddressClassifier with $name", ({ classifier }) => {
	it.each(ADDRESSES)("parses %s identically with tracing on and off", async (address) => {
		const tree = await classifier.parse(address)
		const trace = await classifier.traceParse(address)

		expect(buildAddressTree(trace.text, trace.tokens, { country: trace.containmentCountry })).toEqual(tree)
		await expect(classifier.parse(address)).resolves.toEqual(tree)
	})

	it.each(ADDRESSES)("hands %s's trace to `onTrace` from the decode that builds the tree", async (address) => {
		const traces: NeuralParseTrace[] = []
		const tree = await classifier.parse(address, { onTrace: (buildTrace) => void traces.push(buildTrace()) })

		expect(traces).toEqual([await classifier.traceParse(address)])
		expect(tree).toEqual(await classifier.parse(address))
	})

	it("returns the tree when the receiver of `onTrace` builds no trace", async () => {
		const tree = await classifier.parse(ADDRESSES[0]!, { onTrace: () => {} })

		expect(tree).toEqual(await classifier.parse(ADDRESSES[0]!))
	})

	it.each(ADDRESSES)("explains %s with terms that sum to the decoder's score and margins", async (address) => {
		const trace = await classifier.traceParse(address)
		const explanation = trace.explanation!

		expect(termTotal(explanation.decodedTerms)).toBeCloseTo(explanation.decoderScore, 6)

		if (trace.decode === "viterbi") {
			const labels = STAGE2_BIO_LABELS

			const { path, score } = viterbi({
				emissions: trace.emissions,
				transitions: buildBIOTransitionMask(labels),
				startTransitions: buildBIOStartMask(labels),
				endTransitions: buildBIOEndMask(labels),
			})

			expect(path).toEqual(trace.path)
			expect(explanation.decoderScore).toBe(score)
		}

		expect(explanation.spans.flatMap((span) => span.labels)).toEqual(trace.path.map((k) => trace.labels[k]))

		for (const span of explanation.spans) {
			expect(termTotal(span.termMargins!)).toBeCloseTo(span.margin!, 6)
		}

		const applied = trace.priors.filter((prior) => prior.applied).map((prior) => prior.kind)

		for (const entry of explanation.ledger) {
			expect(applied).toContain(entry.prior)
		}
	})
})

it("returns a null explanation for empty input", async () => {
	expect((await new NeuralAddressClassifier({ byteStem, runner }).traceParse("")).explanation).toBeNull()
})

it("omits span scores on default Viterbi parse and requests them on traceParse", async () => {
	const seenOpts: Array<{ includeSpanScores?: boolean; includeAddressSystemLogits?: boolean } | undefined> = []

	const spyRunner: NeuralRunner = {
		async inferByteStem(units, byteWindow, a, g, c, e, runOpts) {
			seenOpts.push(runOpts)

			return runner.inferByteStem!(units, byteWindow, a, g, c, e, runOpts)
		},
	}

	const classifier = new NeuralAddressClassifier({ byteStem, runner: spyRunner })

	await classifier.parse(ADDRESSES[0]!)
	await classifier.traceParse(ADDRESSES[0]!)

	expect(seenOpts[0]).toMatchObject({ includeSpanScores: false, includeAddressSystemLogits: false })
	expect(seenOpts[1]).toMatchObject({ includeSpanScores: true, includeAddressSystemLogits: false })
})

it("hands cached Viterbi decode state to onViterbiDecodeState without building a full trace", async () => {
	const classifier = new NeuralAddressClassifier({ byteStem, runner })
	const captured: CachedViterbiDecodeState[] = []

	const tree = await classifier.parse(ADDRESSES[1]!, {
		onViterbiDecodeState: (state) => {
			captured.push(state)
		},
	})

	expect(tree).toEqual(await classifier.parse(ADDRESSES[1]!))
	expect(captured).toHaveLength(1)

	const state = captured[0]!
	const trace = await classifier.traceParse(ADDRESSES[1]!)

	expect(state.viterbiInput.emissions).toEqual(trace.emissions)
	expect(state.unconstrainedScore).toBe(trace.explanation!.decoderScore)
	expect(state.tokens).toEqual(trace.pieces.map((p) => p.piece))

	const constrained = scoreConstrainedCandidateDecode({
		viterbiInput: state.viterbiInput,
		labels: state.labels,
		unconstrainedScore: state.unconstrainedScore,
		tokens: state.tokens,
		candidateFields: { locality: "New York", postcode: "10118" },
	})

	expect(constrained.gap).toBeLessThanOrEqual(0)
	expect(constrained.constrainedTokenCount).toBeGreaterThan(0)
})
