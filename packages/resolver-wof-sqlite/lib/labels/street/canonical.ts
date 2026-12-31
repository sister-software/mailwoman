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
import { allowsScriptEdit1Recovery, foldLatinNonNFKD } from "@mailwoman/codex/names/script-folds"
import { AbbreviationToDirectional } from "@mailwoman/codex/us/street/directional"
import { oneEditDistance } from "@mailwoman/match/comparators"

import {
	normalizeStreetForKey,
	normalizeStreetForKeyLocale,
	splitStreetEdgeDirectionals,
	streetKeyRulesOf,
	streetLocaleForSurface,
	type StreetLocale,
} from "#labels/street/normalize"

/**
 * Schema version of {@link canonicalStreetKey}'s `street_canon` and index output.
 *
 * Version `1` covered 9 classes, and version `2` added European, Nordic, and Indic classes.
 * Version `3` adds `street_core_*`, `street_skel_*`, and non-NFKD Latin folding.
 *
 * Builders stamp `street_key_version:${STREET_KEY_VERSION}` into `layer_manifest`.
 *
 * @public
 */
export const STREET_KEY_VERSION = 3 as const

/**
 * Transformation stamp prefix written into `layer_manifest.transformations` for canonical street keys.
 *
 * @public
 */
export const STREET_KEY_VERSION_TRANSFORMATION_PREFIX = "street_key_version:" as const

/**
 * Parses the integer street-key schema version from `layer_manifest.transformations`,
 * returning `null` when the manifest predates versioned street keys.
 *
 * @public
 */
export function readStreetKeyVersion(transformations: readonly string[] | undefined): number | null {
	if (!transformations) return null

	for (const entry of transformations) {
		if (!entry.startsWith(STREET_KEY_VERSION_TRANSFORMATION_PREFIX)) continue

		const parsed = Number.parseInt(entry.slice(STREET_KEY_VERSION_TRANSFORMATION_PREFIX.length), 10)

		if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
	}

	return null
}

/**
 * Maximum streets scanned by legacy linear 1-edit lookup when `street_core_*` is absent.
 */
export const FUZZY_SCOPE_ROW_LIMIT = 1500

/**
 * Maximum rows one Pigeonhole prefix range scan reads from `street_core_*` before abstaining.
 *
 * Any range probe that returns more than this cap is treated as truncated and abstains,
 * because a truncated candidate list cannot prove uniqueness.
 *
 * @public
 */
export const PIGEONHOLE_RANGE_ROW_CAP = 256

/**
 * Maximum rows one skeleton bucket lookup reads from `street_skel_*` before abstaining.
 *
 * @public
 */
export const STREET_SKEL_ROW_CAP = 128

/**
 * Minimum character length of the proper-name core required before 1-edit fuzzy recovery activates.
 *
 * Below 5 characters a single edit collides with unrelated street names.
 */
export const MIN_FUZZY_CORE_LENGTH = 5

/**
 * Minimum character length of the proper-name core required before exact bare-core recovery activates.
 */
export const MIN_BARE_CORE_LENGTH = 2

/**
 * Candidate streets returned by {@link findBareCoreStreets} for a thoroughfare-less query core.
 */
export interface BareCoreStreetMatches {
	/**
	 * Distinct `street_norm` candidates whose canonical core equals `queryCanon.core` verbatim.
	 */
	exact: string[]
	/**
	 * Distinct `street_norm` candidates whose canonical core matches after stripping a compatible
	 * English edge directional (never overriding an explicit directional with a different one).
	 */
	directionalRelaxed: string[]
}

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
	["steenweg", "road"],
	["chaussee", "road"],
	["strasse", "way"],
	["straat", "way"],
	["gracht", "promenade"],
	["singel", "promenade"],
	["twiete", "alley"],
	["platz", "square"],
	["plein", "square"],
	["gasse", "alley"],
	["steeg", "alley"],
	["allee", "avenue"],
	["dreef", "road"],
	["steig", "alley"],
	["stieg", "alley"],
	["laan", "avenue"],
	["kade", "promenade"],
	["ring", "roundabout"],
	["damm", "promenade"],
	["ufer", "promenade"],
	["pfad", "alley"],
	["baan", "road"],
	["gang", "alley"],
	["weg", "road"],
	["str", "way"],
	["hof", "court"],
	["pad", "alley"],
]

/**
 * Fused Norwegian, Swedish, and Danish street-type suffixes, longest first,
 * paired with their thoroughfare class.
 *
 * Input tokens are already folded by {@link canonicalFoldTokens} (`å`/`ä` → `a`, `ö`/`ø` → `o`, `æ` → `ae`).
 */
