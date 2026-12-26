// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic cross-script perturbation, romanization-layer, and visitor-scenario helpers.
 */

import { decomposeHangulJamo, foldHanVariants } from "@mailwoman/codex/names/script-folds"

const KATAKANA_CHAR_RE = /[\u30A1-\u30FA\u30FC]/gu
const LATIN_WORD_RE = /[A-Za-z]{6,}/u
const CYRILLIC_WORD_RE = /[\u0410-\u044F]{5,}/u

// Minimum katakana letters required before perturbing an exonym.
const MIN_KATAKANA_PERTURB_CHARS = 4

// Minimum total characters required before dropping an interior katakana character.
const MIN_KATAKANA_DROP_CHARS = 5

// Minimum length required before applying a stacked Japanese or Taiwan romanization rule.
const MIN_ROMANIZATION_PERTURB_LEN = 4

// Minimum NFD Jamo count required before applying a single-Jamo Hangul typo.
const MIN_HANGUL_JAMO_LEN = 4

// Minimum Arabic name length required before applying an orthographic swap.
const MIN_ARABIC_PERTURB_LEN = 3

// Minimum Arabic name length required before duplicating an interior letter.
const MIN_ARABIC_DUP_LEN = 5

// Minimum Cyrillic length at which a second adjacent duplication is added beyond edit-1.
const MIN_CYRILLIC_DOUBLE_EDIT_LEN = 7

// Minimum Devanagari name length required before applying a variant swap.
const MIN_DEVANAGARI_PERTURB_LEN = 3

// Minimum Devanagari name length required before duplicating an interior character.
const MIN_DEVANAGARI_DUP_LEN = 4

// Minimum Latin word length required for a 2-edit perturbation.
const MIN_LATIN_MULTI_EDIT_LEN = 6

const JAPANESE_STACKED_ROMANIZATION_RULES: ReadonlyArray<readonly [RegExp, string]> = [
	[/shi/giu, "si"],
	[/chi/giu, "ti"],
	[/tsu/giu, "tu"],
	[/fu/giu, "hu"],
	[/ji/giu, "zi"],
	[/sha/giu, "sya"],
	[/shu/giu, "syu"],
	[/sho/giu, "syo"],
	[/ja/giu, "zya"],
	[/ju/giu, "zyu"],
	[/jo/giu, "zyo"],
	[/ō/giu, "ou"],
	[/ū/giu, "uu"],
	[/nb/giu, "mb"],
	[/np/giu, "mp"],
	[/nm/giu, "mm"],
]

const TAIWAN_STACKED_ROMANIZATION_RULES: ReadonlyArray<readonly [RegExp, string]> = [
	[/zh/giu, "jh"],
	[/x/giu, "hs"],
	[/q/giu, "ch'"],
	[/c(?=[aeiou])/giu, "ts"],
	[/t(?=[aeiou])/giu, "t'"],
	[/k(?=[aeiou])/giu, "k'"],
	[/p(?=[aeiou])/giu, "p'"],
]

const ARABIC_ORTHO_SWAPS: ReadonlyArray<readonly [string, string]> = [
	["ة", "ه"],
	["أ", "ا"],
	["إ", "ا"],
	["آ", "ا"],
	["ى", "ي"],
	["ي", "ى"],
]

const DEVANAGARI_VARIANT_SWAPS: ReadonlyArray<readonly [string, string]> = [
	["ड़", "ड"],
	["ढ़", "ढ"],
	["ी", "ि"],
	["ू", "ु"],
	["श", "स"],
	["ं", "न"],
]

const HANGUL_CODA_SWAP: Readonly<Record<string, string>> = {
	"\u11A8": "\u11AB", // ㄱ -> ㄴ
	"\u11AB": "\u11B7", // ㄴ -> ㅁ
	"\u11AF": "\u11AB", // ㄹ -> ㄴ
	"\u11B7": "\u11BC", // ㅁ -> ㅇ
	"\u11B8": "\u11B7", // ㅂ -> ㅁ
	"\u11BC": "\u11B7", // ㅇ -> ㅁ
}

