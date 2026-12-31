// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Unified query-intent recognizer for `@mailwoman/recognizer`.
 *
 *   Unifies four query families behind one deterministic, pure, zero-dictionary entry point:
 *   1. Site-selection and address-intelligence feasibility queries (`potential data center location`).
 *   2. Activity-at-location queries (`where can i pick up a prescription near Denver CO`),
 *      kept explicitly separate from WOF outcome classes.
 *   3. Spatial conjunctions (`coffee shop near me`, `sushi in london`, `pharmacy near 123 Main St`).
 *   4. Venue qualifiers and attribute constraints (`luxury hotel`, `cheap sushi`, `24 hour pharmacy`).
 *
 *   Postal addresses are filtered before classification so street addresses, PO boxes,
 *   postcodes, and coordinates remain on the address-parsing path.
 */

import { hasPostalAddressGrammar } from "#intent/address-guard"
import { recognizeFeasibilityQuery } from "#intent/feasibility"
import { recognizeRouteExitQuery } from "#intent/route-exit"
import { trimmedTextSpan } from "#intent/span"
import { recognizeSpatialConjunction } from "#intent/spatial-conjunction"
import {
	type ActivityIntentRecognition,
	IntentAbstentionReason,
	type IntentActivityMatch,
	type IntentCategoryMatch,
	QueryIntentKind,
	type QueryIntentOptions,
	type QueryIntentResult,
	type SpatialConjunction,
	SpatialRelationKind,
	type VenueSearchRecognition,
	type VenueSubjectResolution,
} from "#intent/types"
import { extractVenueQualifiers } from "#intent/venue-qualifier"
import type { TextSpan } from "#types"

/**
 * Grammatical lead-in frames that express an activity performed at a place
 * rather than naming a venue category or a postal address.
 *
 * Linear by construction: each alternative starts at position 0 of the subject span.
 */
const ACTIVITY_LEAD_IN =
	/^(where\s+can\s+(?:i|we|you)|where\s+(?:do|could|should)\s+(?:i|we|you)|where\s+to|somewhere\s+to|(?:a\s+)?places?\s+to|(?:i\s+)?(?:need|want)\s+to|(?:i\s+)?need\s+my)\s+(.+)$/iu

/**
 * Spatial prepositions strong enough to identify a structural venue search without a lexicon hit
 * or venue qualifier (`coffee shop near me`, `sushi in london`, `pharmacy near 123 Main St`).
 */
const STRUCTURAL_VENUE_RELATIONS: ReadonlySet<SpatialRelationKind> = new Set([
	SpatialRelationKind.Near,
	SpatialRelationKind.Around,
	SpatialRelationKind.Within,
	SpatialRelationKind.In,
])

/**
 * Checks whether `subject` has an explicit grammatical activity lead-in
 * (`where can i ...`, `somewhere to ...`, `i need my ...`) and returns the lead-in
 * span alongside the core activity phrase.
 */
function parseActivityLeadIn(text: string, subject: TextSpan): { leadIn: TextSpan; activityPhrase: TextSpan } | null {
	const match = ACTIVITY_LEAD_IN.exec(subject.body)

	if (!match) return null

	const leadText = match[1]!
	const restText = match[2]!
	const leadStart = subject.start
	const leadEnd = leadStart + leadText.length
	const restOffset = subject.body.indexOf(restText, leadText.length)

	if (restOffset === -1) return null

	const activityPhrase = trimmedTextSpan(text, subject.start + restOffset, subject.end)

	if (!activityPhrase) return null

	return {
		leadIn: { start: leadStart, end: leadEnd, body: text.slice(leadStart, leadEnd) },
		activityPhrase,
	}
}

function lookupCategoriesForSubject(
	text: string,
	subject: TextSpan,
	options: QueryIntentOptions
): {
	readonly qualified: NonNullable<ReturnType<typeof extractVenueQualifiers>>
	readonly categories: readonly IntentCategoryMatch[]
} | null {
	const qualified = extractVenueQualifiers(text, subject)

	if (!qualified) return null

	if (!options.categoryLookup) {
		return { qualified, categories: [] }
	}

	// Probe the qualifier-stripped head first so `"luxury hotel"` resolves `"hotel"`,
	// then fall back to the full subject span in case the lexicon owns a compound phrase.
	const headHits = options.categoryLookup(qualified.head.body, options.locale)

	if (headHits.length) {
		return { qualified, categories: headHits }
	}

	if (qualified.head.body !== qualified.raw.body) {
		const rawHits = options.categoryLookup(qualified.raw.body, options.locale)

		if (rawHits.length) {
			return { qualified, categories: rawHits }
		}
	}

	return { qualified, categories: [] }
}

function lookupActivitiesForSubject(
	subject: TextSpan,
	corePhrase: TextSpan | null,
	options: QueryIntentOptions
): readonly IntentActivityMatch[] {
	if (!options.activityLookup) return []

	if (corePhrase) {
		const coreHits = options.activityLookup(corePhrase.body, options.locale)

		if (coreHits.length) return coreHits
	}

	return options.activityLookup(subject.body, options.locale)
}

