// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Declares the types for the runtime pipeline and its injected stages.
 */

import { NegativeOutcomeKindSchema, RegionGeometryRole } from "@mailwoman/evidence"
import type { BCP47 } from "@mailwoman/registry/types"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { z } from "zod"

import { AddressTreeSchema } from "#decoder/types"
import type { MachinePreferences } from "#pipeline/preferences"
import type { ResolveOpts, Resolver, ResolverBackend } from "#resolver/types"
import type { Section } from "#types/classifier"

/**
 * The user's location.
 * The resolver may use it for scoring.
 */
export type UserLocation = { lat: number; lon: number } | { country: string } | { region: string; country: string }

/**
 * The placetype-pair prior for one parse.
 *
 * - `"inherit"` uses the classifier's configured prior, if it has one.
 * - `"off"` disables the prior for the parse.
 * - A prior object replaces the configured one.
 *   Core passes it to the classifier without inspecting it.
 */
export type PlacetypePairSelection<Prior extends object = object> = "inherit" | "off" | Prior

/**
 * How the classifier treats letter case before inference.
 *
 * - `"title-case"` title-cases detected all-caps ASCII input.
 *   Mixed-case input is unchanged.
 * - `"preserve"` passes the raw case to the model.
 */
export type CaseNormalization = "title-case" | "preserve"

/**
 * How a caller sources an optional stage.
 *
 * - `"auto"` loads the bundled default when it is first needed.
 *   For a typical caller that's the first parse.
 * - `"none"` disables the stage.
 * - Any other value is the stage itself.
 */
export type StageSource<T extends object> = "auto" | "none" | T

/**
 * The case normalization every parse uses unless a caller chooses otherwise.
 *
 * Remains `"title-case"` while the packaged v9.5.0 model ships.
 * Promoted v14 weights switch this default to `"preserve"`.
 */
export const DEFAULT_CASE_NORMALIZATION = "title-case" satisfies CaseNormalization

/**
 * Every {@link CaseNormalization} value, for flag choices and validation.
 */
export const CASE_NORMALIZATIONS = ["title-case", "preserve"] as const satisfies readonly CaseNormalization[]

/**
 * Reads a flag value as a {@link CaseNormalization}, falling back to
 * {@link DEFAULT_CASE_NORMALIZATION} when unset and throwing on anything else.
 */
export function caseNormalizationOf(value: string | undefined): CaseNormalization {
	if (!value) return DEFAULT_CASE_NORMALIZATION

	if (!(CASE_NORMALIZATIONS as readonly string[]).includes(value)) {
		throw new Error(`unknown case normalization "${value}"; expected one of ${CASE_NORMALIZATIONS.join(", ")}`)
	}

	return value as CaseNormalization
}

/**
 * Limits which words the word-consistency repair relabels.
 *
 * An empty object relabels every word whose pieces disagree on entity type.
 */
export interface WordConsistencyOpts {
	/**
	 * Leaves a word unchanged when the winning type's mean probability across its
	 * pieces falls below this floor; `0` or unset never skips.
	 *
	 * A low-confidence vote marks rows where per-piece confidence is unreliable.
	 * A relabelled row would amplify noise.
	 */
	minMeanConfidence?: number

	/**
	 * Leaves any word containing a byte-fallback piece (`<0xNN>`) unchanged.
	 *
	 * Its surviving pieces are not trustworthy voters.
	 *
	 * @defaultValue `false`
	 */
	skipByteFallbackWords?: boolean

	/**
	 * Treats a punctuation-only piece as a word separator, like whitespace.
	 *
	 * Otherwise a continuation piece such as the `,` in `Ave,` joins the word.
	 * Its `O` label can outvote a real span.
	 *
	 * The halves of a slash compound such as `12/345` can also vote independently.
	 *
	 * @defaultValue `false`
	 */
	splitOnPunctuation?: boolean
}

/**
 * The word-consistency repair setting: `"off"`, or the options of the vote to run.
 */
export type WordConsistencySetting = "off" | WordConsistencyOpts

/**
 * How a spatial `focus` option feeds a country `localeHint` into the classifier.
 *
 * - `"none"` (default): never derives a classifier hint from `focus`.
 * - `"dominant"`: passes the top intersecting country when its box coverage
 *   share meets `dominantMinimumShare`.
 * - `"each"`: returns all intersecting countries ordered by coverage share
 *   and passes the top country as the primary hint.
 */
export type FocusHintPolicy = "none" | "dominant" | "each"

/**
 * Minimal country coverage share consumed by {@link deriveFocusHints}.
 */
export interface FocusPlaceShare {
	country: string
	boxCoverageShare: number
}

/**
 * Opt-in spatial viewport or point focus on {@link PipelineOpts}.
 */
