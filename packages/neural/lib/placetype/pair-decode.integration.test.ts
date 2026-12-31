// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The placetype-pair prior's two registered decode-order test classes: a window the
 *   prior biases stays a united BIO span through the `enforceWordConsistency` heal.
 *
 *   The prior leaves a word unchanged when the encoder is confident about it.
 *
 *   Both fixtures use the comma-free two-word "Shoreditch London" shape.
 *   They pass `probeMode: "window"` explicitly because the prior's default `"segment"` mode collapses
 *   this input to one inert segment that would never reach the decode-order behavior under test.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { describe, expect, it } from "vitest"

import { NeuralAddressClassifier, type NeuralRunner } from "#classifier"
import { DEFAULT_BYTE_WINDOW, segmentByteUnits } from "#input/byte-units"
import { STAGE2_BIO_LABELS } from "#labels"
import type { InferResult } from "#onnx-runner"
import type { PairIndexLike } from "#pair"

const byteStem = { byteWindow: DEFAULT_BYTE_WINDOW, maxLength: 128 }

/**
 * Fake runner emitting a canned logits matrix regardless of input.
 */
class FakeRunner implements NeuralRunner {
	readonly #canned: number[][]

	constructor(canned: number[][]) {
		this.#canned = canned
	}
	async inferByteStem(): Promise<InferResult> {
		return {
			logits: this.#canned,
			numLabels: this.#canned[0]?.length ?? 0,
			localeLogits: null,
			addressSystemLogits: null,
			spanScores: null,
			maxSpan: null,
		}
	}
}

function zeroRow(): number[] {
	return new Array<number>(STAGE2_BIO_LABELS.length).fill(0)
}

function col(label: string): number {
	return STAGE2_BIO_LABELS.indexOf(label as (typeof STAGE2_BIO_LABELS)[number])
}

/**
 * A minimal `PairIndexLike` resolving exactly one (child, parent) pair, at the real artifact's delta (6.0).
 */
function fixedPairIndex(
	child: string,
	parent: string,
	tag: ComponentTag,
	delta = 6,
	transitionBeta?: number
): PairIndexLike {
	return {
		delta,
		...(transitionBeta ? { transitionBeta } : {}),
		// No `parentDelta`: a parent write would move the spans these child-side decode-order
		// tests assert on for reasons unrelated to what they measure.
		probe: (c, p) => (c === child && p === parent ? { tag, parentTag: "locality" } : null),
	}
}

describe("placetype-pair prior — decode-order integration", () => {
	it("a biased multi-unit child span decodes as a united BIO span", async () => {
		const text = "North Cadbury Yeovil"
		const units = segmentByteUnits(text)
		expect(units.map((u) => u.text)).toEqual(["North", "Cadbury", "Yeovil"])

		// Weak, internally-inconsistent baseline for "North Cadbury" (B-street / B-locality at magnitude 1).
		const logits = [zeroRow(), zeroRow(), zeroRow()]
		logits[0]![col("B-street")] = 1
		logits[1]![col("B-locality")] = 1
		logits[2]![col("B-locality")] = 5

		const classifier = new NeuralAddressClassifier({
			byteStem,
			runner: new FakeRunner(logits),
		})

		const index = fixedPairIndex("north cadbury", "yeovil", "dependent_locality")

		const biased = await classifier.traceParse(text, {
			spanProposer: "none",
			placetypePair: { index, probeMode: "window" },
		})

		expect(biased.priors.find((p) => p.kind === "placetypePair")).toEqual({
			kind: "placetypePair",
			applied: true,
			probePath: "window",
			census: null,
			censusProbedParents: null,
		})

		const depLocB = col("B-dependent_locality")
		const depLocI = col("I-dependent_locality")
		expect(biased.path.slice(0, 2)).toEqual([depLocB, depLocI])
	})

	it("an encoder-confident word is NOT overridden — the encoder veto stays intact at a realistic magnitude", async () => {
		const text = "Shoreditch London"
		const units = segmentByteUnits(text)
		expect(units).toHaveLength(2)

		// A strong baseline for "Shoreditch" (B-street at magnitude 20) against the prior's
		// calibrated delta of 6.0: 20 exceeds 6, so the baseline label survives.
		const logits = [zeroRow(), zeroRow()]
		logits[0]![col("B-street")] = 20
		logits[1]![col("B-locality")] = 5

		const classifier = new NeuralAddressClassifier({ byteStem, runner: new FakeRunner(logits) })
		const index = fixedPairIndex("shoreditch", "london", "dependent_locality")

		const trace = await classifier.traceParse(text, {
			spanProposer: "none",
			placetypePair: { index, probeMode: "window" },
		})

		expect(trace.priors.find((p) => p.kind === "placetypePair")).toEqual({
			kind: "placetypePair",
			applied: true,
			probePath: "window",
			census: null,
			censusProbedParents: null,
		})

		// The bias fired, but the encoder's 20-vs-6 margin still wins the decode.
		expect(trace.path[0]).toBe(col("B-street"))
	})
})

describe("placetype-pair prior — TRANSITION-BETA chain integration (path-fusion fixture)", () => {
	/**
	 * Path-fusion lattice on byte-stem units.
	 *
	 * The emission delta (6) trails the street score (8), so `transitionBeta` flips it.
	 */
	function fusedLogits(): number[][] {
		const logits = [zeroRow(), zeroRow()]
		logits[0]![col("B-street")] = 8
		logits[1]![col("B-locality")] = 10

		return logits
	}

	it("beta-less index: the fused street path survives — byte-identity with the pre-beta decode (characterization)", async () => {
		const classifier = new NeuralAddressClassifier({ byteStem, runner: new FakeRunner(fusedLogits()) })
		const index = fixedPairIndex("shoreditch", "london", "dependent_locality")

		const trace = await classifier.traceParse("Shoreditch London", {
			spanProposer: "none",
			placetypePair: { index },
		})

		// The prior fired yet the global path stays fused — the decode a pre-transition-beta build produces.
		expect(trace.priors.find((p) => p.kind === "placetypePair")).toEqual({
			kind: "placetypePair",
			applied: true,
			probePath: "anchored",
			census: null,
			censusProbedParents: null,
		})

		expect(trace.path).toEqual([col("B-street"), col("B-locality")])
	})

	it("transitionBeta 5: the SAME lattice flips to dependent_locality, with emissions byte-identical to the beta-less run", async () => {
		const classifier = new NeuralAddressClassifier({ byteStem, runner: new FakeRunner(fusedLogits()) })

		const betaLess = await classifier.traceParse("Shoreditch London", {
			spanProposer: "none",
			placetypePair: { index: fixedPairIndex("shoreditch", "london", "dependent_locality") },
		})

		const withBeta = await classifier.traceParse("Shoreditch London", {
			spanProposer: "none",
			placetypePair: { index: fixedPairIndex("shoreditch", "london", "dependent_locality", 6, 5) },
		})

		// The child span flips whole — entry bonus at the first unit.
		expect(withBeta.path).toEqual([col("B-dependent_locality"), col("B-locality")])

		// The beta is a decoder term: the post-prior emission matrices are byte-identical across the two runs.
		// Only the transition side moved.
		expect(withBeta.emissions).toEqual(betaLess.emissions)

		// And the flip lands in the tree the user sees.
		const json = await classifier.parseJSON("Shoreditch London", {
			spanProposer: "none",
			placetypePair: { index: fixedPairIndex("shoreditch", "london", "dependent_locality", 6, 5) },
		})

		expect(json.dependent_locality).toBe("Shoreditch")
	})
})
