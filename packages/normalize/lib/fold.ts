// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Match-key folds: the loss-y transforms a comparison applies to both sides.
 */

import {
	decomposeHangulJamo,
	foldArabicPersian,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "@mailwoman/codex/names/script-folds"

/**
 * Lower-case, whitespace runs collapsed to one space, ends trimmed.
 *
 * The fold every string comparison applies before it compares.
 * It keeps punctuation and diacritics, so `Saint-Étienne` and `Saint-Etienne` stay distinct.
 */
export function foldCaseWhitespace(input: string): string {
	return input.toLowerCase().replaceAll(/\s+/gu, " ").trim()
}

/**
 * This function removes combining marks after NFD decomposition: `é` → `e`,
 * `ł` stays unchanged because it isn't a base plus a mark.
 *
 * Case and whitespace are untouched.
 */
export function stripCombiningMarks(input: string): string {
	return input.normalize("NFD").replaceAll(/\p{M}/gu, "")
}

/**
 * {@link foldCaseWhitespace} over the nfkc composition, with locale-aware lower-casing:
 * fullwidth and compatibility forms fold together before comparison.
 */
export function foldNFKCWhitespace(input: string): string {
	return input.normalize("NFKC").toLocaleLowerCase().replaceAll(/\s+/gu, " ").trim()
}

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/u
const HANGUL_SCRIPT_RE = /[\uAC00-\uD7A3]/u
const JAPANESE_OR_HAN_RE = /[\u3040-\u30FF\u4E00-\u9FFF\u3400-\u4DBF]/u
const LATIN_RUN_RE = /\p{Script=Latin}+/gu

/**
 * Options for {@link foldMultilingualKey}.
 *
 * @public
 */
export interface FoldMultilingualKeyOptions {
	/**
	 * When `true`, decomposes Hangul syllables into NFD Jamo sequences for Jamo-level edit matching.
	 *
	 * @defaultValue `false`
	 */
	decomposeHangul?: boolean
}

/**
 * Applies script-aware match-key folding across Latin, Arabic, Persian, Japanese, and Korean.
 *
 * Runs NFKC normalization, non-NFKD Latin folds, Latin combining-mark stripping,
 * Arabic/Persian folding, Japanese shinjitai and `ヶ`/`ケ`/`が` normalization,
 * optional Korean Hangul Jamo decomposition, lower-casing, and whitespace collapse.
 *
 * @public
 */
export function foldMultilingualKey(input: string, options: FoldMultilingualKeyOptions = {}): string {
	let text = input.normalize("NFKC")

	if (ARABIC_SCRIPT_RE.test(text)) {
		text = foldArabicPersian(text)
	}

	if (JAPANESE_OR_HAN_RE.test(text)) {
		text = foldJapaneseVariants(text)
	}

	text = text.replaceAll(LATIN_RUN_RE, (run) => stripCombiningMarks(foldLatinNonNFKD(run)))

	if (options.decomposeHangul && HANGUL_SCRIPT_RE.test(text)) {
		text = decomposeHangulJamo(text)
	}

	return foldCaseWhitespace(text)
}