export type PipelineFocus =
	| {
			bbox: readonly [minLon: number, minLat: number, maxLon: number, maxLat: number]
			hintPolicy?: FocusHintPolicy
			dominantMinimumShare?: number
	  }
	| {
			point: { lat: number; lon: number }
			hintPolicy?: FocusHintPolicy
			dominantMinimumShare?: number
	  }

/**
 * Per-call options for the runtime pipeline.
 */
export interface PipelineOpts {
	locale?: Intl.UnicodeBCP47LocaleIdentifier
	userLocation?: UserLocation
	/**
	 * The ISO 3166-1 alpha-2 country passed to the classifier as its locale hint, such as `US`.
	 *
	 * When it is unset, the classifier receives no hint unless an opted-in `focus` policy supplies one.
	 * The pipeline derives no hint from `locale` or `userLocation`, so a caller states it explicitly.
	 */
	localeHint?: string
	/**
	 * Opt-in spatial focus (`{ bbox }` or `{ point }`) for deriving country hints
	 * when `hintPolicy` is `"dominant"` or `"each"`.
	 * Defaults to `"none"`.
	 */
	focus?: PipelineFocus
	/**
	 * What the pipeline parses a line break as.
	 *
	 * - `"keep"`, the default, parses the text as given.
	 * - `"comma"` parses each line break, with the spaces around it, as `, `,
	 *   the one-line form the corpus renders.
	 *
	 * A line break between the street line and the city line is absent from training (#2992).
	 * The tree's offsets point into the normalized text, as they do for every other normalization.
	 */
	lineBreaks?: "keep" | "comma"
	/**
	 * The input register.
	 * The default `"auto"` derives it from the query kind.
	 */
	inputMode?: InputModeSelection
	/**
	 * Disables the postcode and locality fast paths.
	 * POI routing still applies.
	 */
	forceFullPipeline?: boolean
	/**
	 * Options passed to the resolver.
	 * The coarse placer may add a country prior to them.
	 */
	resolveOpts?: ResolveOpts
	/**
	 * How the classifier treats letter case.
	 *
	 * @defaultValue {@linkcode DEFAULT_CASE_NORMALIZATION}
	 */
	caseNormalization?: CaseNormalization
	/**
	 * The placetype-pair prior for this parse.
	 *
	 * The default `"inherit"` uses the classifier's configured prior.
	 */
	placetypePair?: PlacetypePairSelection
	/**
	 * Replaces the artifact's hard-country safelist.
	 */
	hardCountrySafelist?: ReadonlySet<string>
	/**
	 * Overrides for POI query execution when the pipeline runs with a POI stage.
	 */
	poi?: {
		limit?: number
		offset?: number
		radiusM?: number
	}
	signal?: AbortSignal
}

/**
 * The normalized-input fields that the pipeline stages and several other packages read.
 *
 * `NormalizedInput` from `@mailwoman/normalize` has a compatible shape.
 */
export interface NormalizedInputLite {
	raw: string
	normalized: string
	appliedLocale?: string | null
}

/**
 * Whether a known-format name is a postcode format.
 *
 * The check uses the naming convention instead of a set, so a format added to the recognizer's
 * known-format table becomes a postcode everywhere once it follows the convention.
 * The `legacy` generation reports `us_zip`, `us_zip4` and `<cc>_postcode`,
 * and the `postal` generation reports every postcode as `postcode`.
 */
export function isPostcodeFormat(format: string): boolean {
	return format === "postcode" || format === "us_zip" || format === "us_zip4" || format.endsWith("_postcode")
}

/**
 * The hit a locale or a country can be read from: the countries a postal-generation
 * hit's syntax accepts, and the locale of the most populous of them.
 */
export interface KnownFormatCountryView {
	/**
	 * The BCP 47 locale of the most populous accepting country, or null when the hit names none.
	 */
	locale?: string | null
	/**
	 * What the form is made of: `designated` (a printed prefix), `alnum` (a letter) or `numeric` (digits).
	 */
	form?: "alnum" | "numeric" | "designated" | null
}

/**
 * A read-only view of the known-format hit fields that later stages read.
 */
export interface KnownFormatHitView extends KnownFormatCountryView {
	format: string
	span: { start: number; end: number }
	confidence: number
}

/**
 * A read-only view of one segment.
 *
 * `span` holds the segment's character offsets, or `null` for a hand-built shape that has none.
 */
export interface SegmentView {
	body: string
	index: number
	span: { start: number; end: number } | null
}

/**
 * A read-only view of one token classification.
 */
export interface TokenClassView {
	span: { start: number; end: number; body: string }
	class: string
	script: BCP47.ScriptCode | null
}

/**
 * A read-only view of a query shape with the format hits and the whole-input class.
 * It is the input type of `@mailwoman/locale-hint`.
 */
