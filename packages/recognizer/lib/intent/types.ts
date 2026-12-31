// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Types and vocabularies for structured query-intent recognition.
 *
 *   Separates four non-address query families — `venue_search`, `activity`, `feasibility`,
 *   and `route_exit` (transit exits, terminal boarding points, and motorway junctions) —
 *   while preserving exact UTF-16 character spans into the caller's input string.
 */

import type { ExitSpan } from "#route/exit/match"
import type { TextSpan } from "#types"

/**
 * Discriminator for the four recognized non-address query intent families.
 *
 * @public
 */
export const QueryIntentKind = {
	VenueSearch: "venue_search",
	Activity: "activity",
	Feasibility: "feasibility",
	RouteExit: "route_exit",
} as const

/**
 * One member of {@link QueryIntentKind}.
 *
 * @public
 */
export type QueryIntentKind = (typeof QueryIntentKind)[keyof typeof QueryIntentKind]

/**
 * Canonical spatial relation joining a query subject to a location anchor.
 *
 * @public
 */
export const SpatialRelationKind = {
	Near: "near",
	In: "in",
	At: "at",
	Around: "around",
	By: "by",
	To: "to",
	On: "on",
	Within: "within",
	Comma: "comma",
} as const

/**
 * One member of {@link SpatialRelationKind}.
 *
 * @public
 */
export type SpatialRelationKind = (typeof SpatialRelationKind)[keyof typeof SpatialRelationKind]

/**
 * Structural class of the location anchor inside a spatial conjunction.
 *
 * - `deictic`: refers to the caller's current position (`near me`, `nearby`, `in my area`)
 *   and requires a focus point.
 * - `address`: contains street-address grammar (`123 Main St`, `350 5th Ave, New York`).
 * - `place`: names a locality, neighborhood, region, or landmark (`london`, `Denver CO`, `Shibuya`).
 *
 * @public
 */
export const SpatialAnchorKind = {
	Deictic: "deictic",
	Address: "address",
	Place: "place",
} as const

/**
 * One member of {@link SpatialAnchorKind}.
 *
 * @public
 */
export type SpatialAnchorKind = (typeof SpatialAnchorKind)[keyof typeof SpatialAnchorKind]

/**
 * Location anchor extracted from a spatial conjunction.
 *
 * @public
 */
export interface SpatialAnchor {
	readonly kind: SpatialAnchorKind
	/**
	 * Anchor text span in the caller's input, or `null` for an adverbial deictic tail such as `nearby`.
	 */
	readonly span: TextSpan | null
	/**
	 * True when resolving the anchor requires a caller-supplied focus coordinate.
	 */
	readonly focusPointRequired: boolean
}

/**
 * Spatial conjunction linking a subject phrase to a location anchor through a spatial relation.
 *
 * @public
 */
export interface SpatialConjunction {
	readonly subject: TextSpan
	readonly relation: SpatialRelationKind
	/**
	 * Span of the connecting preposition, comma, or deictic tail in the input text.
	 */
	readonly relationSpan: TextSpan
	readonly anchor: SpatialAnchor
}

/**
 * Closed set of attribute dimensions recognized on a venue subject.
 *
 * @public
 */
export const QualifierDimension = {
	Tier: "tier",
	Price: "price",
	Hours: "hours",
	Rating: "rating",
	Amenity: "amenity",
} as const

/**
 * One member of {@link QualifierDimension}.
 *
 * @public
 */
export type QualifierDimension = (typeof QualifierDimension)[keyof typeof QualifierDimension]

/**
 * One attribute or rating qualifier stripped from a venue subject phrase.
 *
 * @public
 */
export interface VenueQualifier {
	readonly dimension: QualifierDimension
	readonly canonical: string
	readonly span: TextSpan
}

/**
 * Venue subject decomposed into its bare category head and extracted attribute qualifiers.
 *
 * @public
 */
export interface QualifiedSubject {
	/**
	 * The full subject span before peeling qualifiers.
	 */
	readonly raw: TextSpan
	/**
	 * The remaining category or venue head span after peeling leading and trailing qualifiers.
	 */
	readonly head: TextSpan
	readonly qualifiers: readonly VenueQualifier[]
}

/**
 * Infrastructure and address-intelligence domains relevant to site-selection and feasibility queries.
 *
 * @public
 */
export const FeasibilityDomain = {
	SiteSelection: "site_selection",
	Zoning: "zoning",
	Electrical: "electrical",
	Broadband: "broadband",
	Environmental: "environmental",
	LandUse: "land_use",
} as const

/**
 * One member of {@link FeasibilityDomain}.
 *
 * @public
 */
export type FeasibilityDomain = (typeof FeasibilityDomain)[keyof typeof FeasibilityDomain]

/**
 * One explicit feasibility or infrastructure constraint observed in the query text.
 *
 * @public
 */
export interface FeasibilityCriterion {
	readonly domain: FeasibilityDomain
	readonly canonical: string
	readonly span: TextSpan
}

/**
 * One category or brand match supplied by an injected category lookup.
 *
 * @public
 */
export interface IntentCategoryMatch {
	readonly categoryID: string
	readonly matchedPhrase: string
	readonly kind: "category" | "brand" | "name"
	readonly confidence: number
}

/**
 * One activity match supplied by an injected activity lookup.
 *
 * @public
 */
