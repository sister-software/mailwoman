// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Name-normalization primitives shared across the codex tables and the lexicon builders that read them.
 *
 *   They live here rather than in `core` or `normalize` because codex is the
 *   Apache-2.0 reference package.
 *   Every lookup that matches a name against a codex table already depends on it.
 *
 *   The package keeps folding rules beside the tables they fold.
 *   This placement prevents a lookup and its table from disagreeing about what counts as the same name.
 */

import {
	decomposeHangulJamo,
	expandSaintAbbreviation,
	foldArabicPersian,
	foldHanVariants,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "#names/script-folds"

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/u
const HANGUL_SCRIPT_RE = /[\uAC00-\uD7A3]/u
const JAPANESE_OR_HAN_RE = /[\u3040-\u30FF\u4E00-\u9FFF\u3400-\u4DBF]/u
const LATIN_RUN_RE = /\p{Script=Latin}[\p{Script=Latin}\p{M}]*/gu

/**
 * Options for {@linkcode foldMultilingualKey}.
 *
 * @public
 */
export interface FoldMultilingualKeyOptions {
	/**
	 * Decomposes Hangul syllables into NFD Jamo sequences for Jamo-level edit matching.
	 *
	 * @defaultValue `false`
	 */
	decomposeHangul?: boolean
	/**
	 * Selects Japanese shinjitai/kana variant folding (`"japanese"`) vs cross-CJK Han folding (`"han"`).
	 *
	 * @defaultValue `"japanese"`
	 */
	hanMode?: "japanese" | "han" | "none"
	/**
	 * Expands leading `St.`/`Ste.`/`Saint` abbreviations before folding.
	 *
	 * @defaultValue `false`
	 */
	expandSaint?: boolean
	/**
	 * Replaces non-letter/non-number punctuation runs with single spaces.
	 *
	 * @defaultValue `false`
	 */
	stripPunctuation?: boolean
}

/**
 * Applies script-preserving multilingual key folding across Latin, Arabic, Persian, Japanese, Han, and Korean.
 *
 * Runs NFKC normalization, optional Saint expansion, Arabic/Persian folding, Japanese/Han folding,
 * non-NFKD Latin folds, Latin combining-mark stripping, optional Hangul Jamo decomposition,
 * lower-casing, and whitespace collapse.
 *
 * @public
 */
export function foldMultilingualKey(input: string, options: FoldMultilingualKeyOptions = {}): string {
	let text = input.normalize("NFKC")

	if (options.expandSaint) {
		text = expandSaintAbbreviation(text)
	}

	if (ARABIC_SCRIPT_RE.test(text)) {
		text = foldArabicPersian(text)
	}

	const hanMode = options.hanMode ?? "japanese"

	if (hanMode !== "none" && JAPANESE_OR_HAN_RE.test(text)) {
		text = hanMode === "han" ? foldHanVariants(text) : foldJapaneseVariants(text)
	}

	text = text.replaceAll(LATIN_RUN_RE, (run) => foldLatinNonNFKD(run).normalize("NFKD").replaceAll(/\p{M}/gu, ""))

	if (options.decomposeHangul && HANGUL_SCRIPT_RE.test(text)) {
		text = decomposeHangulJamo(text)
	}

	text = text.toLowerCase()

	if (options.stripPunctuation) {
		text = text.replaceAll(/[^\p{L}\p{N}\p{M}\s]+/gu, " ")
	}

	return text.replaceAll(/\s+/gu, " ").trim()
}

/**
 * Options for {@linkcode foldForKey}.
 */
export interface FoldForKeyOptions {
	/**
	 * `"space"` flattens `&`, `+`, and `/` into word boundaries;
	 * `"and"` spells `&` and `+` out as `"and"`.
	 */
	ampersand: "space" | "and"
	/**
	 * When `true`, periods join apostrophes as intra-token deletions (`"S.A."` → `"sa"`).
	 */
	dropPeriods?: boolean
}

/**
 * Script-preserving match-key fold: NFKC, non-NFKD Latin + Arabic/Persian + CJK variant folds,
 * combining-mark stripping, lower-casing, intra-token punctuation deletion, connective handling,
 * and whitespace collapse while keeping every Unicode letter and digit script intact.
 */
export function foldForKey(input: string, options: FoldForKeyOptions): string {
	const base = foldMultilingualKey(input, { hanMode: "japanese" }).replaceAll(
		options.dropPeriods ? /[.'’]/gu : /['’`]/gu,
		""
	)

	const connected =
		options.ampersand === "and"
			? base.replaceAll("&", " and ").replaceAll("+", " and ")
			: base.replaceAll(/[&+/]/gu, " ")

	return connected
		.replaceAll(/[^\p{L}\p{N}\p{M}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Normalizes a single token for matching using {@linkcode foldForKey} with `ampersand: "space"`.
 */
export function normalizeAddressToken(input: string): string {
	return foldForKey(input, { ampersand: "space" })
}

/**
 * Fold a name to a lossy ASCII match key for codex table lookups.
 * Never render the result back to a user.
 */
export function foldName(s: string): string {
	return s
		.toLowerCase()
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/g, "")
		.replaceAll(/[^a-z0-9]+/g, " ")
		.trim()
}

/**
 * Normalize a word list without folding case or non-Latin scripts — `"Кыргызстан,"` and `"日本 。"`
 * survive with their content intact — for surface lexicons whose entries must remain renderable.
 * Unlike {@link foldName} this isn't a match key.
 */
export function wordNorm(s: string): string {
	return s
		.split(/\s+/)
		.map((w) => w.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
		.filter((w) => w.length)
		.join(" ")
}

/**
 * {@link wordNorm}, lower-cased — the case-insensitive lexicon key.
 */
export function wordNormLower(s: string): string {
	return wordNorm(s).toLowerCase()
}

/**
 * Fold a single token to a lowercase, diacritic-free form, leaving punctuation
 * and whitespace unchanged (unlike {@link foldName}); the shared core of the per-country
 * token matchers, each of which layers its own character filtering on top.
 */
export function foldToken(s: string): string {
	return s
		.toLowerCase()
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/g, "")
}