export interface QueryShapeFormatsView {
	knownFormats: ReadonlyArray<KnownFormatHitView>
	characterClass: string | null
	/**
	 * The generation of the query-shape rules that computed the shape, `legacy` when absent.
	 * A consumer that recomputes a shape passes it on.
	 */
	generation?: "legacy" | "postal"
	/**
	 * The ranked scripts, or null for a hand-built shape that has none.
	 */
	scripts: ReadonlyArray<{ script: BCP47.ScriptCode; share: number }> | null
	totalLength: number | null
}

/**
 * A {@link QueryShapeFormatsView} with segments.
 * It is the input type of `@mailwoman/kind-classifier`.
 */
export interface QueryShapeSegmentsView extends QueryShapeFormatsView {
	segments: ReadonlyArray<SegmentView> | null
}

/**
 * A {@link QueryShapeSegmentsView} with token classes.
 * It is the input type of `@mailwoman/phrase-grouper`.
 */
export interface QueryShapeTokensView extends QueryShapeSegmentsView {
	tokenClasses: ReadonlyArray<TokenClassView> | null
}

/**
 * A query-shape view with no format hits and every optional part null.
 *
 * Hand-built shapes spread it and set the parts they need.
 */
export const EMPTY_QUERY_SHAPE_VIEW: QueryShapeTokensView = {
	knownFormats: [],
	characterClass: null,
	scripts: null,
	totalLength: null,
	segments: null,
	tokenClasses: null,
}

/**
 * The fields of a query shape that the pipeline reads.
 */
export interface QueryShapeLite {
	knownFormats: ReadonlyArray<{
		format: string
		span: { start: number; end: number }
		confidence: number
	}>
	segments: ReadonlyArray<{ body: string; index: number; span: { start: number; end: number } | null }> | null
	characterClass: string | null
	/**
	 * ISO 15924 scripts ranked by share of characters that belong to a script.
	 */
	scripts: ReadonlyArray<{ script: BCP47.ScriptCode; share: number }> | null
	/**
	 * The class and script of each token.
	 */
	tokenClasses: ReadonlyArray<{
		span: { start: number; end: number; body: string }
		class: string
		script: BCP47.ScriptCode | null
	}> | null
	/**
	 * The generation of the query-shape rules that computed the shape, `legacy` when absent.
	 */
	generation?: "legacy" | "postal"
	totalLength: number | null
}

/**
 * A locale from detection or a caller hint, with alternatives.
 */
export interface LocaleHint {
	locale: Intl.UnicodeBCP47LocaleIdentifier
	confidence: number
	alternatives: ReadonlyArray<{ locale: Intl.UnicodeBCP47LocaleIdentifier; confidence: number }>
	source: "caller" | "environment" | "machine" | "detected" | "ensemble"
	/**
	 * ISO 15924 scripts in the input, ranked by character share.
	 *
	 * The array is empty when no character of the input belongs to a script.
	 * `locale` stays a BCP-47 language tag.
	 */
	script: ReadonlyArray<{ script: BCP47.ScriptCode; confidence: number }>
	/**
	 * Diagnostic values that fed the inferred preferences, or null when none did.
	 * Locale and time zone are independent signals.
	 */
	evidence: {
		intlLocale: string | null
		timeZone: string | null
		environmentLocale: Intl.UnicodeBCP47LocaleIdentifier | null
	} | null
}

/**
 * The query kinds the kind classifier emits.
 *
 * The last four kinds describe the requested operation instead of the input's structure:
 *
 * - `bare_toponym`: a bare place name with no address components.
 *   Resolution uses it to report ambiguity.
 * - `route_pair`: two place names with no address grammar between them.
 *   The pipeline reports both readings and does no routing.
 * - `near_me`: a relative location query that needs the caller's position.
 * - `poi_category`: a POI category query with no search anchor.
 */
export const QueryKindSchema = z
	.enum([
		"postcode_only",
		"locality_only",
		"structured_address",
		"intersection",
		"po_box",
		"landmark",
		"poi_query",
		"vague",
		"bare_toponym",
		"route_pair",
		"near_me",
		"poi_category",
	])
	.meta({ id: "QueryKind", description: "The query kind the kind classifier assigned." })

export type QueryKind = z.infer<typeof QueryKindSchema>

/**
 * Advisory codes that report how a query was interpreted or what evidence is missing.
 */