const HANGUL_VOWEL_SWAP: Readonly<Record<string, string>> = {
	"\u1161": "\u1165", // ㅏ -> ㅓ
	"\u1165": "\u1161", // ㅓ -> ㅏ
	"\u1169": "\u116E", // ㅗ -> ㅜ
	"\u116E": "\u1169", // ㅜ -> ㅗ
	"\u1162": "\u1166", // ㅐ -> ㅔ
	"\u1166": "\u1162", // ㅔ -> ㅐ
}

const CYRILLIC_VOWEL_SWAP: Readonly<Record<string, string>> = {
	о: "а",
	а: "о",
	е: "и",
	и: "е",
	у: "о",
}

const LATIN_VOWEL_SWAP: Readonly<Record<string, string>> = {
	a: "e",
	e: "i",
	i: "e",
	o: "u",
	u: "o",
}

/**
 * Chinese venue names used for Scenario 1 (Chinese venue in US/EU Western addresses).
 */
export const CHINESE_WESTERN_VENUES: readonly string[] = [
	"金龍酒家",
	"翡翠軒",
	"永和豆漿",
	"鳳凰茶樓",
	"天香樓",
	"紅寶石酒家",
	"福臨門海鮮",
	"新世界茶室",
	"長城飯店",
	"東來順餐廳",
	"金鳳凰點心",
	"翠園酒樓",
]

/**
 * English venue names used for Scenario 2 (English venue in JP/TW addresses).
 */
export const ENGLISH_ASIAN_VENUES: readonly string[] = [
	"Starbucks Coffee",
	"Blue Bottle Coffee",
	"Grand Central Hotel",
	"Horizon Tech Plaza",
	"Pacific Station Lounge",
	"Metropolitan Art Museum",
	"Harbor View Bakery",
	"Sunrise Bookshop",
	"Emerald Business Tower",
	"Royal Garden Suites",
	"Central Station Terminal",
	"Summit Innovation Center",
]

/**
 * Applies a realistic katakana transliteration perturbation (long-vowel drop, nakaguro removal,
 * voiced consonant slip, or interior character drop) to a katakana exonym.
 */
export function perturbKatakanaExonym(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()
	const matches = trimmed.match(KATAKANA_CHAR_RE)

	if (!matches || matches.length < MIN_KATAKANA_PERTURB_CHARS) return null

	if (trimmed.includes("ー")) {
		const idx = trimmed.indexOf("ー")

		if (idx > 1) {
			const dropped = `${trimmed.slice(0, idx)}${trimmed.slice(idx + 1)}`

			if (dropped !== trimmed) return dropped
		}
	}

	if (trimmed.includes("ヴ")) {
		return trimmed.replace("ヴ", "ブ")
	}

	if (trimmed.includes("・")) {
		const withoutDot = trimmed.replaceAll("・", "")

		if (withoutDot !== trimmed && withoutDot.length >= MIN_KATAKANA_PERTURB_CHARS) {
			const chars = Array.from(withoutDot)
			const dropIdx = 1 + (variantSeed % (chars.length - 2))

			return `${chars.slice(0, dropIdx).join("")}${chars.slice(dropIdx + 1).join("")}`
		}
	}

	const chars = Array.from(trimmed)

	if (chars.length < MIN_KATAKANA_DROP_CHARS) return null

	const idx = 1 + (variantSeed % (chars.length - 2))
	const mutated = `${chars.slice(0, idx).join("")}${chars.slice(idx + 1).join("")}`

	return mutated !== trimmed ? mutated : null
}

function replacePreservingCase(input: string, pattern: RegExp, replacement: string): string {
	return input.replace(pattern, (match) => {
		const first = match[0]

		if (first != null && first === first.toUpperCase() && first !== first.toLowerCase()) {
			return `${replacement[0]!.toUpperCase()}${replacement.slice(1)}`
		}

		return replacement
	})
}

/**
 * Generates a stacked Japanese romanization variant (Kunrei-shiki, traditional Hepburn, or visitor typo).
 */
