// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	isBIOValidSequence,
	isValidBIOStart,
	isValidBIOTransition,
	projectTrellisTrace,
	reconstructPathToCell,
	solveTrellis,
	type ViterbiTrellisTrace,
} from "#pipeline/viterbi/engine"
import {
	buildReadingSegments,
	classifyHypotheticalReading,
	describeBIOViolation,
	humanizeBIOTag,
	humanizeCellAction,
	rankCompetingReadings,
} from "#pipeline/viterbi/readings"

/**
 * Real scores captured from `NeuralAddressClassifier.traceParse("Saint Petersburg FL", { queryShape })`.
 */
const SAINT_PETERSBURG_TRACE: ViterbiTrellisTrace = {
	text: "Saint Petersburg FL",
	pieces: [
		{ piece: "Saint", start: 0, end: 5 },
		{ piece: "Petersburg", start: 6, end: 16 },
		{ piece: "FL", start: 17, end: 19 },
	],
	labels: ["O", "B-locality", "I-locality", "B-region", "B-country"],
	logits: [
		[-2.07, 6.84, 0.05, -0.1, 0.5],
		[-1.94, -0.01, 7.51, 0.21, 0.4],
		[-2.34, 0.23, -0.15, 7.09, 0.3],
	],
	emissions: [
		[-2.07, 8.84, 0.05, -0.1, 0.5],
		[-1.94, -0.01, 9.51, 0.21, 0.4],
		[-2.34, 0.23, -0.15, 7.09, 0.3],
	],
	path: [1, 2, 3],
	priors: [{ kind: "queryShape", applied: true }],
}

describe("BIO validity rules", () => {
	test("rejects starting with I-* and jumping from O or mismatched B-* into I-*", () => {
		expect(isValidBIOStart("B-locality")).toBe(true)
		expect(isValidBIOStart("O")).toBe(true)
		expect(isValidBIOStart("I-locality")).toBe(false)

		expect(isValidBIOTransition("B-locality", "I-locality")).toBe(true)
		expect(isValidBIOTransition("I-locality", "I-locality")).toBe(true)
		expect(isValidBIOTransition("O", "I-locality")).toBe(false)
		expect(isValidBIOTransition("B-region", "I-locality")).toBe(false)

		expect(isBIOValidSequence(["B-locality", "I-locality", "B-region"])).toBe(true)
		expect(isBIOValidSequence(["O", "I-locality", "B-region"])).toBe(false)
		expect(isBIOValidSequence(["I-locality", "B-region"])).toBe(false)
	})
})