export const QueryIntentCode = {
	/**
	 * Resolution found no single candidate that outranks the rest for a place with a recognized name.
	 */
	DeclaredAmbiguity: "declared_ambiguity",
	/**
	 * The query has two readings, listed in `evidence.interpretations`.
	 */
	DeclaredFork: "declared_fork",
	/**
	 * A relative query lacks the focus point it needs.
	 */
	FocusPointRequired: "focus_point_required",
	/**
	 * The query resolved to a POI category.
	 */
	POICategory: "poi_category",
	/**
	 * No matching feature exists in a cell whose coverage is complete enough to rule it out.
	 */
	CoverageQualifiedAbsence: "coverage_qualified_absence",
	/**
	 * An authority's designation for the resolved coordinate, backed by the authority's coverage record.
	 */
	AuthorityDesignation: "authority_designation",
	/**
	 * The resolved result is coarser than the parsed address.
	 * The evidence lists the unused components and both tiers.
	 */
	DeclaredCoarserAnswer: "declared_coarser_answer",
	/**
	 * The answer doesn't satisfy the request's `outcomeHint`.
	 *
	 * The text's evidence decided the answer, and the hint only ordered its candidates.
	 */
	OutcomeHintUnsatisfied: "outcome_hint_unsatisfied",
	/**
	 * The request's `outcomeFilter` admitted zero candidates, and the result lists zero places.
	 */
	OutcomeFilterEmpty: "outcome_filter_empty",
	/**
	 * The input matches a structural non-address pattern, such as an unanchored unit fragment,
	 * a placeholder sentinel, keyboard mash, or a non-postal numeric run, so geocoding abstains.
	 */
	NonAddressInput: "non_address_input",
	/**
	 * The request selected the `legal` profile.
	 * That profile admits ISO 19160-2 addressable objects only.
	 *
	 * A bare spatial grid reference therefore withheld its coordinates.
	 */
	GridReferenceWithheld: "grid_reference_withheld",
} as const

/**
 * {@link QueryIntentCode} as a schema.
 */
export const QueryIntentCodeSchema = z.enum(QueryIntentCode).meta({ id: "QueryIntentCode" })

/**
 * One of the {@link QueryIntentCode} values.
 */
export type QueryIntentCode = z.infer<typeof QueryIntentCodeSchema>

/**
 * A query-intent marker produced during classification.
 *
 * In v14 (#1682), markers may inform downstream soft ranking passes when explicitly consumed
 * by a conformance-safe compatibility stage, while remaining attributed in the response.
 */
export const QueryIntentMarkerSchema = z
	.object({
		/**
		 * The query kind that produced the marker.
		 * It must appear in the classifier result.
		 */
		kind: QueryKindSchema,
		code: QueryIntentCodeSchema,
		/**
		 * A `family:rule` identifier for the producer.
		 */
		mechanism: z.string(),
		/**
		 * Human-readable text.
		 *
		 * Branch on `code`, because its values stay fixed across releases.
		 */
		message: z.string(),
		/**
		 * Measurements from supporting sources, when available.
		 *
		 * Each `code` has its own measurement, so the record stays open.
		 */
		evidence: z.record(z.string(), z.unknown()).nullable(),
	})
	.meta({
		id: "QueryIntentMarker",
		description: "A query-intent signal attributed in the response and eligible for soft ranking.",
	})

export type QueryIntentMarker = z.infer<typeof QueryIntentMarkerSchema>

/**
 * The kind classifier's result.
 */
export interface QueryKindResult {
	kind: QueryKind
	confidence: number
	alternatives: ReadonlyArray<{ kind: QueryKind; confidence: number }>
	/**
	 * Advisories raised during kind classification.
	 */
	intentMarkers: ReadonlyArray<QueryIntentMarker> | null
}

/**
 * The soft-feature channels a classifier feeds its encoder, in feed order.
 *
 * Each is a per-piece feature row times a confidence, added to the token embedding
 * before the first transformer block: the postcode anchor, the gazetteer cue lexicon,
 * the country-surface lexicon, the street-type lexicon and the locality-surface lexicon.
 */
export const SOFT_CHANNEL_NAMES = ["anchor", "gazetteer", "country", "street_type", "locality_surface"] as const

/**
 * One of {@link SOFT_CHANNEL_NAMES}.
 */
export type SoftChannelName = (typeof SOFT_CHANNEL_NAMES)[number]

/**
 * One channel's pin: `production` feeds the channel as built, and `off` feeds zeros in its place.
 *
 * A zeroed channel is the state the training curriculum paints on a share of rows,
 * so a parse under an `off` pin reads a trained input state rather than an untrained one.
 */
export const ChannelPinSchema = z
	.enum(["production", "off"])
	.meta({ id: "ChannelPin", description: "`production` feeds the channel as built; `off` feeds zeros." })

export type ChannelPin = z.infer<typeof ChannelPinSchema>

/**
 * Pins over the soft-feature channels, keyed by {@link SoftChannelName}.
 *
 * An unlisted channel is `production`.
 */