export function perturbJapaneseRomanization(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()

	if (trimmed.length < MIN_ROMANIZATION_PERTURB_LEN) return null

	for (let i = 0; i < JAPANESE_STACKED_ROMANIZATION_RULES.length; i++) {
		const [pattern, replacement] =
			JAPANESE_STACKED_ROMANIZATION_RULES[(variantSeed + i) % JAPANESE_STACKED_ROMANIZATION_RULES.length]!

		if (pattern.test(trimmed)) {
			const replaced = replacePreservingCase(trimmed, pattern, replacement)

			if (replaced.toLowerCase() !== trimmed.toLowerCase()) {
				return replaced
			}
		}
	}

	return perturbLatinMultiEdit(trimmed, variantSeed)
}

/**
 * Generates a stacked Taiwan romanization variant (Tongyong / Wade-Giles / hyphenation drift).
 */
export function perturbTaiwanRomanization(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()

	if (trimmed.length < MIN_ROMANIZATION_PERTURB_LEN) return null

	for (let i = 0; i < TAIWAN_STACKED_ROMANIZATION_RULES.length; i++) {
		const [pattern, replacement] =
			TAIWAN_STACKED_ROMANIZATION_RULES[(variantSeed + i) % TAIWAN_STACKED_ROMANIZATION_RULES.length]!

		if (pattern.test(trimmed)) {
			const replaced = replacePreservingCase(trimmed, pattern, replacement)

			if (replaced.toLowerCase() !== trimmed.toLowerCase()) {
				return replaced
			}
		}
	}

	return perturbLatinMultiEdit(trimmed, variantSeed)
}

/**
 * Returns the simplified Han fold of `name` when `name` contains foldable characters.
 */
export function buildHanFoldVariant(name: string): string | null {
	const trimmed = name.trim()
	const folded = foldHanVariants(trimmed)

	return folded !== trimmed ? folded : null
}

/**
 * Produces a single-Jamo Korean Hangul typo using NFD decomposition and NFC recomposition.
 */
export function perturbHangulJamo(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()
	const jamo = Array.from(decomposeHangulJamo(trimmed))

	if (jamo.length < MIN_HANGUL_JAMO_LEN) return null

	const codaPositions: number[] = []
	const vowelPositions: number[] = []

	for (let i = 0; i < jamo.length; i++) {
		const ch = jamo[i]!

		if (HANGUL_CODA_SWAP[ch] != null) {
			codaPositions.push(i)
		} else if (HANGUL_VOWEL_SWAP[ch] != null) {
			vowelPositions.push(i)
		}
	}

	if (codaPositions.length) {
		const pos = codaPositions[variantSeed % codaPositions.length]!
		const next = [...jamo]

		next[pos] = HANGUL_CODA_SWAP[next[pos]!]!
		const recomposed = next.join("").normalize("NFC")

		if (recomposed !== trimmed) return recomposed
	}

	if (vowelPositions.length) {
		const pos = vowelPositions[variantSeed % vowelPositions.length]!
		const next = [...jamo]

		next[pos] = HANGUL_VOWEL_SWAP[next[pos]!]!
		const recomposed = next.join("").normalize("NFC")

		if (recomposed !== trimmed) return recomposed
	}

	return null
}

/**
 * Applies an Arabic orthographic variant or interior letter duplication/swap.
 */
export function perturbArabicName(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()

	if (trimmed.length < MIN_ARABIC_PERTURB_LEN) return null

	for (let i = 0; i < ARABIC_ORTHO_SWAPS.length; i++) {
		const [from, to] = ARABIC_ORTHO_SWAPS[(variantSeed + i) % ARABIC_ORTHO_SWAPS.length]!

		if (trimmed.includes(from)) {
			const replaced = trimmed.replace(from, to)

			if (replaced !== trimmed) return replaced
		}
	}

	const chars = Array.from(trimmed)

	if (chars.length < MIN_ARABIC_DUP_LEN) return null

	const idx = 1 + (variantSeed % (chars.length - 2))

	return `${chars.slice(0, idx).join("")}${chars[idx]}${chars.slice(idx).join("")}`
}

/**
 * Applies a realistic Cyrillic spelling typo (vowel slip or consonant doubling).
 */