export interface IntentActivityMatch {
	readonly activityID: string
	readonly matchedPhrase: string
	readonly categoryIDs: readonly string[]
	readonly confidence: number
}

/**
 * Optional caller-supplied category lookup matching a candidate subject phrase.
 *
 * @public
 */
export type IntentCategoryLookup = (phrase: string, locale?: string) => readonly IntentCategoryMatch[]

/**
 * Optional caller-supplied activity lookup matching a candidate activity phrase.
 *
 * @public
 */
export type IntentActivityLookup = (phrase: string, locale?: string) => readonly IntentActivityMatch[]

/**
 * How a venue-search recognition established its subject.
 *
 * - `lexical`: confirmed by an injected category lookup.
 * - `qualified`: identified by an explicit venue qualifier paired with a non-address head noun.
 * - `structural`: identified from spatial conjunction syntax without an injected category lookup.
 *
 * @public
 */
export type VenueSubjectResolution = "lexical" | "qualified" | "structural"

/**
 * Outcome-aligned venue or category search recognition, optionally qualified and location-anchored.
 *
 * @public
 */
export interface VenueSearchRecognition {
	readonly kind: typeof QueryIntentKind.VenueSearch
	/**
	 * Top-level outcome class aligned with the WOF outcome vocabulary (`OUTCOME_KINDS.venue`).
	 */
	readonly outcomeKind: "venue"
	readonly subject: QualifiedSubject
	readonly subjectResolution: VenueSubjectResolution
	readonly conjunction: SpatialConjunction | null
	readonly categories: readonly IntentCategoryMatch[]
	readonly span: TextSpan
}

/**
 * Activity-at-location intent recognition, kept separate from outcome classes.
 *
 * @public
 */
export interface ActivityIntentRecognition {
	readonly kind: typeof QueryIntentKind.Activity
	/**
	 * Activities are performed at places and never belong to the WOF outcome-kind hierarchy.
	 */
	readonly outcomeKind: null
	/**
	 * Optional grammatical lead-in such as `where can i` or `somewhere to`.
	 */
	readonly leadIn: TextSpan | null
	/**
	 * The activity phrase extracted from the subject span.
	 */
	readonly activityPhrase: TextSpan
	readonly activities: readonly IntentActivityMatch[]
	readonly conjunction: SpatialConjunction | null
	readonly span: TextSpan
}

/**
 * Site-selection or address-intelligence feasibility recognition.
 *
 * @public
 */
export interface FeasibilityIntentRecognition {
	readonly kind: typeof QueryIntentKind.Feasibility
	/**
	 * Feasibility queries evaluate parcel and infrastructure criteria rather than a single outcome kind.
	 */
	readonly outcomeKind: null
	/**
	 * Target facility or asset mentioned in the query, such as `data center` or `solar farm`.
	 */
	readonly targetAsset: TextSpan | null
	/**
	 * Canonical asset key when {@link targetAsset} matched a known facility class, otherwise `null`.
	 */
	readonly targetAssetKey: string | null
	/**
	 * Explicit grammatical criteria observed directly in the input text.
	 */
	readonly criteria: readonly FeasibilityCriterion[]
	/**
	 * Infrastructure domains implicated by the observed criteria and target asset class.
	 */
	readonly impliedDomains: readonly FeasibilityDomain[]
	readonly conjunction: SpatialConjunction | null
	readonly span: TextSpan
}

/**
 * Transit station exit, terminal boarding point, or highway-junction egress recognition.
 *
 * @public
 */
export interface RouteExitIntentRecognition {
	readonly kind: typeof QueryIntentKind.RouteExit
	/**
	 * Egress queries target a station exit, terminal boarding point, or motorway junction
	 * rather than a general outcome class.
	 */
	readonly outcomeKind: null
	readonly exit: ExitSpan
	/**
	 * Paired station, airport terminal, or landmark subject when present, otherwise `null`.
	 */
	readonly subject: TextSpan | null
	/**
	 * Separator joining the exit and its paired subject (`","`, `"at"`, `"near"`), or `null` when unpaired.
	 */
	readonly separator: string | null
	readonly conjunction: null
	readonly span: TextSpan
}

/**
 * Discriminated union of the four recognized query intents.
 *
 * @public
 */
export type QueryIntentRecognition =
	| VenueSearchRecognition
	| ActivityIntentRecognition
	| FeasibilityIntentRecognition
	| RouteExitIntentRecognition

/**
 * Reason why {@link recognizeQueryIntent} abstained instead of claiming a non-address intent.
 *
 * @public
 */
export const IntentAbstentionReason = {
	EmptyInput: "empty_input",
	PostalAddressGuard: "postal_address_guard",
	NoIntentSignal: "no_intent_signal",
} as const

/**
 * One member of {@link IntentAbstentionReason}.
 *
 * @public
 */
export type IntentAbstentionReason = (typeof IntentAbstentionReason)[keyof typeof IntentAbstentionReason]

/**
 * Outcome of running query-intent recognition on one input string.
 *
 * @public
 */
export interface QueryIntentResult {
	readonly intent: QueryIntentRecognition | null
	readonly abstention: IntentAbstentionReason | null
}

/**
 * Options for {@link recognizeQueryIntent}.
 *
 * @public
 */
export interface QueryIntentOptions {
	readonly locale?: string
	readonly categoryLookup?: IntentCategoryLookup
	readonly activityLookup?: IntentActivityLookup
}
