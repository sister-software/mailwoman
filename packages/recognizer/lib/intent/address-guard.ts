// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Postal-address negative-control guard for query-intent recognition.
 *
 *   Rejects strings and subject spans that contain postal-address grammar — leading house
 *   numbers, thoroughfare suffixes or prefixes, PO boxes, bare postcodes, decimal coordinate
 *   pairs, and venue-led comma-delimited full addresses — so postal inputs such as
 *   `"123 Coffee Shop Ln, London"` or `"Luxury Hotel Way, Las Vegas, NV"` remain on the address path.
 */

/**
 * Numeric prefixes that belong to venue qualifiers rather than house numbers
 * (`24 hour pharmacy`, `24-hour diner`, `24/7 pharmacy`, `5 star hotel`, `5-star resort`).
 */
const LEADING_NUMERIC_QUALIFIER = /^(?:24\s*(?:hours?|hrs?|\/\s*7)|24-(?:hour|hr)|[1-5][\s-]+stars?)\b/iu

/**
 * House-number prefix: one or more digits with an optional unit letter or range hyphen,
 * followed by whitespace and a street token (`123 Coffee Shop Ln`, `12A High St`, `10-12 Oak Rd`).
 */
const LEADING_HOUSE_NUMBER = /^\d{1,6}[a-z]?(?:-\d{1,6}[a-z]?)?\s+\S/iu

/**
 * PO box leaders at the start of an input or segment
 * (`PO Box 123`, `Postfach 10 01 65`, `BP 12`, `Boîte Postale 42`, `Postbus 1234`).
 */
const PO_BOX_PREFIX =
	/^(?:p\.?\s*o\.?\s*box|post\s+office\s+box|postfach|packstation|postfiliale|bo[îi]te\s+postale|casella\s+postale|postbus|postboks|bp|cs|tsa|casilla|apartado)\s+\d/iu

/**
 * Bare decimal latitude/longitude pair (`51.5074, -0.1278` or `40.7128 -74.0060`).
 */
const COORDINATE_PAIR = /^[+-]?\d{1,2}(?:\.\d+)?\s*[,\s]\s*[+-]?\d{1,3}(?:\.\d+)?$/u

/**
 * Standalone postcode shapes (5-digit ZIP, ZIP+4, UK postcode, Canadian postcode).
 */
const STANDALONE_POSTCODE = /^(?:\d{5}(?:-\d{4})?|[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}|[a-z]\d[a-z]\s*\d[a-z]\d)$/iu

/**
 * Unambiguous thoroughfare suffix words and abbreviations that mark a street name
 * regardless of whether a comma-separated locality follows.
 */
const UNAMBIGUOUS_STREET_SUFFIXES: ReadonlySet<string> = new Set([
	"st",
	"street",
	"ave",
	"avenue",
	"rd",
	"road",
	"ln",
	"lane",
	"blvd",
	"boulevard",
	"dr",
	"drive",
	"ct",
	"court",
	"pkwy",
	"parkway",
	"cir",
	"circle",
	"trl",
	"trail",
	"ter",
	"terrace",
	"hwy",
	"highway",
	"cres",
	"crescent",
	"mews",
	"aly",
	"alley",
	"pike",
	"expy",
	"expressway",
	"fwy",
	"freeway",
	"tpke",
	"turnpike",
	"plz",
	"plaza",
	"sq",
	"square",
	"xing",
	"crossing",
	"strasse",
	"straße",
	"str",
	"weg",
	"allee",
	"platz",
])

/**
 * Thoroughfare suffixes that can also appear in ordinary English prose
 * (`way`, `place`, `close`, `walk`, `row`, `run`, `loop`, `pass`, `drive`, `court`, `park`)
 * and therefore require either a following comma-separated locality/region
 * or a street-shaped multi-word head (`Luxury Hotel Way`).
 */
const CONTEXTUAL_STREET_SUFFIXES: ReadonlySet<string> = new Set([
	"way",
	"pl",
	"place",
	"close",
	"walk",
	"row",
	"run",
	"loop",
	"pass",
])

