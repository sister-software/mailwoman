// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { bioLabelsOf, LABEL_SETS } from "@mailwoman/neural/labels"
import { describe, expect, it } from "vitest"

import { createBoardPredictor, resolveBoardLabelSet } from "#tools/eval-harness/cjk/board/predictor"

describe("resolveBoardLabelSet", () => {
	it("uses the card's label_set when present and refuses a conflicting CLI flag", () => {
		const labels = bioLabelsOf(LABEL_SETS["stage3-cjk"])

		expect(resolveBoardLabelSet({ label_set: "stage3-cjk" }, labels, "model-card.json")).toBe("stage3-cjk")

		expect(() => resolveBoardLabelSet({ label_set: "stage3-cjk" }, labels, "model-card.json", "stage3")).toThrow(
			/differs from the card's stage3-cjk/
		)
	})

	it("infers stage3-intl for a byte-stem card carrying the unified 49-label head without label_set", () => {
		const labels = bioLabelsOf(LABEL_SETS["stage3-intl"])

		expect(resolveBoardLabelSet({ encoder: "byte-stem" }, labels, "model-card.json")).toBe("stage3-intl")
		expect(resolveBoardLabelSet({ encoder: "char" }, labels, "model-card.json")).toBe("stage3-cjk")

		expect(resolveBoardLabelSet({ encoder: "byte-stem" }, bioLabelsOf(LABEL_SETS.stage3), "model-card.json")).toBe(
			"stage3"
		)
	})

	it("accepts an explicit CLI label-set when the card omits label_set", () => {
		const labels = bioLabelsOf(LABEL_SETS["stage3-intl"])

		expect(resolveBoardLabelSet({ encoder: "byte-stem" }, labels, "model-card.json", "stage3-cjk")).toBe("stage3-cjk")
	})

	it("throws when neither the card nor the labels identify a known label set", () => {
		expect(() => resolveBoardLabelSet({}, ["O", "B-custom", "I-custom"], "model-card.json")).toThrow(
			/states no label_set/
		)
	})
})

describe("createBoardPredictor", () => {
	it("refuses SentencePiece cards and refuses --locale-hint on char cards", async () => {
		const labels = bioLabelsOf(LABEL_SETS["stage3-cjk"])

		await expect(
			createBoardPredictor({
				weights: "packages/neural-weights-cjk",
				card: {},
				cardPath: "model-card.json",
				encoder: { kind: "sentencepiece" },
				labels,
			})
		).rejects.toThrow(/reads a char or byte-stem graph/)

		await expect(
			createBoardPredictor({
				weights: "packages/neural-weights-cjk",
				card: { encoder: "char" },
				cardPath: "model-card.json",
				encoder: { kind: "char", charVocab: "char-vocab.json", maxUnits: 96, maxUnitWidth: 7, ctxChars: 3 },
				labels,
				localeHint: "JP",
			})
		).rejects.toThrow(/--locale-hint is not supported/)
	})
})
