// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A model's outcome classes, read from its card's `outcomes` block
 *   (`docs/engineering/reference/outcome-kinds.mdx`): the outcome ids the `outcome_hint` input's rows
 *   and the `outcome_logits` output's classes stand for, and the definitions revision they follow.
 */

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { OutcomeProbability } from "@mailwoman/sdk/wire/geocode"

import { softmax } from "#decode/viterbi"

/**
 * How leaf outcome hints map to rows of the model's `outcome_hint` embedding table.
 *
 * - `"parent"` maps every leaf subtype (such as `natural.mountain`) to its top-level
 *   parent (`natural`) in `headClasses`, so callers never hit untrained leaf rows.
 * - `"exact"` matches `hintClasses` directly before falling back to the parent prefix before `.`.
 */
export type OutcomeHintMode = "parent" | "exact"

/**
 * The card's `outcomes` block.
 */
export interface OutcomeTable {
	/**
	 * The `mailwoman/whosonfirst-outcomes` commit the classes follow, or `null` when the card pins none.
	 */
	revision: string | null
	/**
	 * The sha256 of that revision's compiled spec, or `null` when the card pins none.
	 */
	sha256: string | null
	/**
	 * The ids the hint embedding's rows stand for, in row order.
	 */
	hintClasses: readonly string[]
	/**
	 * The ids the outcome head's classes stand for, in class order.
	 */
	headClasses: readonly string[]
	/**
	 * Hint lookup mode declared by `outcomes.hint_mode`.
	 */
	hintMode?: OutcomeHintMode
	/**
	 * Calibration temperature applied to `outcome_logits` before softmax (`logit / temperature`).
	 *
	 * @defaultValue `1`
	 */
	temperature?: number
}

/**
 * The `outcome_hint` value that states no hint: the ONNX `Gather` reads −1 as the table's last row.
 */
export const NO_OUTCOME_HINT = -1

const isStrings = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((v) => typeof v === "string")

const nullableString = (value: unknown): value is string | null => value === null || typeof value === "string"

/**
 * Validates a model card's `outcomes` value.
 * It returns `null` when the card has no such field.
 *
 * @throws When the value is present but malformed.
 */
export function parseOutcomeTable(value: unknown, source: string): OutcomeTable | null {
	if (value == null) return null

	const block = value as Record<string, unknown>

	if (
		!isStrings(block.hint_classes) ||
		!isStrings(block.head_classes) ||
		!nullableString(block.revision ?? null) ||
		!nullableString(block.sha256 ?? null)
	) {
		throw new Error(
			`model card ${source} has a malformed \`outcomes\` field — expected {revision, sha256, hint_classes: ` +
				`string[], head_classes: string[]}, got ${stringifyJSON(value)}.`
		)
	}

	const rawHintMode = block.hint_mode

	if (rawHintMode != null && rawHintMode !== "parent" && rawHintMode !== "exact") {
		throw new Error(
			`model card ${source} has a malformed \`outcomes.hint_mode\` — expected "parent" or "exact", got ${stringifyJSON(rawHintMode)}.`
		)
	}

	const rawTemperature = block.temperature

	if (
		rawTemperature != null &&
		(typeof rawTemperature !== "number" || !Number.isFinite(rawTemperature) || rawTemperature <= 0)
	) {
		throw new Error(
			`model card ${source} has a malformed \`outcomes.temperature\` — expected a positive finite number, got ${stringifyJSON(rawTemperature)}.`
		)
	}

	return {
		revision: (block.revision as string | null | undefined) ?? null,
		sha256: (block.sha256 as string | null | undefined) ?? null,
		hintClasses: block.hint_classes,
		headClasses: block.head_classes,
		...(rawHintMode != null ? { hintMode: rawHintMode } : {}),
		...(rawTemperature != null ? { temperature: rawTemperature } : {}),
	}
}

/**
 * The `outcome_hint` row for a requested outcome id.
 *
 * When `hintMode === "parent"` (or when `hintClasses.length === headClasses.length` without an explicit mode),
 * leaf subtypes such as `natural.mountain` map to their parent's index in `headClasses` (`natural`).
 *
 * In exact mode, an id the card lists maps to its row.
 * An unlisted leaf id falls back to its parent's row, and to {@linkcode NO_OUTCOME_HINT}
 * when the parent is absent too.
 *
 * A role such as `landmark` is outside the hint classes and maps to no hint.
 */
export function outcomeHintID(table: OutcomeTable | null | undefined, outcome: string | null | undefined): number {
	if (!table || !outcome) return NO_OUTCOME_HINT

	const dot = outcome.indexOf(".")
	const parentKey = dot === -1 ? outcome : outcome.slice(0, dot)

	if (
		table.hintMode === "parent" ||
		(table.hintMode == null && table.hintClasses.length === table.headClasses.length)
	) {
		const headIdx = table.headClasses.indexOf(parentKey)

		if (headIdx !== -1) return headIdx

		const hintIdx = table.hintClasses.indexOf(parentKey)

		return hintIdx === -1 ? NO_OUTCOME_HINT : hintIdx
	}

	const own = table.hintClasses.indexOf(outcome)

	if (own !== -1) return own

	if (dot === -1) return NO_OUTCOME_HINT

	const parent = table.hintClasses.indexOf(parentKey)

	return parent === -1 ? NO_OUTCOME_HINT : parent
}

/**
 * The outcome head's distribution over the card's head classes, in class order.
 *
 * Applies `table.temperature` (`logit / temperature`, defaulting to 1) before softmax.
 *
 * @throws When the head's width differs from the card's class count.
 */
export function outcomeDistribution(table: OutcomeTable, logits: readonly number[]): OutcomeProbability[] {
	if (logits.length !== table.headClasses.length) {
		throw new Error(
			`the graph's outcome_logits has ${logits.length} classes and the card's outcomes.head_classes ` +
				`${table.headClasses.length}`
		)
	}

	const temperature = table.temperature ?? 1
	const scaled = temperature === 1 ? [...logits] : logits.map((v) => v / temperature)
	const probabilities = softmax(scaled)

	return table.headClasses.map((outcome, i) => ({ outcome, probability: probabilities[i]! }))
}
