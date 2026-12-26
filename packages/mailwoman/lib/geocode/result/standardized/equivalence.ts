// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Street and locality equivalence-key folding, boundary-collapse, and parenthetical
 * qualifier helpers for {@linkcode fieldsSemanticallyDiffer}.
 */

import { OFFICIAL_LANGUAGES } from "@mailwoman/codex/country/official-languages"
import { foldHanVariants, foldJapaneseVariants, foldLatinNonNFKD } from "@mailwoman/codex/names/script-folds"
import { canonicalStreetKey } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import {
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	parseStreetLocale,
	streetKeyRulesOf,
	streetLocaleForSurface,
	type StreetLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

/**
 * Matches a trailing parenthetical street qualifier of up to 32 Unicode characters.
 */
export const STREET_PAREN_QUALIFIER_RE = /\s*\([\p{L}\p{N}.,?!\s'’/-]{1,32}\)\s*$/u

const RAW_PAREN_QUALIFIER_GLOBAL_RE = /\(([\p{L}\p{N}.,?!\s'’/-]{1,32})\)/gu
const MIN_PAREN_PREFIX_TOKEN_LENGTH = 3
const GERMAN_STR_ABBREV_RE = /(^|\p{L})str\.(?=$|[\s,-])/giu
const GERMAN_GASSE_ABBREV_RE = /(^|\p{L})g\.(?=$|[\s,-])/giu
const GERMAN_PLATZ_ABBREV_RE = /(^|\p{L})pl\.(?=$|[\s,-])/giu

const LOCALITY_EXONYM_EQUIVALENCES: Readonly<Record<string, ReadonlyMap<string, string>>> = {
	LU: new Map([["luxemburg", "luxembourg"]]),
}

const QUALIFIER_CONNECTOR_WORDS: ReadonlySet<string> = new Set([
	"a",
	"as",
	"d",
	"de",
	"des",
	"du",
	"el",
	"gli",
	"il",
	"l",
	"la",
	"las",
	"le",
	"les",
	"lo",
	"los",
	"o",
	"os",
])

const JAPANESE_KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * Folds Han script variants for comparison keys without mutating display text.
 *
 * Routes Japanese inputs (countries with official language `ja` or text containing kana)
 * to {@link foldJapaneseVariants} and all other Han text to {@link foldHanVariants}.
 */
export function foldHanComparisonText(raw: string, country?: string): string {
	const official = country ? (OFFICIAL_LANGUAGES[country.trim().toUpperCase()]?.official ?? []) : []

	if (official.includes("ja") || JAPANESE_KANA_RE.test(raw)) {
		return foldJapaneseVariants(raw)
	}

	return foldHanVariants(raw)
}

/**
 * Collapses internal whitespace, hyphen, and slash boundaries while keeping spaces
 * between adjacent ASCII digits intact so separated numbers never merge.
 */
export function collapseInternalWordBoundaries(key: string): string {
	return key.replaceAll(/(?<!\d)[\s/-]+|[\s/-]+(?!\d)/gu, "")
}

function expandFrenchSaintAbbreviations(surface: string): string {
	return surface
		.replaceAll(/\bsts\.?(?=$|[\s-])/giu, "saints")
		.replaceAll(/\bste\.?(?=$|[\s-])/giu, "sainte")
		.replaceAll(/\bst\.?(?=$|[\s-])/giu, "saint")
}

/**
 * Computes {@linkcode canonicalStreetKey} after expanding French `St`/`Ste`/`Sts`
 * abbreviations on French street surfaces.
 */
export function deriveComparisonStreetKey(
	cleanSurface: string,
	locale: StreetLocale,
	country: string
): ReturnType<typeof canonicalStreetKey> {
	const official = OFFICIAL_LANGUAGES[country.trim().toUpperCase()]?.official ?? []

	const isFrenchSurface =
		locale === parseStreetLocale("fr") ||
		(official.includes("fr") && streetKeyRulesOf(locale).canonicalMorphology !== "trailing-english")

	const prepared = isFrenchSurface ? expandFrenchSaintAbbreviations(cleanSurface) : cleanSurface

	return canonicalStreetKey(prepared, locale)
}

function tokenizeQualifierText(text: string): string[] {
	return foldLatinNonNFKD(text)
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
		.split(/\s+/u)
		.filter((token) => token.length > 0)
}

function qualifierTokenListsMatch(parenTokens: readonly string[], remainderTokens: readonly string[]): boolean {
	if (!parenTokens.length || parenTokens.length !== remainderTokens.length) return false

	return parenTokens.every(
		(token, idx) =>
			remainderTokens[idx] === token ||
			(token.length >= MIN_PAREN_PREFIX_TOKEN_LENGTH && remainderTokens[idx]!.startsWith(token))
	)
}

/**
 * Reports whether extra trailing tokens on the canonical street already appear inside
 * a parenthetical qualifier in the written street or raw input.
 */
export function matchesInputParentheticalQualifier(params: {
	inputValue: string
	leftEqKey: string
	rightEqKey: string
	leftCanon: ReturnType<typeof canonicalStreetKey>
	rightCanon: ReturnType<typeof canonicalStreetKey>
	rawInput?: string
}): boolean {
	const { inputValue, leftEqKey, rightEqKey, leftCanon, rightCanon, rawInput } = params
	const combinedSource = rawInput ? `${inputValue} ${rawInput}` : inputValue
	const parenMatches = [...combinedSource.matchAll(RAW_PAREN_QUALIFIER_GLOBAL_RE)]

	if (!parenMatches.length) return false

	const remainders: string[] = []

	if (leftEqKey && rightEqKey.startsWith(`${leftEqKey} `)) {
		remainders.push(rightEqKey.slice(leftEqKey.length + 1).trim())
	}

	if (
		leftCanon.thoroughfareClass != null &&
		leftCanon.thoroughfareClass === rightCanon.thoroughfareClass &&
		leftCanon.core &&
		rightCanon.core.startsWith(`${leftCanon.core} `)
	) {
		remainders.push(rightCanon.core.slice(leftCanon.core.length + 1).trim())
	}

	if (!remainders.length) return false

	const parenTokenGroups = parenMatches
		.map((match) => tokenizeQualifierText(match[1] ?? ""))
		.filter((tokens) => tokens.length > 0)

	if (!parenTokenGroups.length) return false

	for (const remainder of remainders) {
		const remTokens = tokenizeQualifierText(remainder)
		const remContent = remTokens.filter((token) => !QUALIFIER_CONNECTOR_WORDS.has(token))

		for (const parenTokens of parenTokenGroups) {
			if (qualifierTokenListsMatch(parenTokens, remTokens)) return true

			const parenContent = parenTokens.filter((token) => !QUALIFIER_CONNECTOR_WORDS.has(token))

			if (remContent.length && qualifierTokenListsMatch(parenContent, remContent)) return true
		}
	}

	return false
}

/**
 * Folds a street string into an equivalence key with German and Nordic digraph folding.
 */
export function foldStreetEquivalenceKey(raw: string, country: string, baseLocale: StreetLocale): string {
	const official = OFFICIAL_LANGUAGES[country.trim().toUpperCase()]?.official ?? []
	const hasGerman = official.includes("de")

	const hasDanishOrNorwegian =
		official.includes("da") || official.includes("no") || official.includes("nb") || official.includes("nn")

	let surface = foldHanComparisonText(foldLatinNonNFKD(raw), country).replace(STREET_PAREN_QUALIFIER_RE, "").trim()
	const routedLocale = streetLocaleForSurface(surface, baseLocale)
	const locale = routedLocale === parseStreetLocale("und") && hasGerman ? parseStreetLocale("de") : routedLocale

	const applyGerman =
		hasGerman &&
		locale !== parseStreetLocale("fr") &&
		locale !== parseStreetLocale("it") &&
		locale !== parseStreetLocale("nl")

	if (applyGerman) {
		surface = surface
			.replaceAll(GERMAN_STR_ABBREV_RE, "$1strasse")
			.replaceAll(GERMAN_GASSE_ABBREV_RE, "$1gasse")
			.replaceAll(GERMAN_PLATZ_ABBREV_RE, "$1platz")
	}

	let key: string = normalizeStreetForKeyLocale(surface, locale)

	if (applyGerman) {
		// Unify German compound boundary contractions and ASCII umlaut digraphs.
		key = key
			.replaceAll(/s+strasse(?=$|\s)/gu, "strasse")
			.replaceAll("ue", "u")
			.replaceAll("oe", "o")
			.replaceAll("ae", "a")
	}

	if (hasDanishOrNorwegian) {
		// Unify Danish and Norwegian ASCII digraphs (`oe`/`ae`/`aa` ↔ `ø`/`æ`/`å`).
		key = key.replaceAll("oe", "o").replaceAll("ae", "a").replaceAll("aa", "a")
	}

	return key
}

/**
 * Folds a locality string into an equivalence key with saint, parish, digraph, and exonym folds.
 */
export function foldLocalityEquivalenceKey(raw: string, country?: string): string {
	// Expand `St.Valentin` / `St-Valentin` / `Ste-Marie` / `Sankt Valentin` / `pag.` before key folding.
	const preExpanded = foldHanComparisonText(foldLatinNonNFKD(raw), country)
		.replaceAll(/(^|[\s-])ste\.?(?=[\s-]|\p{L})/giu, "$1sainte ")
		.replaceAll(/(^|[\s-])st\.?(?=[\s-]|\p{L})/giu, "$1saint ")
		.replaceAll(/\bsankt\b/giu, "saint")
		.replaceAll(/\bpag\.?(?=$|[\s,])/giu, "pagasts")
		.replaceAll(/\bnov\.?(?=$|[\s,])/giu, "novads")
		.replaceAll(/[-/]+/gu, " ")

	const base = normalizeLocalityForKey(preExpanded)
	const folded = base.replaceAll("oe", "o").replaceAll("ae", "a").replaceAll("ue", "u").replaceAll("aa", "a")
	const exonyms = country ? LOCALITY_EXONYM_EQUIVALENCES[country.trim().toUpperCase()] : undefined

	return exonyms?.get(folded) ?? folded
}