export const ChannelPinsSchema = z
	.object(Object.fromEntries(SOFT_CHANNEL_NAMES.map((name) => [name, ChannelPinSchema.optional()])))
	.strict()
	.meta({
		id: "ChannelPins",
		description: "Per-channel feed pins; an unlisted channel is fed as built.",
	})

export type ChannelPins = Partial<Record<SoftChannelName, ChannelPin>>

/**
 * The parse register.
 *
 * `fragmented` suits search input and `formatted` suits complete postal records.
 */
export const InputModeSchema = z
	.enum(["fragmented", "formatted"])
	.meta({ id: "InputMode", description: "The parse register." })

export type InputMode = z.infer<typeof InputModeSchema>

/**
 * A parse register, or `"auto"` to let {@link deriveInputMode} derive it from the query kind.
 */
export const InputModeSelectionSchema = z
	.enum(["fragmented", "formatted", "auto"])
	.meta({ id: "InputModeSelection", description: 'The parse register, or `"auto"` to derive it from the input.' })

export type InputModeSelection = z.infer<typeof InputModeSelectionSchema>

/**
 * Resolves an input-mode selection.
 *
 * An explicit register passes through.
 * `"auto"` maps complete-address kinds to `formatted` and every other kind to `fragmented`.
 */
export function deriveInputMode(selection: InputModeSelection, kind: QueryKind): InputMode {
	if (selection !== "auto") return selection

	switch (kind) {
		case "structured_address":
		case "po_box":
		case "intersection":
			return "formatted"
		default:
			return "fragmented"
	}
}

/**
 * The relation between a POI subject and its anchor, as the query phrased it.
 */
export const POISpatialRelationSchema = z.enum(["comma", "near", "in", "at", "around", "to", "by", "on"])

export type POISpatialRelation = z.infer<typeof POISpatialRelationSchema>

const POICategorySubjectSchema = z.object({
	kind: z.literal("category"),
	/**
	 * Category IDs to search together.
	 * The order doesn't rank these values.
	 */
	categoryIDs: z.array(z.string()),
	matched: z.string(),
	/**
	 * Categories that the resolved anchor country excludes.
	 */
	countryBinding: z
		.object({ anchorCountry: z.string().nullable(), excludedCategoryIDs: z.array(z.string()) })
		.nullable(),
})

const POIBrandSubjectSchema = z.object({
	kind: z.literal("brand"),
	name: z.string(),
	wikidata: z.string().nullable(),
	matched: z.string(),
})

const POINameSubjectSchema = z.object({ kind: z.literal("name"), text: z.string() })

/**
 * The parsed spatial anchor of a POI query.
 */
const POIAnchorSchema = z.object({
	text: z.string().nullable(),
	tree: AddressTreeSchema.nullable(),
	/**
	 * A caller-supplied location, used when no anchor tree is available.
	 */
	biasPoint: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
	radiusM: z.number().nullable(),
})

/**
 * A structured POI query that classification hands to search executors.
 */
export const POIIntentSchema = z
	.object({
		subject: z.discriminatedUnion("kind", [POICategorySubjectSchema, POIBrandSubjectSchema, POINameSubjectSchema]),
		/**
		 * The relation between the subject and the anchor.
		 */
		relation: POISpatialRelationSchema.nullable(),
		/**
		 * The parsed spatial anchor, when the query has one.
		 */
		anchor: POIAnchorSchema.nullable(),
		limit: z.number().nullable(),
		offset: z.number().nullable().optional(),
	})
	.meta({ id: "POIIntent", description: "A structured POI query." })

export type POIIntent = z.infer<typeof POIIntentSchema>

/**
 * One POI search result.
 */
export const POIResultSchema = z
	.object({
		name: z.string().nullable(),
		categoryID: z.string().nullable(),
		brandWikidata: z.string().nullable(),
		latitude: z.number(),
		longitude: z.number(),
		country: z.string(),
		confidence: z.number(),
		/**
		 * The Overture GERS ID.
		 */
		gersID: z.string().nullable(),
		/**
		 * WOF ancestry, deepest first.
		 * It is `null` when no reverse geocoder is configured.
		 */
		ancestry: z
			.array(z.object({ placetype: z.string(), name: z.string(), wofID: z.number() }))
			.readonly()
			.nullable(),
		distanceM: z.number().nullable(),
		/**
		 * Stored street address when the POI layer includes a street column.
		 */
		street: z.string().nullable().optional(),
	})
	.meta({ id: "POIResult", description: "One POI search result." })

export type POIResult = z.infer<typeof POIResultSchema>

/**
 * How a POI query executed spatially.
 */
export const POISearchScopeSchema = z.enum(["bbox", "radius", "brand", "name"])

export type POISearchScope = z.infer<typeof POISearchScopeSchema>