const NORDIC_FUSED_SUFFIXES: ReadonlyArray<readonly [suffix: string, cls: ThoroughfareClass]> = [
	["boulevarden", "boulevard"],
	["esplanaden", "promenade"],
	["promenaden", "promenade"],
	["motorvegen", "highway"],
	["motorveien", "highway"],
	["motorvagen", "highway"],
	["motorvejen", "highway"],
	["landsvagen", "road"],
	["landevejen", "road"],
	["terrassen", "promenade"],
	["boulevard", "boulevard"],
	["ringvegen", "roundabout"],
	["ringveien", "roundabout"],
	["ringvagen", "roundabout"],
	["ringvejen", "roundabout"],
	["esplanad", "promenade"],
	["promenad", "promenade"],
	["motorveg", "highway"],
	["motorvei", "highway"],
	["motorvag", "highway"],
	["motorvej", "highway"],
	["landsvag", "road"],
	["landevej", "road"],
	["terrasse", "promenade"],
	["plassen", "square"],
	["platsen", "square"],
	["pladsen", "square"],
	["bryggen", "promenade"],
	["stranden", "promenade"],
	["granden", "alley"],
	["svingen", "roundabout"],
	["stredet", "way"],
	["straede", "way"],
	["straket", "way"],
	["brauten", "road"],
	["sloyfen", "roundabout"],
	["slingan", "roundabout"],
	["stubben", "alley"],
	["ringveg", "roundabout"],
	["ringvei", "roundabout"],
	["ringvag", "roundabout"],
	["ringvej", "roundabout"],
	["alleen", "avenue"],
	["bakken", "road"],
	["brygga", "promenade"],
	["brygge", "promenade"],
	["stranda", "promenade"],
	["strand", "promenade"],
	["torget", "square"],
	["torvet", "square"],
	["smuget", "alley"],
	["ringen", "roundabout"],
	["gangen", "alley"],
	["stigen", "trail"],
	["kroken", "roundabout"],
	["sloyfa", "roundabout"],
	["sloyfe", "roundabout"],
	["slinga", "roundabout"],
	["brauta", "road"],
	["strede", "way"],
	["gatan", "way"],
	["gaten", "way"],
	["gaden", "way"],
	["vegen", "road"],
	["veien", "road"],
	["vagen", "road"],
	["vejen", "road"],
	["plass", "square"],
	["plats", "square"],
	["plads", "square"],
	["stien", "trail"],
	["allen", "avenue"],
	["grand", "alley"],
	["bakke", "road"],
	["braut", "road"],
	["sving", "roundabout"],
	["tunet", "court"],
	["leden", "road"],
	["kajen", "promenade"],
	["faret", "trail"],
	["gutua", "lane"],
	["strak", "way"],
	["gata", "way"],
	["gate", "way"],
	["gade", "way"],
	["torg", "square"],
	["torv", "square"],
	["alle", "avenue"],
	["smug", "alley"],
	["ring", "roundabout"],
	["gang", "alley"],
	["stig", "trail"],
	["krok", "roundabout"],
	["kaia", "promenade"],
	["veg", "road"],
	["vei", "road"],
	["vag", "road"],
	["vej", "road"],
	["sti", "trail"],
	["tun", "court"],
	["kai", "promenade"],
	["kaj", "promenade"],
]

const ENGLISH_ROUTE_TYPE_WORDS: ReadonlySet<string> = new Set([
	"highway",
	"hwy",
	"road",
	"rd",
	"route",
	"rte",
	"interstate",
	"turnpike",
	"tpke",
	"parkway",
	"pkwy",
	"freeway",
	"fwy",
	"expressway",
	"expy",
	"motorway",
	"mtwy",
	"cth",
	"sth",
	"ush",
	"cr",
	"sr",
])

const ENGLISH_COUNTY_PREFIXES: ReadonlySet<string> = new Set(["county", "cty"])
const ENGLISH_COUNTY_ROUTE_ABBREVS: ReadonlySet<string> = new Set(["cth", "cr"])
const NUMERIC_ROUTE_DESIGNATOR = /^\d+[a-z]?(?:[/-]\d+[a-z]?)*$/u
const LETTER_ROUTE_DESIGNATOR = /^[a-z]{1,2}$/u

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
	const cleaned = foldLatinNonNFKD(
		streetRaw
			// Normalize Spanish `P.º` before stripping periods so it stays `po` (`paseo`) rather than `p o`.
			.replaceAll(/([pP])\.º/gu, "$1o")
	)
		.normalize("NFKD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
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

		// Check numbered or lettered routes where the thoroughfare type precedes the route designator
		// (`State Highway 35`, `US Highway 18`, `County Road K`, `County Road A North`, `CTH CW`).
		const routeTypeIdx = typeIdx - 1

		if (routeTypeIdx >= 0) {
			const routeTypeToken = tokens[routeTypeIdx]!
			const designator = tokens[typeIdx]!

			const isLetterCountyRoute =
				LETTER_ROUTE_DESIGNATOR.test(designator) &&
				(ENGLISH_COUNTY_ROUTE_ABBREVS.has(routeTypeToken) ||
					(routeTypeIdx >= 1 && ENGLISH_COUNTY_PREFIXES.has(tokens[routeTypeIdx - 1]!)))

			if (
				ENGLISH_ROUTE_TYPE_WORDS.has(routeTypeToken) &&
				(NUMERIC_ROUTE_DESIGNATOR.test(designator) || isLetterCountyRoute)
			) {
				const routeClass = thoroughfareClassOf(routeTypeToken, locale)

				if (routeClass) {
					const remaining = tokens.filter((_, idx) => idx !== routeTypeIdx)

					if (remaining.length) {
						const core = remaining.join(" ")

						return { key: `${routeClass} ${core}`, thoroughfareClass: routeClass, core }
					}
				}
			}
		}
	}

	const core = tokens.join(" ")

	return { key: core, thoroughfareClass: null, core }
}

