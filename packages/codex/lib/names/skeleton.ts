// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic multilingual phonetic and orthographic skeleton builders for street cores and gazetteer place names.
 *
 * Skeletons recover multi-edit orthographic and phonetic divergences across the 23 support targets.
 * Coverage includes Germanic/Nordic umlauts, `st`/`saint`, Romance and Polish pairs, Indic variants, Japanese, Korean, and Arabic/Persian.
 */

import {
	decomposeHangulJamo,
	expandSaintAbbreviation,
	foldArabicPersian,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "#names/script-folds"

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/u
const HANGUL_SCRIPT_RE = /[\uAC00-\uD7A3\u1100-\u11FF]/u
const JAPANESE_OR_HAN_RE = /[\u3040-\u30FF\u4E00-\u9FFF\u3400-\u4DBF]/u
const LATIN_SCRIPT_RE = /[a-z]/u

/**
 * Minimum Latin/Arabic/Cyrillic skeleton length required before index-time or query-time lookup.
 */
export const MIN_LATIN_SKELETON_LENGTH = 4

/**
 * Minimum Han/Japanese skeleton length required before index-time or query-time lookup.
 */
export const MIN_HAN_SKELETON_LENGTH = 2

/**
 * Minimum Hangul Jamo skeleton length required before index-time or query-time lookup.
 */
export const MIN_HANGUL_SKELETON_LENGTH = 4

/**
 * Reports whether `skeleton` meets the script-aware minimum length for safe lookup.
 *
 * @public
 */
export function isEligibleSkeleton(skeleton: string): boolean {
	if (!skeleton) return false

	if (HANGUL_SCRIPT_RE.test(skeleton)) {
		return [...skeleton].length >= MIN_HANGUL_SKELETON_LENGTH
	}

	if (JAPANESE_OR_HAN_RE.test(skeleton)) {
		return [...skeleton].length >= MIN_HAN_SKELETON_LENGTH
	}

	return [...skeleton].length >= MIN_LATIN_SKELETON_LENGTH
}

function foldKatakanaToHiragana(input: string): string {
	let out = ""

	for (const ch of input) {
		const code = ch.codePointAt(0)!

		out += code >= 0x30_a1 && code <= 0x30_f6 ? String.fromCodePoint(code - 0x60) : ch
	}

	return out
}

function collapseAdjacentDuplicates(input: string): string {
	let out = ""
	let prev = ""

	for (const ch of input) {
		if (ch === prev && ch !== " ") continue
		out += ch
		prev = ch
	}

	return out
}

function arabicSkeleton(input: string): string {
	const folded = foldArabicPersian(input)
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()

	return collapseAdjacentDuplicates(folded)
}

function koreanSkeleton(input: string): string {
	return decomposeHangulJamo(input.normalize("NFKC"))
		.replaceAll("\u1162", "\u1166") // ㅐ -> ㅔ
		.replaceAll("\u1164", "\u1168") // ㅒ -> ㅖ
		.replaceAll(/[\u116B\u1170]/gu, "\u116C") // ㅙ, ㅞ -> ㅚ
		.replaceAll(/[\s\-.,'’/]+/gu, "")
		.toLowerCase()
}

function japaneseHanSkeleton(input: string): string {
	const folded = foldJapaneseVariants(input.normalize("NFKC"))

	return foldKatakanaToHiragana(folded)
		.replaceAll(/[\s\-・.,'’/]+/gu, "")
		.toLowerCase()
}

function normalizeLatinBase(input: string): string {
	const expanded = expandSaintAbbreviation(input.trim())

	return foldLatinNonNFKD(expanded)
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^a-z0-9\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

function applyUniversalLatinSkeleton(text: string): string {
	return collapseAdjacentDuplicates(
		text
			// German and Nordic umlaut/digraph equivalents (`ä`/`ae`, `ö`/`ø`/`oe`, `ü`/`ue`, `å`/`aa`).
			.replaceAll("ae", "a")
			.replaceAll("oe", "o")
			.replaceAll("ue", "u")
			.replaceAll("aa", "a")
			// Indic and general vowel-digraph variants (`maarg`/`marg`, `chowk`/`chauk`).
			.replaceAll("ee", "i")
			.replaceAll("oo", "u")
			.replaceAll("ow", "au")
			// Pan-European phonetic digraphs.
			.replaceAll("ph", "f")
			.replaceAll("ck", "k")
			.replaceAll("qu", "k")
			.replaceAll("tz", "s")
			.replaceAll("dt", "t")
			.replaceAll("th", "t")
			.replaceAll("sh", "s")
			.replaceAll(/c(?=[eiy])/gu, "s")
			.replaceAll(/c(?!h)/gu, "k")
			.replaceAll("z", "s")
			.replaceAll("y", "i")
			.replaceAll("w", "v")
	)
}

function applyLocaleLatinSkeleton(text: string, locale: string): string {
	switch (locale) {
		case "es": {
			const spanish = text
				.replaceAll("ll", "y")
				.replaceAll("v", "b")
				.replaceAll(/(?<!c)h/gu, "")

			return applyUniversalLatinSkeleton(spanish)
		}

		case "fr": {
			const french = text
				.replaceAll("eau", "o")
				.replaceAll("au", "o")
				.replaceAll("ou", "u")
				.replaceAll("ai", "e")
				.replaceAll("ei", "e")
				.replaceAll(/(?<![cps])h/gu, "")

			return applyUniversalLatinSkeleton(french)
		}

		case "it": {
			const italian = text
				.replaceAll("gli", "li")
				.replaceAll("gn", "n")
				.replaceAll(/ch(?=[ei])/gu, "k")

			return applyUniversalLatinSkeleton(italian)
		}

		case "pt": {
			const portuguese = text.replaceAll(/\bh/gu, "")

			return applyUniversalLatinSkeleton(portuguese)
		}

		case "pl": {
			// Polish `ż`/`rz` -> `z` (-> `s`), `ó`/`u` -> `o`, `ch`/`h` -> `h`.
			const polish = text.replaceAll("rz", "z").replaceAll("ch", "h").replaceAll("u", "o")

			return applyUniversalLatinSkeleton(polish)
		}

		case "in": {
			// Romanized Indic aspirated stops and vowel length variants.
			const indic = text
				.replaceAll("bh", "b")
				.replaceAll("dh", "d")
				.replaceAll("gh", "g")
				.replaceAll("jh", "j")
				.replaceAll("kh", "k")

			return applyUniversalLatinSkeleton(indic)
		}

		case "de":
		case "nl":
		case "no":
		case "sv":
		case "da": {
			const germanic = text.replaceAll("ie", "i")

			return applyUniversalLatinSkeleton(germanic)
		}

		default: {
			return applyUniversalLatinSkeleton(text)
		}
	}
}

function normalizeLocaleCode(localeOrCountry: string | undefined): string {
	const code = (localeOrCountry ?? "").trim().toLowerCase()

	if (code === "se") return "sv"

	if (code === "at") return "de"

	if (code === "dk") return "da"

	return code
}

function buildSkeleton(input: string, locale?: string): string {
	const trimmed = input.trim()

	if (!trimmed) return ""

	if (ARABIC_SCRIPT_RE.test(trimmed)) {
		return arabicSkeleton(trimmed)
	}

	if (HANGUL_SCRIPT_RE.test(trimmed)) {
		return koreanSkeleton(trimmed)
	}

	if (JAPANESE_OR_HAN_RE.test(trimmed)) {
		return japaneseHanSkeleton(trimmed)
	}

	const latinBase = normalizeLatinBase(trimmed)

	if (latinBase && LATIN_SCRIPT_RE.test(latinBase)) {
		const normLocale = normalizeLocaleCode(locale)

		return normLocale ? applyLocaleLatinSkeleton(latinBase, normLocale) : applyUniversalLatinSkeleton(latinBase)
	}

	// Cyrillic, Greek, and other scripts fall back to diacritic-stripped lowercase with duplicate collapse.
	const other = trimmed
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()

	return collapseAdjacentDuplicates(other)
}

/**
 * Builds a deterministic multilingual phonetic/orthographic skeleton for a canonical street core.
 *
 * Pass the street's `StreetLocale` or ISO country code when known so locale-specific rules
 * (Spanish `b`/`v` and `ll`/`y`, Polish `ż`/`rz` and `ó`/`u`, Indic de-aspiration, French silent `h`)
 * apply consistently across index build and lookup.
 *
 * @public
 */
export function streetSkeleton(core: string, locale?: string): string {
	return buildSkeleton(core, locale)
}

/**
 * Builds a locale-independent multilingual skeleton for a gazetteer place name.
 *
 * Keeps `candidate_skel` in `candidate.db` identical whether or not a query supplies a country filter.
 *
 * @public
 */
export function placeSkeleton(name: string): string {
	return buildSkeleton(name)
}
