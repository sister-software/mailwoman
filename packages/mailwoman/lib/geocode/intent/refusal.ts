// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Early geocode refusals for thing queries and structural non-address inputs.
 */

import { QueryIntentCode, type QueryIntentMarker, type QueryKindResult } from "@mailwoman/core/pipeline"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const REFUSAL_KINDS: ReadonlySet<string> = new Set(["poi_query", "poi_category", "near_me"])

/**
 * Bare secondary-unit, PO-box, building, boarding-point, terminal, or egress fragments
 * carrying no street, locality, postcode, or country anchor.
 */
const UNANCHORED_FRAGMENT_RE =
	/^(?:(?:p\.?\s*o\.?\s*box|post\s+office\s+box)(?:\s+[#a-z0-9-]+)?|(?:suite|ste|apt|apartment|unit|room|rm|floor|fl|bldg|building|wing|box|gate|terminal|entrance|sortie|ausgang|ausfahrt)\s+[#a-z0-9-]{1,8}|(?:flat|locker)\s+(?:#?\d[a-z0-9-]{0,7}|[a-z])|mezzanine(?:\s+(?:north|south|east|west|#?\d[a-z0-9-]{0,7}|[a-z]))?|interno\s+[#a-z0-9-]{1,8}(?:\s+scala\s+[#a-z0-9-]{1,8})?|(?:north|south|east|west)\s+(?:gate|entrance)(?:\s+only)?|entrance|sortie|ausgang|ausfahrt)$/iu

/**
 * Bare form or programming sentinel strings such as `null`, `undefined`, `N/A`, `TBD`,
 * `unknown`, `none`, or `sample text`, plus whitespace-separated sequences of them.
 */
const PLACEHOLDER_SENTINEL_RE =
	/^(?:(?:null|undefined|nan|nil|void|n\/a|tbd|tba|unknown|none|sample\s+text)(?:\s+(?:null|undefined|nan|nil|void|n\/a|tbd|tba|unknown|none))*)$/iu

/**
 * Zero-only numeric placeholder runs such as `00000`, `0000`, `0`, or `-0`.
 */
const ZERO_ONLY_NUMERIC_RE = /^-?0+(?:[\s-]0+)*$/u

/**
 * Non-postal numeric strings: 16-digit payment card groups and currency amounts
 * (with optional trailing 3-letter ISO currency code).
 */
const NON_POSTAL_NUMERIC_RE =
	/^(?:\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}|[$€£¥]\s*\d[\d,]*(?:\.\d{1,2})?(?:\s+[A-Z]{3})?)$/u

/**
 * Bare network URLs (`http://`, `https://`, `ftp://`) with no whitespace or accompanying address.
 */
const BARE_URL_RE = /^(?:https?|ftp):\/\/\S+$/iu

/**
 * Structured software vulnerability identifiers (`CVE-YYYY-NNNN...`), whose trailing
 * numeric segment otherwise collides with 4–5 digit postal codes.
 */
const CVE_IDENTIFIER_RE = /^cve-\d{4}-\d{4,}$/iu

/**
 * Classic QWERTY keyboard-row mash tokens.
 */
const KEYBOARD_ROW_MASH_RE = /(?:^|\s)(?:qwerty(?:uiop)?|asdfgh(?:jkl)?|zxcvbn(?:m)?|qazwsx|wsxedc)(?:\s|$)/iu

/**
 * Seven or more consecutive ASCII consonants with zero vowels (`a, e, i, o, u, y`).
 *
 * Checked against all primary places with `population >= 1,000` in `candidate.db`: zero matches.
 */
const LONG_CONSONANT_MASH_RE = /(?:^|\s)[b-df-hj-np-tv-xz]{7,}(?:\s|$)/iu

/**
 * Minimum word count for a digit-free terminal-punctuated prose sentence to abstain.
 */
const MIN_PROSE_SENTENCE_WORDS = 10

const TERMINAL_SENTENCE_PUNCT_RE = /[.?!]$/u

const HAS_DIGIT_RE = /\d/u

const HAS_LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u

interface NonAddressRule {
	readonly reason: string
	readonly mechanism: string
	readonly message: string
	readonly matches: (trimmed: string) => boolean
}

const NON_ADDRESS_RULES: readonly NonAddressRule[] = [
	{
		reason: "no_alphanumeric",
		mechanism: "non_address:no_alphanumeric",
		message: "The input contains no letters or digits and cannot name a place or address.",
		matches: (trimmed) => !HAS_LETTER_OR_DIGIT_RE.test(trimmed),
	},
	{
		reason: "unanchored_fragment",
		mechanism: "non_address:unanchored_fragment",
		message:
			"The input names only an unanchored secondary unit, PO box, building, or egress label with no street, locality, or postal anchor.",
		matches: (trimmed) => UNANCHORED_FRAGMENT_RE.test(trimmed),
	},
	{
		reason: "placeholder_sentinel",
		mechanism: "non_address:placeholder_sentinel",
		message: "The input is a bare placeholder sentinel rather than a geographic place or address.",
		matches: (trimmed) => PLACEHOLDER_SENTINEL_RE.test(trimmed),
	},
	{
		reason: "zero_only_numeric",
		mechanism: "non_address:zero_only_numeric",
		message: "The input contains only zero digits and is not a deliverable postal code.",
		matches: (trimmed) => ZERO_ONLY_NUMERIC_RE.test(trimmed),
	},
	{
		reason: "non_postal_numeric",
		mechanism: "non_address:non_postal_numeric",
		message: "The input matches a non-postal numeric format (payment card or currency amount).",
		matches: (trimmed) => NON_POSTAL_NUMERIC_RE.test(trimmed),
	},
	{
		reason: "bare_url",
		mechanism: "non_address:bare_url",
		message: "The input is a bare URL rather than a postal address.",
		matches: (trimmed) => BARE_URL_RE.test(trimmed),
	},
	{
		reason: "structured_identifier",
		mechanism: "non_address:structured_identifier",
		message: "The input is a structured software identifier rather than a postal address.",
		matches: (trimmed) => CVE_IDENTIFIER_RE.test(trimmed),
	},
	{
		reason: "keyboard_mash",
		mechanism: "non_address:keyboard_mash",
		message: "The input contains keyboard-mash gibberish rather than a place name.",
		matches: (trimmed) => KEYBOARD_ROW_MASH_RE.test(trimmed) || LONG_CONSONANT_MASH_RE.test(trimmed),
	},
	{
		reason: "prose_sentence",
		mechanism: "non_address:prose_sentence",
		message: "The input is a long digit-free prose sentence rather than a postal address.",
		matches: (trimmed) =>
			!HAS_DIGIT_RE.test(trimmed) &&
			TERMINAL_SENTENCE_PUNCT_RE.test(trimmed) &&
			trimmed.split(/\s+/u).length >= MIN_PROSE_SENTENCE_WORDS,
	},
]

/**
 * Returns refusal markers when `input` matches a structural non-address pattern,
 * or `null` when geocoding should proceed normally.
 */
export function nonAddressRefusalMarkers(input: string): QueryIntentMarker[] | null {
	const trimmed = input.trim()

	if (!trimmed) return null

	for (const rule of NON_ADDRESS_RULES) {
		if (rule.matches(trimmed)) {
			return [
				{
					kind: "vague",
					code: QueryIntentCode.NonAddressInput,
					mechanism: rule.mechanism,
					message: rule.message,
					evidence: { reason: rule.reason },
				},
			]
		}
	}

	return null
}

/**
 * The check itself: the abstention's markers when the query is a thing-query, else null (geocode proceeds).
 */
export async function thingQueryRefusalMarkers(
	classifyKind: (
		input: { raw: string; normalized: string },
		shape: ReturnType<typeof computeQueryShape>
	) => Promise<QueryKindResult>,
	parseInput: string
): Promise<QueryIntentMarker[] | null> {
	const verdict = await classifyKind({ raw: parseInput, normalized: parseInput }, computeQueryShape(parseInput))

	if (!REFUSAL_KINDS.has(verdict.kind)) return null

	const markers = [...(verdict.intentMarkers ?? [])]

	if (!markers.length) {
		markers.push({
			kind: verdict.kind,
			code: "poi_category",
			mechanism: "kind:poi_query",
			message:
				"The query asks for a kind of place rather than an address — the address lanes abstain. " +
				"Use the POI search surface (the pipeline's poiIntent stage / poi_search) for an answer.",
			evidence: null,
		})
	}

	return markers
}