/**
 * Explicit caller mobility mode for scope conditioning.
 *
 * Never inferred from city density or geographic context.
 *
 * @public
 */
export const ScopeMobility = {
	Walking: "walking",
	Cycling: "cycling",
	Driving: "driving",
	Transit: "transit",
} as const

/**
 * {@link ScopeMobility} as a schema.
 */
export const ScopeMobilitySchema = z.enum(ScopeMobility)

export type ScopeMobility = z.infer<typeof ScopeMobilitySchema>

/**
 * Declarative constraint set from which POI search scope is derived as a whole.
 */
export const POIScopeConstraintSetSchema = z.object({
	anchor: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
	containment: z
		.object({
			name: z.string().nullable(),
			country: z.string().nullable(),
			bbox: z
				.object({
					minLat: z.number(),
					maxLat: z.number(),
					minLon: z.number(),
					maxLon: z.number(),
				})
				.nullable(),
		})
		.nullable(),
	mobility: ScopeMobilitySchema.nullable(),
	categoryIDs: z.array(z.string()).readonly(),
})

export type POIScopeConstraintSet = z.infer<typeof POIScopeConstraintSetSchema>

/**
 * Spatial scope exported directly by the POI executor.
 *
 * Reported scope matches executed scope by construction.
 */
export const POISearchScopeDescriptorSchema = z.object({
	role: z.literal(RegionGeometryRole.SearchScope),
	mode: POISearchScopeSchema,
	center: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
	bbox: z
		.object({
			minLat: z.number(),
			maxLat: z.number(),
			minLon: z.number(),
			maxLon: z.number(),
		})
		.nullable(),
	radiusM: z.number().nullable(),
	country: z.string().nullable(),
	constraints: POIScopeConstraintSetSchema,
})

export type POISearchScopeDescriptor = z.infer<typeof POISearchScopeDescriptorSchema>

/**
 * Pagination and completeness metadata for an executed POI query.
 */
export const POISearchMetadataSchema = z.object({
	scope: POISearchScopeSchema,
	totalMatched: z.number(),
	returned: z.number(),
	offset: z.number(),
	limit: z.number(),
	truncated: z.boolean(),
	scopeDescriptor: POISearchScopeDescriptorSchema.optional(),
})

export type POISearchMetadata = z.infer<typeof POISearchMetadataSchema>

/**
 * The result of POI handling: an intent with optional results, or an abstention with a reason.
 */
export const POIQueryResultSchema = z
	.discriminatedUnion("type", [
		z.object({
			type: z.literal("intent"),
			intent: POIIntentSchema,
			results: z.array(POIResultSchema).nullable(),
			search: POISearchMetadataSchema.optional(),
			negativeOutcome: NegativeOutcomeKindSchema.optional(),
		}),
		z.object({
			type: z.literal("abstain"),
			reason: z.string(),
			negativeOutcome: NegativeOutcomeKindSchema.optional(),
		}),
	])
	.meta({ id: "POIQueryResult", description: "A POI intent with its results, or an abstention." })

export type POIQueryResult = z.infer<typeof POIQueryResultSchema>

/**
 * Structural phrase shapes that the phrase grouper proposes before classification.
 */
export type PhraseKind =
	| "NUMERIC"
	| "STREET_PHRASE"
	| "LOCALITY_PHRASE"
	| "REGION_ABBREVIATION"
	| "POSTCODE"
	| "VENUE_PHRASE"
	| "HYPHENATED_COMPOUND"

/**
 * A phrase grouper's proposal for one span.
 */
export interface PhraseProposal {
	span: Section
	kindHypothesis: PhraseKind
	confidence: number
}

/**
 * A stage that groups input tokens into phrase proposals.
 */
export interface PhraseGrouper {
	group(input: NormalizedInputLite, shape: QueryShapeLite, locale: LocaleHint): Promise<PhraseProposal[]>
}

/**
 * The methods the pipeline calls on an FST gazetteer matcher.
 */
export interface FSTMatcherLike {
	walk(tokens: string[]): { stateID: number; accepted: boolean; depth: number } | null
	walkFrom(
		prev: { stateID: number; depth: number },
		token: string
	): { stateID: number; accepted: boolean; depth: number } | null
	accepting(stateID: number): Array<{ wofID: number; placetype: string; referential: number; name?: string }>
}

/**
 * One admin ancestor an anchored postcode asserts.
 */
export interface AnchorRegionAncestor {
	/**
	 * The WOF placetype, such as `"region"`.
	 */
	placetype: string
	wofID: number
	/**
	 * The gazetteer name that the prior compares with the written surface.
	 */
	name: string
}

/**
 * The admin ancestry a postcode's anchor asserts, read by the anchor-region prior.
 */
