// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Spatial conjunction recognizer linking a subject phrase to a location anchor.
 *
 *   Handles deictic tails (`coffee shop near me`, `pharmacy nearby`, `sushi in my area`),
 *   prepositional conjunctions (`sushi in london`, `pharmacy near 123 Main St`,
 *   `ramen around Shibuya`, `café à Paris`), and guarded comma conjunctions
 *   (`coffee shop, london`) using linear-time scanning and exact UTF-16 character spans.
 */

import { hasSubjectAddressGrammar, isAddressAnchorText } from "#intent/address-guard"
import { trimmedTextSpan } from "#intent/span"
import { SpatialAnchorKind, type SpatialConjunction, SpatialRelationKind } from "#intent/types"
import type { TextSpan } from "#types"

interface DeicticTailRule {
	readonly regex: RegExp
	readonly relation: SpatialRelationKind
}

/**
 * Deictic tails anchored at the end of the input, linear-time by construction.
 *
 * Capture group 1 isolates the relation phrase.
 * Optional capture group 2 isolates the deictic pronoun or noun.
 */
const DEICTIC_TAIL_RULES: readonly DeicticTailRule[] = [
	{
		regex:
			/\s(close\s+to|next\s+to|closest\s+to|nearest\s+to|near)\s+(me|us|here|my\s+(?:location|position|area|place|house|home))$/iu,
		relation: SpatialRelationKind.Near,
	},
	{
		regex: /\s(around)\s+(me|us|here)$/iu,
		relation: SpatialRelationKind.Around,
	},
	{
		regex: /\s(by)\s+(me|here)$/iu,
		relation: SpatialRelationKind.By,
	},
	{
		regex: /\s(in)\s+(my\s+(?:area|neighbou?rhood))$/iu,
		relation: SpatialRelationKind.In,
	},
	{
		regex: /\s(près\s+de|pres\s+de|autour\s+de)\s+(moi|ici)$/iu,
		relation: SpatialRelationKind.Near,
	},
	{
		regex: /\s(cerca\s+de)\s+(mí|mi|aquí|aqui)$/iu,
		relation: SpatialRelationKind.Near,
	},
	{
		regex: /\s(nearby|near\s+by|close\s+by)$/iu,
		relation: SpatialRelationKind.Near,
	},
]

/**
 * Anchored spatial prepositions scanned left-to-right.
 *
 * Linear by construction: each alternative begins at a single `\s` or literal `,`.
 */
const SPATIAL_SEPARATOR =
	/,\s*|\s(close\s+to|next\s+to|nearest\s+to|closest\s+to|near\s+to|près\s+de|cerca\s+de|within|around|near|in|at|by|on|à|dans)\s+/giu

/**
 * Tokens before `in` that form a lexicalized compound (`walk in clinic`, `drive in cinema`,
 * `dine in restaurant`) rather than a spatial conjunction.
 */
const IN_COMPOUND_PREFIXES: ReadonlySet<string> = new Set([
	"walk",
	"drive",
	"dine",
	"check",
	"drop",
	"pop",
	"sit",
	"take",
	"built",
	"live",
	"sleep",
	"plug",
	"trade",
	"all",
])

/**
 * Relation strength used to prefer explicit proximity prepositions over weaker locatives
 * when no external lookup disambiguates multiple separators in one query.
 */
const RELATION_PRIORITY: Readonly<Record<SpatialRelationKind, number>> = {
	[SpatialRelationKind.Near]: 4,
	[SpatialRelationKind.Around]: 4,
	[SpatialRelationKind.Within]: 4,
	[SpatialRelationKind.In]: 3,
	[SpatialRelationKind.At]: 2,
	[SpatialRelationKind.By]: 2,
	[SpatialRelationKind.On]: 1,
	[SpatialRelationKind.To]: 1,
	[SpatialRelationKind.Comma]: 0,
}

/**
 * Non-place determiner phrases that follow `in` or `on` in idioms rather than geographic anchors.
 */
const NON_PLACE_ANCHOR_PHRASES: ReadonlySet<string> = new Set([
	"the dark",
	"the world",
	"general",
	"stock",
	"advance",
	"person",
	"cash",
	"bulk",
	"time",
	"full",
])

/**
 * Maximum token count accepted for a conjunction subject span.
 */
const MAX_SUBJECT_TOKENS = 10

function normalizeRelation(raw: string): SpatialRelationKind {
	const folded = raw.trim().toLowerCase().replaceAll(/\s+/gu, " ")

	switch (folded) {
		case ",":
			return SpatialRelationKind.Comma
		case "near":
		case "near to":
		case "close to":
		case "next to":
		case "closest to":
		case "nearest to":
		case "près de":
		case "cerca de":
			return SpatialRelationKind.Near
		case "around":
			return SpatialRelationKind.Around
		case "within":
			return SpatialRelationKind.Within
		case "in":
		case "dans":
			return SpatialRelationKind.In
		case "at":
		case "à":
			return SpatialRelationKind.At
		case "by":
			return SpatialRelationKind.By
		case "on":
			return SpatialRelationKind.On
		default:
			return SpatialRelationKind.Near
	}
}

/**
 * Options controlling how {@link recognizeSpatialConjunction} chooses among candidate split points.
 *
 * @public
 */
