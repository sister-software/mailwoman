// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * POI subject detection for the `poi_query` kind.
 *
 * The lexicon is injected (`POIPhraseLookup`) so this package keeps its bitter-lesson
 * invariant (no dictionaries in-tree); the phrase table lives in `@mailwoman/poi-taxonomy`
 * and is wired in by `createRuntimePipeline` behind the `poiQueryKind` flag.
 * Spec §3.1.
 */

import type { POISpatialRelation } from "@mailwoman/core/pipeline"
import type { QueryShapeSegmentsView as QueryShapeLike } from "@mailwoman/core/pipeline/types"
import type { TextFragment } from "@mailwoman/core/tokenization/Span"
/**
 * Comma-segment ceiling for a POI-led query.
 *
 * Past it the input is a venue plus a full address (`X, 350 5th Ave, New York, NY`),
 * which the structured-address scorer should claim instead.
 */
const MAX_POI_SEGMENTS = 3

/**
 * One lexicon hit for a candidate subject phrase.
 */
export interface POIPhraseMatch {
	/**
	 * The matched subject's identifier: a `@mailwoman/poi-taxonomy` category id for
	 * `kind: "category"`, otherwise the canonical display name; `matchPOISubject`
	 * treats it opaquely and the caller interprets it per `kind`.
	 */
	categoryID: string
	matchedPhrase: string
	confidence: number
	/**
	 * How the phrase matched, or `null` when the lookup doesn't report it.
	 *
	 * `short_label` is a category label without its trailing `restaurant`, `store` or `shop`
	 * (`sushi`). {@linkcode matchPOISubject} accepts it only as a subject followed by an anchor.
	 * Such a phrase can also be a place name: `sushi`, `rice` and `german` all name WOF places.
	 *
	 * `ambiguous` marks a phrase recorded in `@mailwoman/poi-taxonomy` as spanning multiple
	 * distinct feature classes without structural or anchor context (for example, bare `exit`).
	 */
	mechanism: "exact" | "locale_normalized" | "typo" | "short_label" | "ambiguous" | null
	/**
	 * The phrase the lookup received, or `null` when the lookup doesn't report it.
	 */
	inputPhrase: string | null
	/**
	 * What `categoryID` identifies.
	 */
	kind: "category" | "brand" | "name"
	/**
	 * Wikidata QID when known, `kind: "brand"` only.
	 *
	 * It is `null` when a brand resolved using its name only, and for other kinds.
	 */
	wikidata: string | null
	/**
	 * How the caller reads several hits for one phrase.
	 *
	 * A lookup returning several hits means two different things: a phrase index
	 * returns the categories one typed phrase could name, the curated reading first
	 * (`credit union` → the `bank` rollup its synonym redirects to), while an affordance
	 * rung returns every entity kind that affords one activity in a stable enumeration.
	 * The enumeration doesn't express a preference.
	 *
	 * - `"preference"`: the hits are a preference list; {@link matchPOISubject} keeps the first.
	 *   The committed lexicon's shape.
	 * - `"set"`: this hit is one member of a set the caller must search together,
	 *   so {@link matchPOISubject} returns them all and the POI branch searches their union.
	 */
	reading: POIPhraseReading
	/**
	 * ISO 3166-1 alpha-2 countries the authority behind this hit scopes its claim to.
	 * `null` means the claim is true in every country.
	 *
	 * A scope is a statement about establishments, so it is judged against the country of
	 * the place being searched rather than the caller's locale: the locale is the lens the
	 * phrase is read through and makes no statement about where the condition is true.
	 * `matchPOISubject` returns the value unchanged.
	 * The POI intent stage binds it once the anchor has resolved.
	 */
	countryScope: readonly string[] | null
}

/**
 * How several hits for one phrase are read, as {@link POIPhraseMatch.reading} describes.
 */
export type POIPhraseReading = "preference" | "set"

/**
 * Injected phrase→category lookup, exact-phrase and locale-aware, returning `[]` on miss.
 */
export type POIPhraseLookup = (phrase: string, locale?: string) => ReadonlyArray<POIPhraseMatch>

/**
 * A span of the normalized input, with half-open character offsets.
 */
export type POIQuerySpan = TextFragment

/**
 * The subject phrase {@link matchPOISubject} chose and the lexicon hits for it.
 */