export interface AnchorRegionLookupLike {
	/**
	 * Returns the ancestors the index asserts for `postcode` in `country`, coarsest first.
	 *
	 * The array is empty when no index covers the country or the index holds no unanimous
	 * answer for the postcode, as for a prefix whose units sit in two regions.
	 */
	ancestorsFor(postcode: string, country: string): readonly AnchorRegionAncestor[]
}

/**
 * Venue-head lookups for one country.
 * Each method returns a bias in natural-log units or `null`.
 */
export interface VenueHeadLexiconLike {
	/**
	 * The bias of `word` as the first word of a venue name.
	 */
	first(word: string): number | null
	/**
	 * The bias of `word` as the last word of a venue name.
	 */
	last(word: string): number | null
	/**
	 * The bias of the longest suffix of `word`, shorter than `word`, that marks a venue name.
	 */
	suffix(word: string): number | null
}

/**
 * Overrides for the venue-head prior.
 */
export interface VenueHeadPriorOpts {
	/**
	 * Multiplier on the lexicon's bias.
	 *
	 * The prior's own default applies when this is absent.
	 */
	biasScale?: number
	/**
	 * Maximum bias, in logits, on any one cell.
	 *
	 * The table's biases are log rate ratios and seldom exceed 6.
	 * The cap bounds a scaled bias.
	 *
	 * @defaultValue `6`
	 */
	maxBias?: number
	/**
	 * The most words the venue span extends from its head.
	 *
	 * @defaultValue `3`
	 */
	extensionWords?: number
	/**
	 * Factor applied to the bias once for each word between a word and its head.
	 *
	 * The shipped model's venue logits trail the winning label by a near-constant margin
	 * across a landmark name's pieces, so the default extends the head's bias undiminished.
	 *
	 * @defaultValue `1`
	 */
	extensionDecay?: number
	/**
	 * Whether a word is a street-type affix, in `normalizeFSTToken` form.
	 *
	 * A head followed by one is a street name (`Museum Street`) and gets no bias,
	 * and an extension stops at one.
	 */
	isStreetAffix?: (word: string) => boolean
	/**
	 * Whether a segment's words, joined by single spaces in `normalizeFSTToken` form,
	 * are a country name, as `united states of america` is.
	 *
	 * No word of such a segment heads a venue, so `of America` keeps its country reading.
	 */
	isCountryName?: (segment: string) => boolean
}

/**
 * The venue-head lexicon a pipeline stage selects for one parse, with the prior's overrides.
 */
export interface VenueHeadStage {
	venueHead: VenueHeadLexiconLike
	venueHeadOpts?: VenueHeadPriorOpts
}

/**
 * Options for {@link AddressClassifier.parse}.
 */
export interface ClassifierOpts {
	/**
	 * The pipeline's query shape.
	 * Classifiers read its format hits.
	 */
	queryShape?: Pick<QueryShapeLite, "knownFormats">
	inputMode?: InputMode
	/**
	 * The ISO 3166-1 alpha-2 country the caller expects the address to be in.
	 *
	 * A model with a `locale_hint` input reads it as evidence it can overrule,
	 * and other classifiers ignore it.
	 */
	localeHint?: string
	/**
	 * The outcome kind the caller expects (e.g. `natural.mountain`).
	 *
	 * A model with an `outcome_hint` input reads it as evidence it can overrule,
	 * and other classifiers ignore it.
	 */
	outcomeHint?: string
	/**
	 * When true, a span whose closest other tag scores within `INTERPRETATION_MARGIN`
	 * records that runner-up tag in `node.interpretations` for outcome head ordering.
	 */
	runnerUpInterpretations?: boolean
	fst?: FSTMatcherLike | null
	fstBiasScale?: number
	/**
	 * The street-morphology matcher for the street-context check.
	 * The pipeline sets its emission weights to zero.
	 */
	fstStreetMorphology?: FSTMatcherLike
	/**
	 * Emission-prior weights for the street-morphology matcher.
	 */
	fstStreetMorphologyOpts?: { biasScale?: number; dependentLocalityPenalty?: number; numberedSegmentOnly?: boolean }
	/**
	 * The scale for positive street-context emissions.
	 */
	fstStreetContextPositiveScale?: number
	/**
	 * The admin ancestry of an anchored postcode, for the anchor-region prior.
	 *
	 * The prior raises an FST region match to the full bias when the postcode the anchor
	 * channel fired on asserts that region and the written name is the region's own name.
	 * It runs only with `fst` and the classifier's postcode anchor lookup.
	 */
	anchorRegions?: AnchorRegionLookupLike
	/**
	 * Venue-head lookups for the input's country.
	 *
	 * Their prior biases a venue head word and the words of its phrase toward `venue`.
	 * Absent, the prior doesn't run.
	 */
	venueHead?: VenueHeadLexiconLike
	/**
	 * Overrides for the venue-head prior's bias magnitudes and extension.
	 */
	venueHeadOpts?: VenueHeadPriorOpts
	/**
	 * Applies deterministic postcode repair after decoding.
	 */
	postcodeRepair?: boolean
	/**
	 * How the classifier treats letter case.
	 *
	 * @defaultValue {@linkcode DEFAULT_CASE_NORMALIZATION}
	 */
	caseNormalization?: CaseNormalization
	/**
	 * Reconciles differing BIO tags among the pieces of one word.
	 */
	enforceWordConsistency?: WordConsistencySetting
	placetypePair?: PlacetypePairSelection
	/**
	 * Whether the placetype-pair prior leaves separator pieces unbiased.
	 */
	pairPriorWordPieces?: boolean
	/**
	 * Whether a segment child's pair bias leaves out the same-field postcode its probe key stripped.
	 */
	pairPriorChildPostcodeStrip?: boolean
}

