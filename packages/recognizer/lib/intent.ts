// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Structured query-intent recognition for `@mailwoman/recognizer`.
 *
 *   Unifies spatial conjunctions (`coffee shop near me`, `sushi in london`),
 *   venue qualifiers (`luxury hotel`, `cheap sushi`, `24 hour pharmacy`),
 *   activity-at-location intent (`where can i pick up a prescription near Denver CO`),
 *   and site-selection feasibility queries (`potential data center location`) behind a pure,
 *   tree-shakeable module with zero WebAssembly or dictionary dependencies.
 */

export {
	hasLeadingHouseNumber,
	hasPostalAddressGrammar,
	hasStreetThoroughfareShape,
	hasSubjectAddressGrammar,
	isAddressAnchorText,
} from "#intent/address-guard"

export { recognizeFeasibilityQuery } from "#intent/feasibility"

export { recognizeQueryIntent } from "#intent/recognize"

export { recognizeRouteExitQuery } from "#intent/route-exit"

export { recognizeSpatialConjunction, type SpatialConjunctionOptions } from "#intent/spatial-conjunction"

export {
	type ActivityIntentRecognition,
	type FeasibilityCriterion,
	FeasibilityDomain,
	type FeasibilityIntentRecognition,
	IntentAbstentionReason,
	type IntentActivityLookup,
	type IntentActivityMatch,
	type IntentCategoryLookup,
	type IntentCategoryMatch,
	type QualifiedSubject,
	QualifierDimension,
	QueryIntentKind,
	type QueryIntentOptions,
	type QueryIntentRecognition,
	type QueryIntentResult,
	type RouteExitIntentRecognition,
	type SpatialAnchor,
	SpatialAnchorKind,
	type SpatialConjunction,
	SpatialRelationKind,
	type VenueQualifier,
	type VenueSearchRecognition,
	type VenueSubjectResolution,
} from "#intent/types"

export { extractVenueQualifiers } from "#intent/venue-qualifier"
