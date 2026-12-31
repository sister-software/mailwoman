// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Venue attribute, tier, price, rating, and hours qualifier extraction.
 *
 *   Peels leading and trailing grammatical qualifiers from a venue subject phrase
 *   (`"luxury hotel"`, `"cheap sushi"`, `"24 hour pharmacy"`, `"5-star luxury hotel"`, `"pharmacy open now"`)
 *   while keeping exact UTF-16 character offsets in the caller's string.
 */

import { trimmedTextSpan } from "#intent/span"
import { type QualifiedSubject, QualifierDimension, type VenueQualifier } from "#intent/types"
import type { TextSpan } from "#types"

interface QualifierPattern {
	readonly regex: RegExp
	readonly dimension: QualifierDimension
	readonly canonical: string
}

/**
 * Prefix qualifier patterns checked from longest and most specific to shortest.
 *
 * Every pattern is anchored at the start of the remaining subject text and bounded,
 * so scanning is strictly linear in the subject length.
 */
const LEADING_QUALIFIER_PATTERNS: readonly QualifierPattern[] = [
	// Hours / availability
	{ regex: /^24\s*\/\s*7\b/iu, dimension: QualifierDimension.Hours, canonical: "24_hour" },
	{ regex: /^24[\s-]+(?:hours?|hrs?)\b/iu, dimension: QualifierDimension.Hours, canonical: "24_hour" },
	{ regex: /^24hr\b/iu, dimension: QualifierDimension.Hours, canonical: "24_hour" },
	{ regex: /^all[\s-]+night\b/iu, dimension: QualifierDimension.Hours, canonical: "all_night" },
	{ regex: /^late[\s-]+night\b/iu, dimension: QualifierDimension.Hours, canonical: "late_night" },
	{ regex: /^open\s+now\b/iu, dimension: QualifierDimension.Hours, canonical: "open_now" },
	{ regex: /^open\s+late\b/iu, dimension: QualifierDimension.Hours, canonical: "open_late" },
	{ regex: /^overnight\b/iu, dimension: QualifierDimension.Hours, canonical: "overnight" },

	// Tier / star ratings
	{ regex: /^(?:5|five)[\s-]+stars?\b/iu, dimension: QualifierDimension.Tier, canonical: "5_star" },
	{ regex: /^(?:4|four)[\s-]+stars?\b/iu, dimension: QualifierDimension.Tier, canonical: "4_star" },
	{ regex: /^(?:3|three)[\s-]+stars?\b/iu, dimension: QualifierDimension.Tier, canonical: "3_star" },
	{ regex: /^fine[\s-]+dining\b/iu, dimension: QualifierDimension.Tier, canonical: "fine_dining" },
	{ regex: /^luxury\b/iu, dimension: QualifierDimension.Tier, canonical: "luxury" },
	{ regex: /^boutique\b/iu, dimension: QualifierDimension.Tier, canonical: "boutique" },
	{ regex: /^upscale\b/iu, dimension: QualifierDimension.Tier, canonical: "upscale" },
	{ regex: /^high[\s-]+end\b/iu, dimension: QualifierDimension.Tier, canonical: "high_end" },
	{ regex: /^budget\b/iu, dimension: QualifierDimension.Tier, canonical: "budget" },
	{ regex: /^economy\b/iu, dimension: QualifierDimension.Tier, canonical: "economy" },
	{ regex: /^michelin(?:[\s-]+starred)?\b/iu, dimension: QualifierDimension.Tier, canonical: "michelin" },

	// Price
	{ regex: /^low[\s-]+cost\b/iu, dimension: QualifierDimension.Price, canonical: "low_cost" },
	{ regex: /^cheap\b/iu, dimension: QualifierDimension.Price, canonical: "cheap" },
	{ regex: /^affordable\b/iu, dimension: QualifierDimension.Price, canonical: "affordable" },
	{ regex: /^inexpensive\b/iu, dimension: QualifierDimension.Price, canonical: "inexpensive" },
	{ regex: /^expensive\b/iu, dimension: QualifierDimension.Price, canonical: "expensive" },
	{ regex: /^free\b/iu, dimension: QualifierDimension.Price, canonical: "free" },

	// Quality and popularity
	{ regex: /^highest[\s-]+rated\b/iu, dimension: QualifierDimension.Rating, canonical: "highest_rated" },
	{ regex: /^highly[\s-]+rated\b/iu, dimension: QualifierDimension.Rating, canonical: "highly_rated" },
	{ regex: /^top[\s-]+rated\b/iu, dimension: QualifierDimension.Rating, canonical: "top_rated" },
	{ regex: /^best\b/iu, dimension: QualifierDimension.Rating, canonical: "best" },
	{ regex: /^popular\b/iu, dimension: QualifierDimension.Rating, canonical: "popular" },
	{ regex: /^recommended\b/iu, dimension: QualifierDimension.Rating, canonical: "recommended" },

	// Amenity / dietary / access
	{
		regex: /^wheelchair[\s-]+accessible\b/iu,
		dimension: QualifierDimension.Amenity,
		canonical: "wheelchair_accessible",
	},
	{ regex: /^pet[\s-]+friendly\b/iu, dimension: QualifierDimension.Amenity, canonical: "pet_friendly" },
	{ regex: /^dog[\s-]+friendly\b/iu, dimension: QualifierDimension.Amenity, canonical: "dog_friendly" },
	{ regex: /^family[\s-]+friendly\b/iu, dimension: QualifierDimension.Amenity, canonical: "family_friendly" },
	{ regex: /^kid[\s-]+friendly\b/iu, dimension: QualifierDimension.Amenity, canonical: "kid_friendly" },
	{ regex: /^drive[\s-]+(?:thru|through)\b/iu, dimension: QualifierDimension.Amenity, canonical: "drive_through" },
	{ regex: /^gluten[\s-]+free\b/iu, dimension: QualifierDimension.Amenity, canonical: "gluten_free" },
	{ regex: /^vegan\b/iu, dimension: QualifierDimension.Amenity, canonical: "vegan" },
	{ regex: /^vegetarian\b/iu, dimension: QualifierDimension.Amenity, canonical: "vegetarian" },
	{ regex: /^halal\b/iu, dimension: QualifierDimension.Amenity, canonical: "halal" },
	{ regex: /^kosher\b/iu, dimension: QualifierDimension.Amenity, canonical: "kosher" },
	{ regex: /^organic\b/iu, dimension: QualifierDimension.Amenity, canonical: "organic" },
	{ regex: /^specialty\b/iu, dimension: QualifierDimension.Amenity, canonical: "specialty" },
	{ regex: /^independent\b/iu, dimension: QualifierDimension.Amenity, canonical: "independent" },
	{ regex: /^quiet\b/iu, dimension: QualifierDimension.Amenity, canonical: "quiet" },
]