export interface SpatialConjunctionOptions {
	/**
	 * Optional predicate that prefers the earliest candidate split whose subject matches a known lexicon.
	 */
	readonly acceptSubject?: (subject: string) => boolean
	/**
	 * Whether comma-delimited pairs (`coffee shop, london`) are eligible splits.
	 *
	 * Defaults to `false` unless {@link acceptSubject} accepts the leading segment.
	 */
	readonly allowComma?: boolean
}

/**
 * Recognizes a spatial conjunction (`<subject> <relation> <anchor>` or `<subject> <deictic tail>`)
 * inside `text`, returning `null` when no valid conjunction is present or
 * when the subject contains street-address grammar.
 *
 * @public
 */
export function recognizeSpatialConjunction(
	text: string,
	options: SpatialConjunctionOptions = {}
): SpatialConjunction | null {
	const trimmed = trimmedTextSpan(text, 0, text.length)

	if (!trimmed) return null

	// 1. Check deictic tails first (`coffee shop near me`, `pharmacy nearby`).
	for (const rule of DEICTIC_TAIL_RULES) {
		const hit = rule.regex.exec(trimmed.body)

		if (!hit || hit.index === 0) continue

		const subject = trimmedTextSpan(text, trimmed.start, trimmed.start + hit.index)

		if (!subject) continue

		if (subject.body.split(/\s+/u).length > MAX_SUBJECT_TOKENS) continue

		if (hasSubjectAddressGrammar(subject.body)) return null

		const relationText = hit[1]!
		const relationOffset = hit[0].indexOf(relationText)
		const relationStart = trimmed.start + hit.index + relationOffset

		const relationSpan: TextSpan = {
			start: relationStart,
			end: relationStart + relationText.length,
			body: text.slice(relationStart, relationStart + relationText.length),
		}

		let anchorSpan: TextSpan | null = null

		if (hit[2]) {
			const anchorText = hit[2]
			const anchorOffset = hit[0].indexOf(anchorText, relationOffset + relationText.length)
			const anchorStart = trimmed.start + hit.index + anchorOffset

			anchorSpan = {
				start: anchorStart,
				end: anchorStart + anchorText.length,
				body: text.slice(anchorStart, anchorStart + anchorText.length),
			}
		}

		return {
			subject,
			relation: rule.relation,
			relationSpan,
			anchor: {
				kind: SpatialAnchorKind.Deictic,
				span: anchorSpan,
				focusPointRequired: true,
			},
		}
	}

	// 2. Scan anchored spatial separators left-to-right.
	const candidates: SpatialConjunction[] = []

	for (const match of trimmed.body.matchAll(SPATIAL_SEPARATOR)) {
		if (match.index === 0) continue

		const rawSeparator = match[1] ?? ","
		const relation = normalizeRelation(rawSeparator)

		const subject = trimmedTextSpan(text, trimmed.start, trimmed.start + match.index)

		if (!subject) continue

		const subjectWords = subject.body.split(/\s+/u)

		if (subjectWords.length > MAX_SUBJECT_TOKENS) break

		// Skip lexicalized compounds such as `walk in clinic` or `drive in theater`.
		if (relation === SpatialRelationKind.In) {
			const lastWord = subjectWords.at(-1)?.toLowerCase() ?? ""

			if (IN_COMPOUND_PREFIXES.has(lastWord)) continue
		}

		const anchorStartOffset = trimmed.start + match.index + match[0].length
		const anchorSpan = trimmedTextSpan(text, anchorStartOffset, trimmed.end)

		if (!anchorSpan) continue

		if (NON_PLACE_ANCHOR_PHRASES.has(anchorSpan.body.toLowerCase())) continue

		if (hasSubjectAddressGrammar(subject.body)) continue

		const anchorIsAddress = isAddressAnchorText(anchorSpan.body)

		// Comma-separated venue + house-number remainder (`Starbucks, 123 Main St`) is a venue-led address.
		if (relation === SpatialRelationKind.Comma) {
			if (anchorIsAddress) continue

			if (!options.allowComma && !options.acceptSubject?.(subject.body)) continue
		}

		const relationOffset = match[1] ? match.index + match[0].indexOf(match[1]) : match.index
		const relationStart = trimmed.start + relationOffset

		const relationSpan: TextSpan = {
			start: relationStart,
			end: relationStart + rawSeparator.length,
			body: text.slice(relationStart, relationStart + rawSeparator.length),
		}

		const candidate: SpatialConjunction = {
			subject,
			relation,
			relationSpan,
			anchor: {
				kind: anchorIsAddress ? SpatialAnchorKind.Address : SpatialAnchorKind.Place,
				span: anchorSpan,
				focusPointRequired: false,
			},
		}

		// When an external lexicon accepts this subject, return the earliest matching split immediately.
		if (options.acceptSubject?.(subject.body)) {
			return candidate
		}

		candidates.push(candidate)
	}

	if (!candidates.length) return null

	// Prefer the highest-priority spatial preposition.
	// Keep the earliest candidate on ties.
	let best = candidates[0]!

	for (let i = 1; i < candidates.length; i++) {
		const candidate = candidates[i]!
		const bestScore = RELATION_PRIORITY[best.relation]
		const candidateScore = RELATION_PRIORITY[candidate.relation]

		if (candidateScore > bestScore) {
			best = candidate
		}
	}

	return best
}
