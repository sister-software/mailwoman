// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   One shared script-preserving name fold for the resolver's commune reconciliation,
 *   the street tier's locality comparison, region coherence and span-rescore's key guards.
 *
 *   Its own module because those would otherwise import each other for it.
 */

/**
 * Latin letters without an NFD decomposition to an ASCII base letter.
 *
 * These mappings preserve comparisons such as `Łódź` ↔ `Lodz` and `København` ↔ `Kobenhavn`
 * without dropping characters that lack a combining-mark decomposition.
 */
const NON_DECOMPOSING_LATIN: Readonly<Record<string, string>> = {
	ł: "l",
	đ: "d",
	ð: "d",
	ø: "o",
	ß: "ss",
	þ: "th",
	æ: "ae",
	œ: "oe",
	ı: "i",
	ħ: "h",
	ŧ: "t",
	ŋ: "n",
	ĳ: "ij",
}

const NON_DECOMPOSING_LATIN_PATTERN = new RegExp(`[${Object.keys(NON_DECOMPOSING_LATIN).join("")}]`, "gu")

/**
 * Case-, width-, and Latin-diacritic-insensitive fold that preserves every Unicode script.
 *
 * Strips Latin combining marks (`U+0300–U+036F`) and folds special Latin letters (`Łódź` → `lodz`).
 * Preserves non-Latin letters, digits, and script marks (`東京`, `ニューヨーク`, `Москва`, `金龍酒家`).
 */
export function foldName(s: string): string {
	return s
		.normalize("NFKC")
		.toLowerCase()
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.normalize("NFC")
		.replaceAll(NON_DECOMPOSING_LATIN_PATTERN, (ch) => NON_DECOMPOSING_LATIN[ch] ?? ch)
		.replaceAll(/[^\p{L}\p{N}\p{M}]+/gu, " ")
		.trim()
}