export function perturbCyrillicName(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()

	if (!CYRILLIC_WORD_RE.test(trimmed)) return null

	const chars = Array.from(trimmed)
	const swapIndices: number[] = []

	for (let i = 1; i < chars.length - 1; i++) {
		if (CYRILLIC_VOWEL_SWAP[chars[i]!] != null) {
			swapIndices.push(i)
		}
	}

	if (swapIndices.length) {
		const pos = swapIndices[variantSeed % swapIndices.length]!
		const next = [...chars]

		next[pos] = CYRILLIC_VOWEL_SWAP[next[pos]!]!

		// Apply a second adjacent duplication on longer tokens so deterministic edit-1 misses.
		if (next.length >= MIN_CYRILLIC_DOUBLE_EDIT_LEN) {
			const dupPos = Math.min(next.length - 2, pos + 1)

			next.splice(dupPos, 0, next[dupPos]!)
		}

		const out = next.join("")

		if (out !== trimmed) return out
	}

	const dupPos = 1 + (variantSeed % (chars.length - 2))

	return `${chars.slice(0, dupPos).join("")}${chars[dupPos]}${chars.slice(dupPos).join("")}`
}

/**
 * Applies a Devanagari orthographic / matra variant or consonant duplication.
 */
export function perturbDevanagariName(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()

	if (trimmed.length < MIN_DEVANAGARI_PERTURB_LEN) return null

	for (let i = 0; i < DEVANAGARI_VARIANT_SWAPS.length; i++) {
		const [from, to] = DEVANAGARI_VARIANT_SWAPS[(variantSeed + i) % DEVANAGARI_VARIANT_SWAPS.length]!

		if (trimmed.includes(from)) {
			const replaced = trimmed.replace(from, to)

			if (replaced !== trimmed) return replaced
		}
	}

	const chars = Array.from(trimmed)

	if (chars.length < MIN_DEVANAGARI_DUP_LEN) return null

	const idx = 1 + (variantSeed % (chars.length - 2))

	return `${chars.slice(0, idx).join("")}${chars[idx]}${chars.slice(idx).join("")}`
}

/**
 * Applies a deterministic 2-edit perturbation to a Latin toponym (`len >= 6`).
 *
 * Forces deterministic edit-1 recovery to miss so neural retrieval and ranker `CONFIRM` run.
 */
export function perturbLatinMultiEdit(name: string, variantSeed: number): string | null {
	const trimmed = name.trim()
	const wordMatch = LATIN_WORD_RE.exec(trimmed)

	if (!wordMatch) return null

	const word = wordMatch[0]
	const chars = Array.from(word)

	if (chars.length < MIN_LATIN_MULTI_EDIT_LEN) return null

	// Edit 1: swap a vowel in the middle of the word, or duplicate an interior consonant.
	let firstEditPos = -1

	for (let i = 1; i < chars.length - 1; i++) {
		const lower = chars[i]!.toLowerCase()

		if (LATIN_VOWEL_SWAP[lower] != null) {
			const replacement = LATIN_VOWEL_SWAP[lower]!

			chars[i] = chars[i] === lower ? replacement : replacement.toUpperCase()
			firstEditPos = i

			break
		}
	}

	if (firstEditPos === -1) {
		firstEditPos = 1 + (variantSeed % (chars.length - 3))
		chars.splice(firstEditPos, 0, chars[firstEditPos]!)
	}

	// Edit 2: transpose or drop an adjacent interior pair away from edit 1.
	const secondPos =
		firstEditPos + 2 < chars.length - 1
			? firstEditPos + 2
			: Math.max(1, Math.min(chars.length - 3, (variantSeed % (chars.length - 3)) + 1))

	if (secondPos + 1 < chars.length && chars[secondPos]!.toLowerCase() !== chars[secondPos + 1]!.toLowerCase()) {
		const tmp = chars[secondPos]!

		chars[secondPos] = chars[secondPos + 1]!
		chars[secondPos + 1] = tmp
	} else {
		chars.splice(secondPos, 1)
	}

	const mutatedWord = chars.join("")

	if (mutatedWord.toLowerCase() === word.toLowerCase()) return null

	return `${trimmed.slice(0, wordMatch.index)}${mutatedWord}${trimmed.slice(wordMatch.index + word.length)}`
}