/**
 * Suffix availability or amenity qualifiers (`pharmacy open now`, `diner open 24 hours`,
 * `coffee shop with wifi`, `hotel with pool`).
 */
const TRAILING_QUALIFIER_PATTERNS: readonly QualifierPattern[] = [
	{ regex: /\s+open\s+24\s*(?:hours?|hrs?|\/\s*7)$/iu, dimension: QualifierDimension.Hours, canonical: "24_hour" },
	{ regex: /\s+open\s+now$/iu, dimension: QualifierDimension.Hours, canonical: "open_now" },
	{ regex: /\s+open\s+late$/iu, dimension: QualifierDimension.Hours, canonical: "open_late" },
	{ regex: /\s+24\s*\/\s*7$/iu, dimension: QualifierDimension.Hours, canonical: "24_hour" },
	{ regex: /\s+24[\s-]+(?:hours?|hrs?)$/iu, dimension: QualifierDimension.Hours, canonical: "24_hour" },
	{ regex: /\s+with\s+outdoor\s+seating$/iu, dimension: QualifierDimension.Amenity, canonical: "outdoor_seating" },
	{ regex: /\s+with\s+(?:free\s+)?wi-?fi$/iu, dimension: QualifierDimension.Amenity, canonical: "wifi" },
	{ regex: /\s+with\s+parking$/iu, dimension: QualifierDimension.Amenity, canonical: "parking" },
	{ regex: /\s+with\s+(?:a\s+)?pool$/iu, dimension: QualifierDimension.Amenity, canonical: "pool" },
	{
		regex: /\s+with\s+drive[\s-]+(?:thru|through)$/iu,
		dimension: QualifierDimension.Amenity,
		canonical: "drive_through",
	},
]