function canonicalFromFused(
	streetRaw: string,
	locale: StreetLocale,
	fusedSuffixes: ReadonlyArray<readonly [suffix: string, cls: ThoroughfareClass]>
): CanonicalStreetKey {
	const tokens = canonicalFoldTokens(streetRaw)

	if (!tokens.length) return { key: "", thoroughfareClass: null, core: "" }

	// Standalone leading type (`Straße des 17. Juni`).
	if (tokens.length >= 2) {
		const leadClass = thoroughfareClassOf(tokens[0]!, locale)

		if (leadClass) {
			const core = tokens.slice(1).join(" ")

			return { key: `${leadClass} ${core}`, thoroughfareClass: leadClass, core }
		}

		// Standalone trailing type (`Teschener Weg`, `Niels Brandtzægs veg`).
		const tailClass = thoroughfareClassOf(tokens.at(-1)!, locale)

		if (tailClass) {
			const core = tokens.slice(0, -1).join(" ")

			return { key: `${tailClass} ${core}`, thoroughfareClass: tailClass, core }
		}
	}

	// Fused compound suffix (`Hauptstraße`, `Kurfürstendamm`, `Kalverstraat`, `Abelværvegen`, `Drottninggatan`).
	const last = tokens.at(-1)!

	for (const [suffix, cls] of fusedSuffixes) {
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
		return canonicalFromFused(streetRaw, effectiveLocale, DE_NL_FUSED_SUFFIXES)
	}

	if (canonicalMorphology === "nordic-fused") {
		return canonicalFromFused(streetRaw, effectiveLocale, NORDIC_FUSED_SUFFIXES)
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

function normalizeCanonicalCoreBoundaries(core: string): string {
	return core.replaceAll(/-+/gu, " ").replaceAll(/\s+/gu, " ").trim()
}

/**
 * Reports whether two canonical street keys agree on both an explicit thoroughfare class
 * and their proper-name core after aligning hyphen-versus-space token boundaries.
 *
 * Aligns English trailing-type cores (which preserve hyphens, such as `marie-victorin`)
 * with Romance and Germanic cores (which split hyphens to spaces, such as `marie victorin`)
 * while keeping omitted thoroughfare classes, directional tokens, and numeric tokens distinct.
 *
 * @public
 */
export function canonicalStreetsEquivalent(left: CanonicalStreetKey, right: CanonicalStreetKey): boolean {
	if (left.thoroughfareClass == null || right.thoroughfareClass == null) return false

	if (left.thoroughfareClass !== right.thoroughfareClass) return false

	const leftCore = normalizeCanonicalCoreBoundaries(left.core)
	const rightCore = normalizeCanonicalCoreBoundaries(right.core)

	return Boolean(leftCore && rightCore && leftCore === rightCore)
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
 * Filters a scope scan of `street_canon` and `street_norm` rows to the distinct
 * `street_norm` candidates whose proper-name core equals `queryCanon.core`.
 *
 * When `allowEdgeDirectionalStrip` is set, compatible English edge directionals also qualify.
 * Runs only when `queryCanon.thoroughfareClass === null`.
 *
 * Abstains whenever `scopeRows.length > rowLimit` because a truncated scan cannot prove uniqueness.
 */
export function findBareCoreStreets(
	queryCanon: CanonicalStreetKey,
	scopeRows: readonly ScopedStreetAliasRow[],
	options?: {
		allowEdgeDirectionalStrip?: boolean
		rowLimit?: number
	}
): BareCoreStreetMatches {
	const empty: BareCoreStreetMatches = { exact: [], directionalRelaxed: [] }

	if (queryCanon.thoroughfareClass !== null) return empty

	const qCore = queryCanon.core

	if (qCore.length < MIN_BARE_CORE_LENGTH) return empty

	const limit = options?.rowLimit ?? FUZZY_SCOPE_ROW_LIMIT

	// A truncated candidate scan cannot prove uniqueness.
	if (scopeRows.length > limit) return empty

	const allowDirStrip = Boolean(options?.allowEdgeDirectionalStrip)
	const qSplit = allowDirStrip ? splitStreetEdgeDirectionals(qCore) : null
	const qHasBothDirs = Boolean(qSplit?.leading && qSplit?.trailing)
	const qDir = qSplit ? (qSplit.leading ?? qSplit.trailing) : null

	const exact = new Set<string>()
	const swappedSameDir = new Set<string>()
	const bareOrAddedDir = new Set<string>()
	let hasConflictingDirectional = false

	for (const row of scopeRows) {
		const cand = parseCanonicalStreetKey(row.street_canon)

		if (cand.core === qCore) {
			exact.add(row.street_norm)

			continue
		}

		if (!allowDirStrip || !qSplit || qHasBothDirs || qSplit.base.length < MIN_BARE_CORE_LENGTH) continue

		const cSplit = splitStreetEdgeDirectionals(cand.core)

		if (cSplit.leading && cSplit.trailing) continue

		if (cSplit.base !== qSplit.base) continue

		const cDir = cSplit.leading ?? cSplit.trailing

		if (qDir !== null && cDir !== null && qDir !== cDir) {
			hasConflictingDirectional = true

			continue
		}

		if (qDir !== null && cDir === qDir) {
			swappedSameDir.add(row.street_norm)
		} else {
			bareOrAddedDir.add(row.street_norm)
		}
	}

	// When the caller stated a directional, skip the bare base if a conflicting directional exists in scope.
	const directionalRelaxed =
		qDir !== null
			? swappedSameDir.size
				? [...swappedSameDir]
				: hasConflictingDirectional
					? []
					: [...bareOrAddedDir]
			: [...bareOrAddedDir]

	return { exact: [...exact], directionalRelaxed }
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

		if (!allowsScriptEdit1Recovery(qCore, cand.core)) continue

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

const MAX_UNICODE_CODE_POINT = 0x10_ff_ff
const SURROGATE_START = 0xd8_00
const SURROGATE_AFTER_END = 0xe0_00

/**
 * Reverses `text` by Unicode code points without splitting surrogate pairs.
 *
 * Used for `rev_flag = 1` keys in `street_core_postcode` and `street_core_locality`.
 *
 * @public
 */
export function reverseCodePoints(text: string): string {
	return Array.from(text).toReversed().join("")
}

/**
 * Computes the Pigeonhole prefix length `floor((L - 1) / 2)` for `coreLength` code points.
 *
 * Because `2k < L`, every 1-edit Damerau-Levenshtein operation leaves either the first `k`
 * or the last `k` code points untouched, including midpoint transpositions.
 *
 * @public
 */
export function pigeonholePrefixLength(coreLength: number): number {
	return Math.floor((coreLength - 1) / 2)
}

/**
 * Computes the exclusive UTF-8 scalar-value upper bound for `col >= prefix AND col < upper`.
 *
 * Returns `null` when every code point in `prefix` equals `U+10FFFF`.
 *
 * @public
 */
export function prefixUpperBound(prefix: string): string | null {
	const chars = Array.from(prefix)

	for (let i = chars.length - 1; i >= 0; i--) {
		const cp = chars[i]!.codePointAt(0)!

		if (cp < MAX_UNICODE_CODE_POINT) {
			const next = cp + 1 === SURROGATE_START ? SURROGATE_AFTER_END : cp + 1

			return chars.slice(0, i).join("") + String.fromCodePoint(next)
		}
	}

	return null
}

/**
 * Forward and reverse Pigeonhole prefix range bounds for querying `street_core_*` on `core`.
 */
export interface PigeonholePrefixBounds {
	forwardPrefix: string
	forwardUpper: string | null
	reversePrefix: string
	reverseUpper: string | null
}

/**
 * Computes forward (`rev_flag = 0`) and reverse (`rev_flag = 1`) prefix bounds for `core`.
 *
 * Returns `null` when `core` has fewer than {@link MIN_FUZZY_CORE_LENGTH} code points.
 *
 * @public
 */
export function pigeonholeCorePrefixes(core: string): PigeonholePrefixBounds | null {
	const chars = Array.from(core)

	if (chars.length < MIN_FUZZY_CORE_LENGTH) return null

	const k = pigeonholePrefixLength(chars.length)
	const forwardPrefix = chars.slice(0, k).join("")

	const reversePrefix = chars
		.slice(chars.length - k)
		.toReversed()
		.join("")

	return {
		forwardPrefix,
		forwardUpper: prefixUpperBound(forwardPrefix),
		reversePrefix,
		reverseUpper: prefixUpperBound(reversePrefix),
	}
}