function buildActivityRecognition(
	span: TextSpan,
	leadIn: TextSpan | null,
	activityPhrase: TextSpan,
	activities: readonly IntentActivityMatch[],
	conjunction: SpatialConjunction | null
): ActivityIntentRecognition {
	return {
		kind: QueryIntentKind.Activity,
		outcomeKind: null,
		leadIn,
		activityPhrase,
		activities,
		conjunction,
		span,
	}
}

function buildVenueSearchRecognition(
	span: TextSpan,
	subject: NonNullable<ReturnType<typeof extractVenueQualifiers>>,
	subjectResolution: VenueSubjectResolution,
	categories: readonly IntentCategoryMatch[],
	conjunction: SpatialConjunction | null
): VenueSearchRecognition {
	return {
		kind: QueryIntentKind.VenueSearch,
		outcomeKind: "venue",
		subject,
		subjectResolution,
		conjunction,
		categories,
		span,
	}
}

/**
 * Recognizes structured non-address query intent in `text`.
 *
 * Evaluation order:
 * 1. Postal-address negative-control guard (abstain on street addresses, PO boxes, postcodes, coordinates).
 * 2. Feasibility / site-selection queries (`potential data center location`).
 * 3. Spatial conjunction split (informed by optional category and activity lookups).
 * 4. Activity intent (grammatical lead-in or injected activity lookup).
 * 5. Outcome-aligned venue search (category hit, venue qualifier, or structural spatial conjunction).
 *
 * @public
 */
export function recognizeQueryIntent(text: string, options: QueryIntentOptions = {}): QueryIntentResult {
	const span = trimmedTextSpan(text, 0, text.length)

	if (!span) {
		return { intent: null, abstention: IntentAbstentionReason.EmptyInput }
	}

	if (hasPostalAddressGrammar(span.body)) {
		return { intent: null, abstention: IntentAbstentionReason.PostalAddressGuard }
	}

	// 1. Site-selection and address-intelligence feasibility queries.
	const feasibility = recognizeFeasibilityQuery(text)

	if (feasibility) {
		return { intent: feasibility, abstention: null }
	}

	// 2. Split any spatial conjunction (`coffee shop near me`, `sushi in london`, `pharmacy near 123 Main St`).
	const acceptSubject =
		options.categoryLookup || options.activityLookup
			? (candidate: string): boolean => {
					const candidateSpan: TextSpan = { start: 0, end: candidate.length, body: candidate }
					const lead = parseActivityLeadIn(candidate, candidateSpan)

					if (lead && options.activityLookup?.(lead.activityPhrase.body, options.locale).length) return true

					if (options.activityLookup?.(candidate, options.locale).length) return true

					const qualified = extractVenueQualifiers(candidate)

					if (qualified && options.categoryLookup?.(qualified.head.body, options.locale).length) return true

					if (options.categoryLookup?.(candidate, options.locale).length) return true

					return false
				}
			: undefined

	const conjunction = recognizeSpatialConjunction(text, {
		...(acceptSubject ? { acceptSubject } : {}),
		allowComma: false,
	})

	// 2b.
	// Recognize transit exits, terminal boarding points, and motorway junctions.
	// Keep explicit proximity searches (`gas station near Exit 123 off I-95`) on venue search.
	if (
		!conjunction ||
		conjunction.relation === SpatialRelationKind.Comma ||
		conjunction.relation === SpatialRelationKind.At
	) {
		const routeExit = recognizeRouteExitQuery(text)

		if (routeExit) {
			return { intent: routeExit, abstention: null }
		}
	}

	const subjectSpan = conjunction ? conjunction.subject : span

	// 3. Activity intent (strictly separate from WOF outcome kinds).
	const leadInMatch = parseActivityLeadIn(text, subjectSpan)
	const activityHits = lookupActivitiesForSubject(subjectSpan, leadInMatch?.activityPhrase ?? null, options)

	if (leadInMatch) {
		return {
			intent: buildActivityRecognition(span, leadInMatch.leadIn, leadInMatch.activityPhrase, activityHits, conjunction),
			abstention: null,
		}
	}

	if (activityHits.length) {
		return {
			intent: buildActivityRecognition(span, null, subjectSpan, activityHits, conjunction),
			abstention: null,
		}
	}

	// 4. Outcome-aligned venue search (qualified venue, category hit, or structural spatial conjunction).
	const resolved = lookupCategoriesForSubject(text, subjectSpan, options)

	if (!resolved) {
		return { intent: null, abstention: IntentAbstentionReason.NoIntentSignal }
	}

	const { qualified, categories } = resolved

	if (categories.length) {
		return {
			intent: buildVenueSearchRecognition(span, qualified, "lexical", categories, conjunction),
			abstention: null,
		}
	}

	if (qualified.qualifiers.length) {
		return {
			intent: buildVenueSearchRecognition(span, qualified, "qualified", [], conjunction),
			abstention: null,
		}
	}

	if (conjunction && STRUCTURAL_VENUE_RELATIONS.has(conjunction.relation)) {
		return {
			intent: buildVenueSearchRecognition(span, qualified, "structural", [], conjunction),
			abstention: null,
		}
	}

	return { intent: null, abstention: IntentAbstentionReason.NoIntentSignal }
}