/**
 * Words that indicate `"place"` is a generic English noun rather than a street suffix
 * (`a place to eat`, `good place`, `best place`, `any place`, `nice place`).
 */
const NON_STREET_PLACE_MODIFIERS: ReadonlySet<string> = new Set([
	"a",
	"an",
	"any",
	"best",
	"good",
	"great",
	"nice",
	"my",
	"this",
	"that",
	"some",
])

/**
 * Romance-language leading thoroughfare type words (`Rue du Café`, `Calle del Hotel`, `Via Roma`).
 */
const LEADING_STREET_PREFIXES: ReadonlySet<string> = new Set([
	"rue",
	"avenue",
	"boulevard",
	"allée",
	"allee",
	"impasse",
	"chemin",
	"calle",
	"avenida",
	"carrera",
	"paseo",
	"via",
	"viale",
	"corso",
	"piazza",
	"rua",
])

/**
 * German/Dutch compound street suffixes attached directly to a stem (`Bahnhofstraße`, `Hauptstrasse`).
 */
const COMPOUND_STREET_ENDINGS = ["straße", "strasse", "gasse", "allee", "platz", "straat", "laan"] as const

/**
 * Post-suffix directional tokens (`123 Main St NW`, `Luxury Hotel Way N`).
 */
const DIRECTIONAL_TOKENS: ReadonlySet<string> = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw"])

/**
 * Suffix house number in street-first European addresses (`Bahnhofstraße 5`, `Hauptstrasse 12a`).
 */
const TRAILING_HOUSE_NUMBER = /^\d{1,6}[a-z]?(?:-\d{1,6}[a-z]?)?$/iu

/**
 * Explicit spatial or feasibility prepositions that may introduce a postal-address anchor
 * (`pharmacy near 123 Main St`, `broadband feasibility for 100 Main St`).
 */
const ANCHOR_PREPOSITION =
	/\s+(?:close\s+to|next\s+to|nearest\s+to|closest\s+to|near\s+to|near|around|within|at|by|in|for)\s+/iu

/**
 * Comma-segment threshold at or above which an input always represents a structured postal
 * address, matching the `MAX_POI_SEGMENTS + 1` boundary used by `@mailwoman/kind-classifier`.
 */
const MIN_STRUCTURED_ADDRESS_SEGMENTS = 4

/**
 * Extracts lowercase letter-and-digit words from a span, stripping edge punctuation.
 */