/**
 * The word-consistency settings that the runtime and evaluation paths both use.
 */
export const WORD_CONSISTENCY_SHIP_DEFAULT = {
	skipByteFallbackWords: true,
	splitOnPunctuation: true,
} as const satisfies WordConsistencyOpts

/**
 * A classifier that parses text into an address tree.
 */
export interface AddressClassifier {
	parse(text: string, opts?: ClassifierOpts): Promise<AddressTree>
}

/**
 * Detects the input's locale.
 *
 * A caller hint takes precedence over environment and machine preferences.
 */
export type LocaleDetector = (
	input: NormalizedInputLite,
	shape: QueryShapeLite,
	opts?: {
		hint?: Intl.UnicodeBCP47LocaleIdentifier
		machinePreferences?: MachinePreferences
		environmentLocale?: Intl.UnicodeBCP47LocaleIdentifier
	}
) => Promise<LocaleHint>

/**
 * The stage implementations that the runtime pipeline composes.
 *
 * Every stage is optional, and a missing stage is skipped or replaced by its built-in default.
 */
export interface RuntimePipelineStages {
	normalize?: (raw: string, opts?: { locale?: string }) => NormalizedInputLite
	computeQueryShape?: (input: NormalizedInputLite | string) => QueryShapeLite
	detectLocale?: LocaleDetector
	classifyKind?: (input: NormalizedInputLite, shape: QueryShapeLite, locale: LocaleHint) => Promise<QueryKindResult>
	/**
	 * The coarse country placer.
	 *
	 * A placed country becomes a resolver prior.
	 * A `null` or `"OTHER"` country adds no prior.
	 *
	 * The optional posterior contains the full country distribution.
	 */
	placeCountry?: (normalizedText: string) => {
		country: string | null
		confidence: number
		posterior?: Record<string, number>
	}
	/**
	 * The POI handler.
	 * A `null` result falls through to the full parse.
	 */
	poiIntent?: (input: NormalizedInputLite, locale: LocaleHint, opts?: PipelineOpts) => Promise<POIQueryResult | null>
	/**
	 * The phrase grouper.
	 *
	 * Its proposals appear in the result and feed the grouper audit.
	 */
	groupPhrases?: (input: NormalizedInputLite, shape: QueryShapeLite, locale: LocaleHint) => Promise<PhraseProposal[]>
	classifier?: AddressClassifier
	/**
	 * The FST matcher that adds gazetteer emission biases.
	 */
	fst?: FSTMatcherLike
	/**
	 * The street-morphology matcher.
	 *
	 * The street-context check and numbered-segment affix prior run when `fst` is also set.
	 */
	streetMorphology?: FSTMatcherLike
	/**
	 * The admin ancestry of an anchored postcode, for the anchor-region prior.
	 * The prior runs only when `fst` is also set.
	 */
	anchorRegions?: AnchorRegionLookupLike
	/**
	 * The venue-head lexicon for the detected locale with the prior's overrides, or `null` for none.
	 *
	 * The pipeline calls it once per parse with the locale hint and passes both to the classifier.
	 */
	venueHead?: (locale: LocaleHint) => VenueHeadStage | null
	resolver?: Resolver
	/**
	 * The backend for resolver candidate and parent-chain lookups during reconciliation.
	 */
	resolverBackend?: ResolverBackend
	/**
	 * Optional spatial extent lookup returning intersecting country shares for an opted-in `focus`.
	 */
	resolveFocusCountries?: (
		bbox: readonly [minLon: number, minLat: number, maxLon: number, maxLat: number]
	) => readonly FocusPlaceShare[]
}

/**
 * Stage durations in milliseconds, keyed by stage name.
 */
export type PipelineTiming = Record<string, number>
