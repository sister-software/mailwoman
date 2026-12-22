// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Internal scalar, folding, and script-pattern helpers for the calibrated GBDT candidate ranker.
 */

import {
	expandSaintAbbreviation,
	foldArabicPersian,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "@mailwoman/codex/names/script-folds"

const EMBED_COSINE_ROUND_SCALE = 1000

/**
 * Unicode script detection regex table shared by `detectRankerScript`.
 */
export const RANKER_SCRIPT_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
	["Latin", /\p{Script=Latin}/u],
	["Cyrillic", /\p{Script=Cyrillic}/u],
	["Arabic", /\p{Script=Arabic}/u],
	["Han", /\p{Script=Han}/u],
	["Hiragana", /\p{Script=Hiragana}/u],
	["Katakana", /\p{Script=Katakana}/u],
	["Hangul", /\p{Script=Hangul}/u],
	["Devanagari", /\p{Script=Devanagari}/u],
	["Bengali", /\p{Script=Bengali}/u],
	["Tamil", /\p{Script=Tamil}/u],
	["Telugu", /\p{Script=Telugu}/u],
	["Gujarati", /\p{Script=Gujarati}/u],
	["Kannada", /\p{Script=Kannada}/u],
	["Malayalam", /\p{Script=Malayalam}/u],
	["Gurmukhi", /\p{Script=Gurmukhi}/u],
	["Greek", /\p{Script=Greek}/u],
	["Hebrew", /\p{Script=Hebrew}/u],
	["Thai", /\p{Script=Thai}/u],
	["Armenian", /\p{Script=Armenian}/u],
	["Georgian", /\p{Script=Georgian}/u],
]

/**
 * Clamps a finite embedding cosine into `[-1, 1]` and rounds it to `1e-3`.
 *
 * Removes `int8` quantization overshoot (`1.0002..1.0007`) so trees cannot split on noise above `1.0`.
 */
export function normalizeEmbedCosine(raw: number | null | undefined): number | null {
	if (typeof raw !== "number" || !Number.isFinite(raw)) return null

	const clamped = Math.max(-1, Math.min(1, raw))

	return Math.round(clamped * EMBED_COSINE_ROUND_SCALE) / EMBED_COSINE_ROUND_SCALE
}

/**
 * Rounds an embedding cosine delta to `1e-3`.
 */
export function roundEmbedDelta(delta: number): number {
	return Math.round(delta * EMBED_COSINE_ROUND_SCALE) / EMBED_COSINE_ROUND_SCALE
}

/**
 * Folds a candidate or query span for deterministic similarity comparison across scripts.
 */
export function foldForRankerComparison(text: string): string {
	const expanded = expandSaintAbbreviation(text.normalize("NFKC"))
	const folded = foldJapaneseVariants(foldArabicPersian(foldLatinNonNFKD(expanded)))

	return folded
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Normalizes a postcode string for exact equality and same-postcode counts.
 */
export function normalizePostcodeToken(raw: string | null | undefined): string | null {
	if (raw == null) return null

	const cleaned = raw
		.trim()
		.toUpperCase()
		.replaceAll(/[\s-]+/gu, "")

	return cleaned.length ? cleaned : null
}

/**
 * Maps a nullable boolean agreement flag into `1`, `-1`, or `0`.
 */
export function agreementToNumber(value: boolean | null | undefined): number {
	if (value === true) return 1

	if (value === false) return -1

	return 0
}

/**
 * Clamps a numeric probability value into `[0, 1]`.
 */
export function clampUnit(value: number): number {
	if (!Number.isFinite(value)) return 0

	if (value < 0) return 0

	if (value > 1) return 1

	return value
}

/**
 * Finds the maximum element in `values` excluding `skipIndex`.
 */
export function bestOtherValue(values: readonly number[], skipIndex: number): number {
	let best = Number.NEGATIVE_INFINITY

	for (let j = 0; j < values.length; j++) {
		if (j !== skipIndex && values[j]! > best) {
			best = values[j]!
		}
	}

	return best
}
