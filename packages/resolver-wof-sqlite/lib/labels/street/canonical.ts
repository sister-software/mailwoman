// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Build-time canonical street keys and scoped 1-edit candidate filtering.
 *
 * Unlike `normalizeStreetForKeyLocale`, which preserves language-specific street words
 * and drops apostrophes without inserting spaces, `canonicalStreetKey` maps thoroughfare types
 * into semantic classes, spaces apostrophes before stripping post-type Romance connectors,
 * and keeps distinct classes apart (`Calle Mayor` → `way mayor`, `Plaza Mayor` → `square mayor`).
 */

import { stripLeadingStreetConnector } from "@mailwoman/codex/labels/street/connectors"
import {
	isThoroughfareClass,
	type ThoroughfareClass,
	thoroughfareClassOf,
} from "@mailwoman/codex/labels/street/thoroughfare-classes"
import { AbbreviationToDirectional } from "@mailwoman/codex/us"
import { oneEditDistance } from "@mailwoman/match/comparators"

import {
	normalizeStreetForKey,
	normalizeStreetForKeyLocale,
	streetKeyRulesOf,
	streetLocaleForSurface,
	type StreetLocale,
} from "#labels/street/normalize"

/**
 * Maximum distinct streets in one postcode or locality scope that scoped 1-edit fuzzy lookup scans.
 *
 * Scopes above this cap abstain so lookups remain sub-millisecond.
 */
export const FUZZY_SCOPE_ROW_LIMIT = 1500

/**
 * Minimum character length of the proper-name core required before 1-edit fuzzy recovery activates.
 *
 * Below 5 characters a single edit collides with unrelated street names.
 */
export const MIN_FUZZY_CORE_LENGTH = 5

/**
 * Structured canonical street key derived from a raw street name and street locale.
 */
export interface CanonicalStreetKey {
	/**
	 * Build-time key stored in `street_canon`: `"<thoroughfareClass> <core>"`
	 * when a thoroughfare class was recognized, or `core` otherwise.
	 */
	key: string
	/**
	 * Semantic thoroughfare equivalence class when recognized, else `null`.
	 */
	thoroughfareClass: ThoroughfareClass | null
	/**
	 * Proper-name core with leading or trailing thoroughfare type and post-type
	 * grammatical connectors stripped.
	 */
	core: string
}

/**
 * One candidate row from `street_scope_index` or `street_alias_*` scanned during scoped 1-edit fuzzy lookup.
 */
export interface ScopedStreetAliasRow {
	street_canon: string
	street_norm: string
}

const DIRECTIONAL_WORDS: ReadonlySet<string> = new Set(
	[...AbbreviationToDirectional.values()].map((name) => name.toLowerCase().replaceAll(" ", ""))
)

/**
 * Fused German and Dutch street-type suffixes, longest first, paired with their thoroughfare class.
 *
 * A fused suffix is split only when at least 3 characters of stem precede it,
 * so standalone type words aren't reduced to empty cores.
 */
const DE_NL_FUSED_SUFFIXES: ReadonlyArray<readonly [suffix: string, cls: ThoroughfareClass]> = [
	["strasse", "way"],
	["straat", "way"],
	["platz", "square"],
	["plein", "square"],
	["gasse", "alley"],
	["steeg", "alley"],
	["allee", "avenue"],
	["laan", "avenue"],
	["gracht", "promenade"],
	["singel", "promenade"],
	["kade", "promenade"],
	["dreef", "road"],
	["weg", "road"],
	["str", "way"],
]

const MIN_FUSED_STEM_LENGTH = 3

/**
 * Minimum token count for an English street name to hold a proper name, a thoroughfare type,
 * and a trailing directional (`Main Street North`).
 */
const MIN_TOKENS_WITH_TRAILING_DIRECTIONAL = 3

/**
 * Minimum token count for a two-word leading thoroughfare type (`Rond-Point` split on its hyphen)
 * followed by at least one proper-name token.
 */
const MIN_TOKENS_FOR_TWO_WORD_LEAD_TYPE = 3

/**
 * Folds a raw Latin street string into space-separated lowercase ASCII tokens, replacing
 * apostrophes, slashes, hyphens, and punctuation with spaces before connector stripping
 * so elisions such as `d'Enric` tokenize as `["d", "enric"]`.
 */
