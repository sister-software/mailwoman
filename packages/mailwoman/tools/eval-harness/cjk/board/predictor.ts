// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds a CJK board predictor from a weights package directory for either a legacy
 *   character-encoder graph (`char`) or a unified `byte-stem` graph.
 */

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { createScorer } from "@mailwoman/neural/classifier/scorer"
import { type EncoderDescriptor, encodeCharUnits, parseCharVocabulary } from "@mailwoman/neural/input/char-encoder"
import { ONNXRunner } from "@mailwoman/neural/onnx/runner"
import { readDeclaredArtifactFile } from "@mailwoman/neural/weights/channels"
import { type PathBuilderLike, resolvePath } from "path-ts"

import { projectUnitLabelsToCodePoints } from "#tools/eval-harness/cjk/board/decode"
import type { BoardPredictor } from "#tools/eval-harness/cjk/board/score"

/**
 * Resolves the label set name for a CJK board run from the model card, an optional
 * CLI override, or the card's declared BIO label list.
 *
 * Cards for `byte-stem` releases omit `label_set` and declare all 49 unified labels directly,
 * so inferring the set from the tags lets the board run without a redundant flag
 * while still refusing a CLI flag that contradicts a card's declared `label_set`.
 */
export function resolveBoardLabelSet(
	card: Record<string, unknown>,
	labels: readonly string[],
	cardPath: string,
	requestedLabelSet?: string
): string {
	const cardLabelSet = typeof card.label_set === "string" ? card.label_set : null

	if (cardLabelSet && requestedLabelSet && cardLabelSet !== requestedLabelSet) {
		throw new Error(
			`--label-set ${requestedLabelSet} differs from the card's ${cardLabelSet}, which would mislabel every span`
		)
	}

	if (requestedLabelSet) return requestedLabelSet

	if (cardLabelSet) return cardLabelSet

	const tags = new Set(labels.filter((label) => label !== "O").map((label) => label.slice(label.indexOf("-") + 1)))

	if (tags.has("prefecture") && tags.has("municipality") && tags.has("locality_unit")) {
		return card.encoder === "byte-stem" ? "stage3-intl" : "stage3-cjk"
	}

	if (tags.has("prefecture") && tags.has("municipality")) return "stage3-jp"

	if (tags.has("region") && tags.has("locality")) return "stage3"

	throw new Error(`${cardPath} states no label_set; pass --label-set`)
}

export interface CreateBoardPredictorOptions {
	weights: PathBuilderLike
	card: Record<string, unknown>
	cardPath: PathBuilderLike
	encoder: EncoderDescriptor
	labels: readonly string[]
	localeHint?: string
}

function cardString(record: unknown, key: string): string | undefined {
	if (typeof record !== "object" || !record) return undefined
	const value = (record as Record<string, unknown>)[key]

	return typeof value === "string" && value && !value.startsWith("$") ? value : undefined
}

async function existingSibling(
	weightsDir: PathBuilderLike,
	candidates: ReadonlyArray<string | undefined>
): Promise<string | undefined> {
	for (const name of candidates) {
		if (!name) continue
		const candidate = resolvePath(weightsDir, name)

		if (await pathExists(candidate)) return candidate.toString()
	}

	return undefined
}

/**
 * Loads a weights package as a per-code-point {@link BoardPredictor}.
 *
 * A `char` package runs `encodeCharUnits` through `ONNXRunner.inferChars` with argmax decoding.
 * A `byte-stem` package loads through `createScorer` so every soft channel, code-unit feature,
 * hint embedding and CRF / semi-CRF decoder matches serving, then projects unit BIO labels
 * back onto the row's code points without span-proposer priors or post-decode repairs.
 */
export async function createBoardPredictor(options: CreateBoardPredictorOptions): Promise<BoardPredictor> {
	const { weights, card, cardPath, encoder, labels, localeHint } = options

	if (encoder.kind === "char") {
		if (localeHint) {
			throw new Error("--locale-hint is not supported by a char-encoder model")
		}

		const vocabularyPath = resolvePath(weights, encoder.charVocab)
		const vocabulary = parseCharVocabulary(await readLocalJSONFile(vocabularyPath), vocabularyPath.toString())
		const runner = await ONNXRunner.create(resolvePath(weights, "model.onnx"), { fixedSeqLen: encoder.maxUnits })

		return async (raw) => {
			const encoding = encodeCharUnits(raw, vocabulary, encoder)
			const { logits, numLabels } = await runner.inferChars(encoding.charIDs, encoding.attentionMask)

			if (numLabels !== labels.length) {
				throw new Error(`model.onnx emits ${numLabels} logits per unit for a ${labels.length}-label card`)
			}

			return logits.map((row) => row.indexOf(Math.max(...row)))
		}
	}

	if (encoder.kind !== "byte-stem") {
		throw new Error(`${cardPath} declares encoder "${encoder.kind}"; this board reads a char or byte-stem graph`)
	}

	const files = card.files
	const requires = card.requires as Record<string, unknown> | undefined
	const declaredAnchor = await readDeclaredArtifactFile(weights)

	const [gazetteerLexiconPath, countryLexiconPath, streetTypeLexiconPath, localitySurfaceLexiconPath] =
		await Promise.all([
			existingSibling(weights, [cardString(files, "gazetteer_lexicon"), "anchor-lexicon-v1.json"]),
			existingSibling(weights, [cardString(files, "country_lexicon"), "country-surface-lexicon-v1.json"]),
			existingSibling(weights, [
				cardString(files, "street_type_lexicon"),
				cardString(requires?.street_type, "lexicon"),
				"street-type-lexicon-v3.json",
			]),
			existingSibling(weights, [
				cardString(files, "locality_surface_lexicon"),
				cardString(requires?.locality_surface, "lexicon"),
				"locality-surface-lexicon-v7.json",
			]),
		])

	const scorer = await createScorer({
		modelPath: resolvePath(weights, "model.onnx"),
		modelCardPath: cardPath,
		...(declaredAnchor?.present ? { anchorLookupPath: declaredAnchor.path } : {}),
		...(gazetteerLexiconPath ? { gazetteerLexiconPath } : {}),
		...(countryLexiconPath ? { countryLexiconPath } : {}),
		...(streetTypeLexiconPath ? { streetTypeLexiconPath } : {}),
		...(localitySurfaceLexiconPath ? { localitySurfaceLexiconPath } : {}),
	})

	return async (raw) => {
		const trace = await scorer.traceParse(raw, {
			spanProposer: "none",
			addressSystemConventions: "off",
			caseNormalization: "preserve",
			inputMode: "fragmented",
			...(localeHint ? { localeHint } : {}),
		})

		if (trace.logits.length && trace.logits[0]!.length !== labels.length) {
			throw new Error(`model.onnx emits ${trace.logits[0]!.length} logits per unit for a ${labels.length}-label card`)
		}

		return projectUnitLabelsToCodePoints(raw, trace.pieces, trace.path, labels)
	}
}