export interface POISubjectMatch {
	/**
	 * The hit the subject scores under.
	 *
	 * Always `matches[0]`, built together in one place so they cannot disagree.
	 */
	match: POIPhraseMatch
	/**
	 * Every category the subject reaches, `match` first: one entry unless the lookup
	 * returned a `"set"` {@link POIPhraseMatch.reading}, in which case it holds the
	 * whole set and the POI branch searches their union.
	 * The order is the lookup's and states no preference.
	 */
	matches: POIPhraseMatch[]
	subject: string
	subjectSpan: POIQuerySpan
	/**
	 * The relation crossing from the subject span to the anchor span.
	 */
	relation: POISpatialRelation | null
	relationSpan: POIQuerySpan | null
	/**
	 * The anchor remainder after the separator; `""` when the whole input matched.
	 */
	remainder: string
	anchorSpan: POIQuerySpan | null
}

/**
 * Anchor separator between subject and place: comma, or near/in/at/around/to/by/on,
 * scanned left-to-right until a prefix hits the lexicon.
 *
 * Linear by construction (no polynomial ReDoS): neither alternative places an unbounded
 * whitespace quantifier before its required literal, the classic `js/polynomial-redos` shape.
 * The comma alternative starts at the literal `,`.
 *
 * The anchor alternative starts at one `\s` before a fixed anchor word.
 * Every remaining quantifier is trailing and runs only after the required literal matches.
 * Each start offset does O(1) work, so `matchAll` is O(n).
 *
 * Behavior is byte-identical to the previous `\s*,\s*|\s+(?:…)\s+`, because `matchPOISubject`
 * trims both the subject and the remainder, so surrounding whitespace is redundant.
 * The leading quantifier only shifted the match start within a whitespace run, while the retained
 * trailing greedy quantifier keeps the match end and thus `matchAll`'s lastIndex identical.
 */
const ANCHOR_SEPARATOR = /,\s*|\s(near|in|at|around|to|by|on)\s+/gi

/**
 * Longest subject accepted, in tokens: eight covers compound taxonomy phrases
 * while bounding lexicon probes.
 */
const MAX_SUBJECT_TOKENS = 8

/**
 * The categories one candidate subject reaches: the whole array when the first hit reads
 * as a `"set"` ({@link POIPhraseMatch.reading}), preserved as the lookup returned it
 * and never filtered, so a rung that flagged only some members keeps every member.
 *
 * The inconsistency stays visible.
 * Otherwise, use only the first hit.
 */
function reachedMatches(hits: ReadonlyArray<POIPhraseMatch>): POIPhraseMatch[] {
	return hits[0]!.reading === "set" ? [...hits] : [hits[0]!]
}

/**
 * Natural-language command or determiner prefixes stripped only as a fallback
 * when a direct POI subject match misses and an anchor separator is present.
 *
 * Keeps `"find all the Chinese restaurants in London"` and `"show me pharmacies near 10 Downing St"`
 * working while leaving direct lexicon matches and structured addresses untouched.
 */
const NATURAL_LANGUAGE_LEAD_IN =
	/^(?:(?:please\s+)?(?:find|show(?:\s+me)?|list|search(?:\s+for)?|look\s+up|get(?:\s+me)?|where\s+(?:are|is|can\s+i\s+find))\s+(?:(?:all|any|every|some|the|a|an)\s+)*|(?:all\s+(?:the\s+)?|every\s+))/i

/**
 * Match a POI subject: the whole input, or the text before the first anchor
 * separator whose prefix hits the lexicon (≤ 8 tokens).
 *
 * Scans separators left-to-right, because a lexicon phrase may itself contain a bare separator
 * word ("walk in clinic") and the first separator isn't necessarily the right split point.
 * Returns null when the lexicon never fires, including comma-ridden full addresses
 * whose leading segment isn't a phrase.
 *
 * The winning candidate's hits are listed per {@link reachedMatches}.
 */
export function matchPOISubject(text: string, locale: string | null, lookup: POIPhraseLookup): POISubjectMatch | null {
	const trimmed = text.trim()
	const inputStart = text.indexOf(trimmed)

	if (!trimmed) return null

	const whole = lookup(trimmed, locale ?? undefined).filter((hit) => hit.mechanism !== "short_label")

	if (whole.length) {
		const matches = reachedMatches(whole)

		return {
			match: matches[0]!,
			matches,
			subject: trimmed,
			subjectSpan: { text: trimmed, start: inputStart, end: inputStart + trimmed.length },
			relation: null,
			relationSpan: null,
			remainder: "",
			anchorSpan: null,
		}
	}

	const direct = matchAnchoredPOISubject(trimmed, inputStart, locale, lookup)

	if (direct) return direct

	const leadIn = NATURAL_LANGUAGE_LEAD_IN.exec(trimmed)

	if (leadIn && leadIn[0].length < trimmed.length) {
		const stripped = trimmed.slice(leadIn[0].length).trimStart()
		const strippedStart = inputStart + (trimmed.length - stripped.length)

		if (stripped) {
			return matchAnchoredPOISubject(stripped, strippedStart, locale, lookup)
		}
	}

	return null
}