function canonicalFoldTokens(streetRaw: string): string[] {
	const cleaned = streetRaw
		// Normalize Spanish `P.º` before stripping periods so it stays `po` (`paseo`) rather than `p o`.
		.replaceAll(/([pP])\.º/gu, "$1o")
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll("ß", "ss")
		.replaceAll("ł", "l")
		.replaceAll("đ", "d")
		.replaceAll("ð", "d")
		.replaceAll(/['’‘`ʻʼ/.,-]+/gu, " ")
		.replaceAll(/\s+/gu, " ")
		.trim()

	return cleaned ? cleaned.split(" ") : []
}

function canonicalFromTrailingEnglish(streetRaw: string, locale: StreetLocale): CanonicalStreetKey {
	const normalized = normalizeStreetForKey(streetRaw)

	if (!normalized) return { key: "", thoroughfareClass: null, core: "" }

	const tokens = normalized.split(" ").filter((t) => t.length > 0)

	if (!tokens.length) return { key: "", thoroughfareClass: null, core: "" }

	// Check the trailing thoroughfare word (last token, or second-to-last when a directional trails).
	if (tokens.length >= 2) {
		const lastIdx = tokens.length - 1

		const typeIdx =
			tokens.length >= MIN_TOKENS_WITH_TRAILING_DIRECTIONAL && DIRECTIONAL_WORDS.has(tokens[lastIdx]!)
				? lastIdx - 1
				: lastIdx

		const cls = thoroughfareClassOf(tokens[typeIdx]!, locale)

		if (cls) {
			const remaining = tokens.filter((_, idx) => idx !== typeIdx)

			if (remaining.length) {
				const core = remaining.join(" ")

				return { key: `${cls} ${core}`, thoroughfareClass: cls, core }
			}
		}
	}

	const core = tokens.join(" ")

	return { key: core, thoroughfareClass: null, core }
}

function canonicalFromGermanic(streetRaw: string, locale: StreetLocale): CanonicalStreetKey {
	const tokens = canonicalFoldTokens(streetRaw)

	if (!tokens.length) return { key: "", thoroughfareClass: null, core: "" }

	// Standalone leading type (`Straße des 17. Juni`).
	if (tokens.length >= 2) {
		const leadClass = thoroughfareClassOf(tokens[0]!, locale)

		if (leadClass) {
			const core = tokens.slice(1).join(" ")

			return { key: `${leadClass} ${core}`, thoroughfareClass: leadClass, core }
		}

		// Standalone trailing type (`Teschener Weg`).
		const tailClass = thoroughfareClassOf(tokens.at(-1)!, locale)

		if (tailClass) {
			const core = tokens.slice(0, -1).join(" ")

			return { key: `${tailClass} ${core}`, thoroughfareClass: tailClass, core }
		}
	}

	// Fused compound suffix (`Hauptstraße`, `Krankenhausstr.`, `Kalverstraat`).
	const last = tokens.at(-1)!

	for (const [suffix, cls] of DE_NL_FUSED_SUFFIXES) {
		if (last.endsWith(suffix) && last.length - suffix.length >= MIN_FUSED_STEM_LENGTH) {
			const stem = last.slice(0, -suffix.length)
			const coreTokens = [...tokens.slice(0, -1), stem]
			const core = coreTokens.join(" ")

			return { key: `${cls} ${core}`, thoroughfareClass: cls, core }
		}
	}

	const core = tokens.join(" ")

	return { key: core, thoroughfareClass: null, core }
}

/**
 * Computes the build-time canonical street key for `streetRaw` under `locale`.
 *
 * The function maps leading thoroughfare types to semantic classes from `@mailwoman/codex`.
 * Post-type grammatical connectors are stripped only immediately after a recognized
 * leading thoroughfare type and only when at least one proper-name token remains.
 *
 * Apostrophes are normalized to spaces before connector stripping so `Calle d'Enric Granados`
 * and `Carrer d'Enric Granados` both canonicalize to `way enric granados`.
 */
export function canonicalStreetKey(streetRaw: string, locale: StreetLocale): CanonicalStreetKey {
	if (!streetRaw.trim()) return { key: "", thoroughfareClass: null, core: "" }

	const effectiveLocale = streetLocaleForSurface(streetRaw, locale)
	const { canonicalMorphology } = streetKeyRulesOf(effectiveLocale)

	if (canonicalMorphology === "han") {
		const folded = String(normalizeStreetForKeyLocale(streetRaw, effectiveLocale))

		return { key: folded, thoroughfareClass: null, core: folded }
	}

	if (canonicalMorphology === "trailing-english") {
		return canonicalFromTrailingEnglish(streetRaw, effectiveLocale)
	}

	if (canonicalMorphology === "germanic-fused") {
		return canonicalFromGermanic(streetRaw, effectiveLocale)
	}

	const tokens = canonicalFoldTokens(streetRaw)

	if (!tokens.length) return { key: "", thoroughfareClass: null, core: "" }

	// Two-token hyphen-split French `Rond-Point` leading type.
	if (tokens.length >= MIN_TOKENS_FOR_TWO_WORD_LEAD_TYPE && tokens[0] === "rond" && tokens[1] === "point") {
		const coreTokens = stripLeadingStreetConnector(tokens.slice(2))
		const core = coreTokens.join(" ")

		return { key: `roundabout ${core}`, thoroughfareClass: "roundabout", core }
	}

	if (tokens.length >= 2) {
		const leadClass = thoroughfareClassOf(tokens[0]!, effectiveLocale)

		if (leadClass) {
			const coreTokens = stripLeadingStreetConnector(tokens.slice(1))
			const core = coreTokens.join(" ")

			return { key: `${leadClass} ${core}`, thoroughfareClass: leadClass, core }
		}
	}

	// No recognized leading thoroughfare type: preserve leading particles (`De Gaulle`).
	const core = tokens.join(" ")

	return { key: core, thoroughfareClass: null, core }
}

/**
 * Parses a stored `street_canon` string back into its thoroughfare class and proper-name core.
 *
 * @public
 */
export function parseCanonicalStreetKey(streetCanon: string): CanonicalStreetKey {
	const trimmed = streetCanon.trim()

	if (!trimmed) return { key: "", thoroughfareClass: null, core: "" }

	const space = trimmed.indexOf(" ")

	if (space > 0) {
		const head = trimmed.slice(0, space)
		const rest = trimmed.slice(space + 1)

		if (rest && isThoroughfareClass(head)) {
			return { key: trimmed, thoroughfareClass: head, core: rest }
		}
	}

	return { key: trimmed, thoroughfareClass: null, core: trimmed }
}

/**
 * Filters a contiguous scope scan of `street_canon` / `street_norm` rows to the
 * distinct `street_norm` candidates whose proper-name core is within 1 restricted
 * Damerau-Levenshtein edit of `queryCanon.core`.
 *
 * Abstains (returns `[]`) when `queryCanon.core.length < MIN_FUZZY_CORE_LENGTH`
 * or when `scopeRows.length > FUZZY_SCOPE_ROW_LIMIT`.
 * When the query stated a thoroughfare class, only candidates in the same class qualify.
 */
export function findFuzzyEdit1Streets(
	queryCanon: CanonicalStreetKey,
	scopeRows: readonly ScopedStreetAliasRow[]
): string[] {
	if (queryCanon.core.length < MIN_FUZZY_CORE_LENGTH) return []

	if (scopeRows.length > FUZZY_SCOPE_ROW_LIMIT) return []

	const qCore = queryCanon.core
	const qLen = qCore.length
	const qClass = queryCanon.thoroughfareClass
	const matched = new Set<string>()

	for (const row of scopeRows) {
		const cand = parseCanonicalStreetKey(row.street_canon)

		if (qClass !== null && cand.thoroughfareClass !== qClass) continue

		if (Math.abs(qLen - cand.core.length) > 1) continue

		if (oneEditDistance(qCore, cand.core) === 1) {
			matched.add(row.street_norm)
		}
	}

	return [...matched]
}

/**
 * Reports whether `streetCanon` equals `baseCanon` followed by a single trailing
 * parenthetical section disambiguator, such as `"way dampremy (ch)"` for `"way dampremy"`.
 */
export function hasTrailingParentheticalDisambiguator(streetCanon: string, baseCanon: string): boolean {
	const prefix = `${baseCanon} (`

	if (!streetCanon.startsWith(prefix) || !streetCanon.endsWith(")")) return false

	const inner = streetCanon.slice(prefix.length, -1).trim()

	return inner.length > 0 && !inner.includes("(") && !inner.includes(")")
}