const LEADING_ARTICLE = /^(?:a|an|the)\s+/iu

/**
 * Extracts leading and trailing venue qualifiers from a subject span, returning the remaining
 * bare category head and each qualifier's dimension, canonical key, and exact UTF-16 span.
 *
 * When stripping a qualifier would leave an empty head (for example, bare `"luxury"`),
 * no qualifier is emitted and the original span stays intact.
 *
 * @param text The full caller input string.
 * @param span Optional sub-span to inspect.
 * Defaults to the trimmed whole input.
 * @public
 */
export function extractVenueQualifiers(text: string, span?: TextSpan): QualifiedSubject | null {
	const raw = span ?? trimmedTextSpan(text, 0, text.length)

	if (!raw) return null

	let cursorStart = raw.start
	let cursorEnd = raw.end

	// Strip an optional leading English article (`a luxury hotel`, `the best sushi`).
	const articleMatch = LEADING_ARTICLE.exec(text.slice(cursorStart, cursorEnd))

	if (articleMatch) {
		cursorStart += articleMatch[0].length
	}

	const leading: VenueQualifier[] = []
	const trailing: VenueQualifier[] = []

	// Peel leading qualifiers in order while preserving at least one trailing token as the head.
	while (cursorStart < cursorEnd) {
		const segment = text.slice(cursorStart, cursorEnd)
		let matched = false

		for (const pattern of LEADING_QUALIFIER_PATTERNS) {
			const hit = pattern.regex.exec(segment)

			if (!hit) continue

			const matchEnd = cursorStart + hit[0].length
			const rest = trimmedTextSpan(text, matchEnd, cursorEnd)

			// Require a non-empty head after the qualifier (`"luxury"` with no head isn't a qualified venue).
			if (!rest) continue

			// Require whitespace between the qualifier and the remaining head.
			if (matchEnd === rest.start) continue

			leading.push({
				dimension: pattern.dimension,
				canonical: pattern.canonical,
				span: { start: cursorStart, end: matchEnd, body: text.slice(cursorStart, matchEnd) },
			})

			cursorStart = rest.start
			matched = true

			break
		}

		if (!matched) break
	}

	// Peel trailing qualifiers (`pharmacy open now`, `hotel with pool`).
	while (cursorStart < cursorEnd) {
		const segment = text.slice(cursorStart, cursorEnd)
		let matched = false

		for (const pattern of TRAILING_QUALIFIER_PATTERNS) {
			const hit = pattern.regex.exec(segment)

			if (!hit || hit.index === 0) continue

			const rest = trimmedTextSpan(text, cursorStart, cursorStart + hit.index)

			if (!rest) continue

			const qualifierSpan = trimmedTextSpan(text, cursorStart + hit.index, cursorEnd)

			if (!qualifierSpan) continue

			trailing.unshift({
				dimension: pattern.dimension,
				canonical: pattern.canonical,
				span: qualifierSpan,
			})

			cursorEnd = rest.end
			matched = true

			break
		}

		if (!matched) break
	}

	const head = trimmedTextSpan(text, cursorStart, cursorEnd)

	if (!head) return null

	return {
		raw,
		head,
		qualifiers: [...leading, ...trailing],
	}
}