function matchAnchoredPOISubject(
	trimmed: string,
	inputStart: number,
	locale: string | null,
	lookup: POIPhraseLookup
): POISubjectMatch | null {
	for (const separator of trimmed.matchAll(ANCHOR_SEPARATOR)) {
		if (separator.index === 0) continue

		const subject = trimmed.slice(0, separator.index).trim()

		// Subjects only grow as the scan moves right, so once over budget later splits are too.
		// Whitespace-only split rather than `wordsOf`, because a comma inside a subject is real content.
		if (subject.split(/\s+/).length > MAX_SUBJECT_TOKENS) break

		const hits = lookup(subject, locale ?? undefined)

		if (!hits.length) continue

		const remainder = trimmed.slice(separator.index + separator[0].length).trim()

		if (!remainder) continue

		const subjectOffset = trimmed.slice(0, separator.index).indexOf(subject)
		const anchorOffset = trimmed.indexOf(remainder, separator.index + separator[0].length)
		const relationText = separator[1] ?? ","
		const relationOffset = separator[1] ? separator.index + separator[0].indexOf(separator[1]) : separator.index
		const matches = reachedMatches(hits)

		return {
			match: matches[0]!,
			matches,
			subject,
			subjectSpan: {
				text: subject,
				start: inputStart + subjectOffset,
				end: inputStart + subjectOffset + subject.length,
			},
			relation: relationText === "," ? "comma" : (relationText.toLowerCase() as POISpatialRelation),
			relationSpan: {
				text: relationText,
				start: inputStart + relationOffset,
				end: inputStart + relationOffset + relationText.length,
			},
			remainder,
			anchorSpan: {
				text: remainder,
				start: inputStart + anchorOffset,
				end: inputStart + anchorOffset + remainder.length,
			},
		}
	}

	return null
}

/**
 * `poi_query` confidence for a subject match, with confidence bands: a whole-input lexicon hit
 * scores 0.92 (above venue-landmark's 0.88 ceiling, because an exact phrase beats a shape heuristic)
 * and a subject plus anchor 0.9.
 *
 * The guards keep venue-led full addresses (class 2) on the structured-address path:
 * a remainder leading with a house number, or a 4+-segment input, scores 0.
 *
 * The caller runs {@link matchPOISubject} once and hands the result to this scorer,
 * {@link scorePOICategory} and {@link poiCategoryOf}, so one lexicon scan serves all three.
 */
export function scorePOIQuery(matched: POISubjectMatch | null, shape: QueryShapeLike): number {
	if (!matched) return 0

	if (matched.remainder === "") return 0.92 * matched.match.confidence

	// Venue-led full address: "X, 350 5th Ave, …" stays a structured_address parse.
	if (/^\d+\s/.test(matched.remainder)) return 0

	const segCount = shape.segments?.length ?? 1

	if (segCount > MAX_POI_SEGMENTS) return 0

	return 0.9 * matched.match.confidence
}

/**
 * Confidence band for a bare category, one notch above `poi_query`'s whole-input
 * band (0.92) so only the anchorless subset takes the top slot and every anchored
 * POI query keeps scoring `poi_query` as before.
 *
 * The coordinator's POI branch accepts both kinds, so the routing is identical either way.
 * The split exists so the marker can say "you supplied a category and no place".
 */
const POI_CATEGORY_CONFIDENCE = 0.93

/**
 * `poi_category` confidence (ROAD_TO_V9 §4.4) for a subject match: a bare taxonomy category
 * with nowhere to search, such as "tacos", "grocery store" or "drinking fountain".
 *
 * Fires only on a whole-input lexicon hit (`remainder === ""`) whose subject is a category.
 * A brand (`kind: "brand"`) is excluded because `POIPhraseMatch.categoryID`
 * then holds the brand's display name.
 *
 * That value would misrepresent the marker's `categoryID` evidence.
 */
export function scorePOICategory(matched: POISubjectMatch | null): number {
	const category = poiCategoryOf(matched)

	return category ? POI_CATEGORY_CONFIDENCE * category.confidence : 0
}

/**
 * The whole-input category hit behind a `poi_category` verdict, for the marker's evidence.
 *
 * `null` when the subject match isn't a bare category, under the same conditions
 * as {@link scorePOICategory}.
 * The shared conditions keep the score and the evidence from disagreeing.
 */
export function poiCategoryOf(matched: POISubjectMatch | null): POIPhraseMatch | null {
	if (!matched || matched.remainder !== "") return null

	if (matched.match.kind !== "category") return null

	return matched.match
}