function stripEdgePunctuation(token: string): string {
	return token.replaceAll(/^[.,;:!?()[\]"']+|[.,;:!?()[\]"']+$/gu, "").toLowerCase()
}

/**
 * Reports whether `segment` starts with a house number rather than a numeric venue qualifier.
 *
 * @public
 */
export function hasLeadingHouseNumber(segment: string): boolean {
	const trimmed = segment.trim()

	if (!trimmed) return false

	if (LEADING_NUMERIC_QUALIFIER.test(trimmed)) return false

	return LEADING_HOUSE_NUMBER.test(trimmed)
}

/**
 * Reports whether `segment` ends with a thoroughfare suffix or begins with a Romance street prefix.
 *
 * @public
 */
export function hasStreetThoroughfareShape(segment: string, hasAdminTail = false): boolean {
	const trimmed = segment.trim()

	if (!trimmed) return false

	const rawTokens = trimmed
		.split(/\s+/u)
		.map(stripEdgePunctuation)
		.filter((token) => token.length > 0)

	if (!rawTokens.length) return false

	const first = rawTokens[0]!

	if (rawTokens.length >= 2 && LEADING_STREET_PREFIXES.has(first)) return true

	let lastIndex = rawTokens.length - 1

	if (lastIndex >= 1 && DIRECTIONAL_TOKENS.has(rawTokens[lastIndex]!)) {
		lastIndex--
	}

	if (lastIndex >= 1 && TRAILING_HOUSE_NUMBER.test(rawTokens[lastIndex]!)) {
		lastIndex--
	}

	const tail = rawTokens[lastIndex]!

	for (const ending of COMPOUND_STREET_ENDINGS) {
		if (tail.length > ending.length + 1 && tail.endsWith(ending)) return true
	}

	if (lastIndex >= 1 && UNAMBIGUOUS_STREET_SUFFIXES.has(tail)) return true

	if (lastIndex >= 1 && CONTEXTUAL_STREET_SUFFIXES.has(tail)) {
		const prev = rawTokens[lastIndex - 1]!

		if (tail === "place" && NON_STREET_PLACE_MODIFIERS.has(prev)) return false

		if (hasAdminTail) return true

		// Without a comma-separated admin tail, treat `way` and `pl` as street suffixes
		// when preceded by two or more title-like words (`Luxury Hotel Way`) or
		// when `way` isn't part of `on the way` / `by the way`.
		if (tail === "pl") return true

		if (tail === "way" && prev !== "the" && prev !== "my" && prev !== "your" && prev !== "one") {
			return lastIndex >= 2
		}
	}

	return false
}

/**
 * Reports whether `text` looks like a postal address anchor (`123 Main St`, `350 5th Ave, New York`).
 *
 * @public
 */
export function isAddressAnchorText(text: string): boolean {
	const trimmed = text.trim()

	if (!trimmed) return false

	const segments = trimmed.split(/\s*,\s*/u).filter((segment) => segment.length > 0)
	const head = segments[0] ?? trimmed

	if (hasLeadingHouseNumber(head)) return true

	if (PO_BOX_PREFIX.test(head)) return true

	return hasStreetThoroughfareShape(head, segments.length >= 2)
}

/**
 * Reports whether an entire input string contains postal-address grammar that
 * disqualifies non-address query-intent recognition.
 *
 * Doesn't reject a query whose address sits behind an explicit spatial preposition
 * (`pharmacy near 123 Main St` or `broadband feasibility for 100 Main St`).
 *
 * @public
 */
export function hasPostalAddressGrammar(text: string): boolean {
	const trimmed = text.trim()

	if (!trimmed) return false

	if (PO_BOX_PREFIX.test(trimmed)) return true

	if (COORDINATE_PAIR.test(trimmed)) return true

	if (STANDALONE_POSTCODE.test(trimmed)) return true

	const segments = trimmed.split(/\s*,\s*/u).filter((segment) => segment.length > 0)
	const firstSegment = segments[0]!

	if (hasLeadingHouseNumber(firstSegment)) return true

	// Venue-led full address: `24 Hour Fitness, 500 Market St, San Francisco, CA 94105`.
	if (segments.length >= 2 && hasLeadingHouseNumber(segments[1]!)) return true

	// Four or more comma segments always represent a structured postal address.
	if (segments.length >= MIN_STRUCTURED_ADDRESS_SEGMENTS) return true

	// When the first segment contains an explicit preposition introducing an address anchor
	// (`pharmacy near 123 Main St`, `broadband feasibility for 100 Main St`), inspect only the subject
	// before the preposition so an address anchor doesn't masquerade as a postal-only input.
	const prepMatch = ANCHOR_PREPOSITION.exec(firstSegment)

	if (prepMatch && prepMatch.index > 0) {
		const beforePrep = firstSegment.slice(0, prepMatch.index).trim()
		const afterPrep = firstSegment.slice(prepMatch.index + prepMatch[0].length).trim()

		if (isAddressAnchorText(afterPrep)) {
			return hasLeadingHouseNumber(beforePrep) || hasStreetThoroughfareShape(beforePrep, false)
		}
	}

	if (hasStreetThoroughfareShape(firstSegment, segments.length >= 2)) return true

	return false
}

/**
 * Reports whether a candidate subject span (before a spatial preposition) contains
 * street-address grammar, such as `123 Coffee Shop Ln` or `Luxury Hotel Way`.
 *
 * @public
 */
export function hasSubjectAddressGrammar(subject: string): boolean {
	const trimmed = subject.trim()

	if (!trimmed) return false

	if (PO_BOX_PREFIX.test(trimmed)) return true

	if (hasLeadingHouseNumber(trimmed)) return true

	if (hasStreetThoroughfareShape(trimmed, false)) return true

	return false
}