describe("projectTrellisTrace and solveTrellis", () => {
	test("decodes the default real Saint Petersburg FL trace and preserves prior deltas", () => {
		const projected = projectTrellisTrace(SAINT_PETERSBURG_TRACE, { maxTags: 4 })

		expect(projected.tokens).toEqual(["Saint", "Petersburg", "FL"])
		expect(projected.tags).toEqual(["B-locality", "I-locality", "B-region", "O"])
		expect(projected.hasPriorDelta).toBe(true)
		expect(projected.appliedPriors).toEqual(["queryShape"])
		expect(projected.perturbationTarget?.token).toBe("Saint")
		expect(projected.perturbationTarget?.tag).toBe("O")

		const withPriors = solveTrellis(projected, { maskEnabled: true, usePriors: true })
		const withoutPriors = solveTrellis(projected, { maskEnabled: true, usePriors: false })

		expect(withPriors.bestTags).toEqual(["B-locality", "I-locality", "B-region"])
		expect(withPriors.bestIsBIOValid).toBe(true)
		expect(withPriors.bestScore).toBeCloseTo(8.84 + 9.51 + 7.09, 5)

		expect(withPriors.decodedSpans).toEqual([
			{ tag: "locality", text: "Saint Petersburg" },
			{ tag: "region", text: "FL" },
		])

		expect(withoutPriors.bestScore).toBeCloseTo(6.84 + 7.51 + 7.09, 5)
		expect(withPriors.bestScore - withoutPriors.bestScore).toBeCloseTo(4, 5)
	})

	test("keeps a BIO-valid global path when mild perturbation breaks Greedy argmax", () => {
		const projected = projectTrellisTrace(SAINT_PETERSBURG_TRACE, { maxTags: 4 })
		const outsideIndex = projected.tags.indexOf("O")

		// Push Saint's O emission above B-locality (8.84) while still below the B+I continuation margin.
		const result = solveTrellis(projected, {
			maskEnabled: true,
			usePriors: true,
			perturbation: { tokenIndex: 0, tagIndex: outsideIndex, value: 12 },
		})

		expect(result.greedyTags).toEqual(["O", "I-locality", "B-region"])
		expect(result.greedyIsBIOValid).toBe(false)

		expect(result.bestTags).toEqual(["B-locality", "I-locality", "B-region"])
		expect(result.bestIsBIOValid).toBe(true)
		expect(result.bestScore).toBeCloseTo(8.84 + 9.51 + 7.09, 5)
	})

	test("forces O -> B-locality under extreme perturbation when BIO mask is ON, vs illegal O -> I-locality when OFF", () => {
		const projected = projectTrellisTrace(SAINT_PETERSBURG_TRACE, { maxTags: 4 })
		const outsideIndex = projected.tags.indexOf("O")

		const masked = solveTrellis(projected, {
			maskEnabled: true,
			usePriors: true,
			perturbation: { tokenIndex: 0, tagIndex: outsideIndex, value: 20 },
		})

		const unmasked = solveTrellis(projected, {
			maskEnabled: false,
			usePriors: true,
			perturbation: { tokenIndex: 0, tagIndex: outsideIndex, value: 20 },
		})

		expect(masked.bestTags).toEqual(["O", "B-region", "B-region"])
		expect(masked.bestIsBIOValid).toBe(true)
		expect(masked.bestScore).toBeCloseTo(20 + 0.21 + 7.09, 5)

		expect(unmasked.bestTags).toEqual(["O", "I-locality", "B-region"])
		expect(unmasked.bestIsBIOValid).toBe(false)
		expect(unmasked.bestScore).toBeCloseTo(20 + 9.51 + 7.09, 5)
	})

	test("ranks competing valid and BIO-blocked readings with plain-English labels", () => {
		const projected = projectTrellisTrace(SAINT_PETERSBURG_TRACE, { maxTags: 4 })
		const outsideIndex = projected.tags.indexOf("O")
		const perturbation = { tokenIndex: 0, tagIndex: outsideIndex, value: 11.2 }

		const solved = solveTrellis(projected, { maskEnabled: true, usePriors: true, perturbation })
		const readings = rankCompetingReadings(projected, solved, { maskEnabled: true, usePriors: true, perturbation })

		expect(readings).toHaveLength(3)
		expect(readings[0]?.status).toBe("winner")

		expect(readings[0]?.segments).toEqual([
			{ text: "Saint Petersburg", role: "City", tag: "locality", isOutside: false, isBroken: false },
			{ text: "FL", role: "State", tag: "region", isOutside: false, isBroken: false },
		])

		expect(readings[0]?.priorSharePercent).toBeGreaterThan(0)

		expect(readings[1]?.status).toBe("blocked")
		expect(readings[1]?.blockReason).toContain("Petersburg")
		expect(readings[1]?.segments[1]?.isBroken).toBe(true)

		expect(readings[2]?.status).toBe("runner-up")
		expect(readings[2]?.isBIOValid).toBe(true)

		expect(humanizeBIOTag("B-locality", projected.tags).label).toBe("City (start)")
		expect(humanizeBIOTag("I-locality", projected.tags).label).toBe("City (cont.)")
		expect(humanizeBIOTag("B-region", projected.tags).label).toBe("State")

		expect(describeBIOViolation(["Saint", "Petersburg", "FL"], ["O", "I-locality", "B-region"])).toContain(
			"ignored word"
		)

		expect(readings[0]?.classification.label).toBe("City + State")
		expect(readings[1]?.classification.label).toBe("Invalid grammar")
		expect(readings[2]?.classification.label).toBe("Two cities (no state)")

		const singleCity = classifyHypotheticalReading(
			["Saint", "Petersburg", "FL"],
			["B-locality", "I-locality", "I-locality"]
		)

		expect(singleCity.label).toBe("Single city name")

		const droppedState = classifyHypotheticalReading(["Saint", "Petersburg", "FL"], ["B-locality", "I-locality", "O"])

		expect(droppedState.label).toBe("City only")
		expect(droppedState.detail).toContain("FL")

		const pathToLastCityCont = reconstructPathToCell(solved.dp, 2, projected.tags.indexOf("I-locality"))

		expect(pathToLastCityCont).toEqual([0, 1, 1])
		expect(humanizeCellAction("B-locality", projected.tags)).toBe("Start city")
		expect(humanizeCellAction("I-locality", projected.tags)).toBe("Join city")
		expect(humanizeCellAction("O", projected.tags)).toBe("Ignore word")

		expect(buildReadingSegments(["Saint", "Petersburg", "FL"], ["O", "I-locality", "B-region"])[1]?.text).toBe(
			"…Petersburg"
		)
	})
})
