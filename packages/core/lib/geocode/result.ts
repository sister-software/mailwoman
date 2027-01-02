// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The geocode result: the data shape one geocoded input projects to.
 *
 * The schemas here define the shapes, and each type is inferred from its schema.
 * The `mailwoman` package computes the result and the HTTP surfaces serve it.
 */

import { POSTAL_STANDARDS, STANDARDIZATION_ISSUE_CODES } from "@mailwoman/codex/address/standardize"
import {
	DerivationProjectionSchema,
	EpistemicStatusSchema,
	NameMatchSchema,
	TranscriptionCandidateSchema,
} from "@mailwoman/evidence"
import { LICENSE_OBLIGATIONS } from "@mailwoman/license/obligations"
import { RESOLUTION_TIERS, type ResolutionTier } from "@mailwoman/sdk/wire/geocode"
import { z } from "zod"

import { DroppedSpanSchema } from "#decoder/serialize/json"
import { ComponentTagSchema } from "#decoder/types"
import { QueryIntentMarkerSchema } from "#pipeline/types"
import {
	ADDRESS_LIFECYCLE_STATUSES,
	ADDRESS_PLACEMENTS,
	ADDRESS_POSITION_PREFERENCES,
	NUMBER_MATCH_KINDS,
	STREET_MATCH_KINDS,
} from "#resolver/lookup-types"
import { ScoreUnmeasuredReason } from "#resolver/types"
import { WORK_BUDGET_OPERATIONS } from "#resolver/work-budget"

/**
 * The geocoder resolution tier that produced a coordinate.
 */
export const ResolutionTierSchema = z
	.enum(RESOLUTION_TIERS)
	.meta({ id: "ResolutionTier", description: "The geocoder tier that produced the coordinate." })

/**
 * Whether a geocode result identifies an addressable object (`address`) or a spatial grid
 * or coordinate reference (`grid_reference`).
 *
 * @public
 */
export const GeocodeResultKind = {
	Address: "address",
	GridReference: "grid_reference",
} as const

/**
 * One of the {@link GeocodeResultKind} values.
 *
 * @public
 */
export type GeocodeResultKind = (typeof GeocodeResultKind)[keyof typeof GeocodeResultKind]

/**
 * Zod schema for {@link GeocodeResultKind}.
 *
 * @public
 */
export const GeocodeResultKindSchema = z.enum([GeocodeResultKind.Address, GeocodeResultKind.GridReference]).meta({
	id: "GeocodeResultKind",
	description:
		"Whether the result identifies an addressable object (`address`) or a spatial grid or coordinate reference (`grid_reference`).",
})

/**
 * Response profile governing whether bare spatial grid references may supply coordinates.
 *
 * - `functional` (default): returns both addressable objects and spatial grid references.
 * - `legal`: admits ISO 19160-2 addressable objects only.
 *   Bare spatial grid references withhold coordinates and report `epistemic_status: "unresolved"`.
 *
 * @public
 */
export const GeocodeProfile = {
	Legal: "legal",
	Functional: "functional",
} as const

/**
 * One of the {@link GeocodeProfile} values.
 *
 * @public
 */
export type GeocodeProfile = (typeof GeocodeProfile)[keyof typeof GeocodeProfile]

/**
 * Zod schema for {@link GeocodeProfile}.
 *
 * @public
 */
export const GeocodeProfileSchema = z.enum([GeocodeProfile.Legal, GeocodeProfile.Functional]).meta({
	id: "GeocodeProfile",
	description:
		"Geocoding profile: `functional` (default) allows spatial grid references; `legal` withholds coordinates for bare spatial grid references.",
})

const GRID_REFERENCE_TIERS: ReadonlySet<ResolutionTier> = new Set<ResolutionTier>([
	"plus_code",
	"digipin",
	"spatial_id",
	"h3",
	"geohash",
	"coordinate",
])

/**
 * Maps a {@link ResolutionTier} to its {@link GeocodeResultKind}.
 *
 * Spatial grid and coordinate tiers (`plus_code`, `digipin`, `spatial_id`, `h3`, `geohash`, `coordinate`)
 * map to `"grid_reference"`, and all addressable tiers (`address_point`, `interpolated`,
 * `intersection`, `street`, `postcode`, `admin`, `venue`) map to `"address"`.
 *
 * @public
 */
export function resultKindForTier(tier: ResolutionTier): GeocodeResultKind {
	return GRID_REFERENCE_TIERS.has(tier) ? GeocodeResultKind.GridReference : GeocodeResultKind.Address
}

/**
 * One entry of {@link GeocodeResult.hierarchy}, locality to country, most specific first.
 */
export const HierarchyEntrySchema = z
	.object({
		tag: z.string(),
		/**
		 * The raw parsed span.
		 */
		value: z.string(),
		/**
		 * The resolved gazetteer name.
		 */
		name: z.string(),
		lat: z.number().nullable(),
		lon: z.number().nullable(),
		placeID: z.string().nullable(),
		/**
		 * `true` when the winner's ancestor chain vouches for this entry, `false` when it
		 * resolved outside the winner's lineage, and `null` when the lineage is unverifiable.
		 */
		in_winner_lineage: z.boolean().nullable(),
	})
	.meta({ id: "HierarchyEntry", description: "One resolved admin level, most specific first." })

export type HierarchyEntry = z.infer<typeof HierarchyEntrySchema>

/**
 * Why a candidate's `score` is null.
 */
export const ScoreUnmeasuredReasonSchema = z
	.enum(Object.values(ScoreUnmeasuredReason))
	.meta({ id: "ScoreUnmeasuredReason", description: "Why a candidate's score is null." })

/**
 * One member of a place's outcome set.
 */
export const OutcomeMembershipSchema = z
	.object({
		/**
		 * The outcome kind, such as `natural.mountain`.
		 */
		outcome: z.string(),
		/**
		 * True when one source asserts the member and another denies it.
		 * The member stays in the set.
		 */
		contested: z.boolean(),
		/**
		 * Where the member came from: the data layer and `default` or `asserted`, as in `landmarks:asserted`.
		 */
		sources: z.array(z.string()),
	})
	.meta({ id: "OutcomeMembership", description: "One member of a place's outcome set." })

/**
 * Whether the loaded model reads the outcome hint and has an outcome head.
 */
export const OutcomeHintModelSchema = z
	.enum(["applied", "unsupported"])
	.meta({ id: "OutcomeHintModel", description: "Whether the loaded model reads the outcome hint." })

/**
 * One place the resolver weighed for a parsed span: the winner first, then the places it passed over.
 */
export const GeocodeCandidateSchema = z
	.object({
		/**
		 * The resolved gazetteer name.
		 */
		name: z.string(),
		/**
		 * The parsed span's component tag.
		 */
		tag: z.string(),
		/**
		 * The raw parsed span.
		 */
		value: z.string(),
		/**
		 * The gazetteer placetype of the place, such as `locality` or `region`.
		 */
		placetype: z.string(),
		lat: z.number(),
		lon: z.number(),
		countryCode: z.string().nullable(),
		placeID: z.string().nullable(),
		/**
		 * The resolver's ranking score for this candidate, larger ranking higher.
		 *
		 * Scores compare candidates within one span and have no unit across spans or answers.
		 * The field is null when the score is a rank without a measurement behind it.
		 * `scoreUnmeasured` then holds the reason.
		 */
		score: z.number().nullable(),
		/**
		 * Why `score` is null: `population_unrecorded` when the gazetteer ranks by a population
		 * it doesn't record for the place, `unrecorded` when the resolver recorded no score.
		 *
		 * The field is absent when `score` holds a value.
		 */
		scoreUnmeasured: ScoreUnmeasuredReasonSchema.optional(),
		/**
		 * True when the input matched an alias of this place, such as a former name, and differs from `name`.
		 *
		 * The field is absent when the input matched the primary name.
		 */
		matchedAlias: z.literal(true).optional(),
		/**
		 * True when a hard scope excluded this place: it lies outside the default country
		 * or the caller's parent place, so it couldn't answer.
		 *
		 * The field is absent for a place inside the scope.
		 */
		outsideScope: z.literal(true).optional(),
		/**
		 * The place's outcome set, each member with its `contested` flag and its sources.
		 *
		 * The field is present when the request set `outcomeHint` or `outcomeFilter`.
		 */
		outcomes: z.array(OutcomeMembershipSchema).optional(),
		/**
		 * Name-variant provenance (`kind`, `attestation`, `script`) of the matched surface.
		 *
		 * Omitted when the artifact doesn't record variant metadata.
		 */
		match: NameMatchSchema.optional(),
	})
	.meta({ id: "GeocodeCandidate", description: "A place the resolver weighed for one parsed span." })

export type GeocodeCandidate = z.infer<typeof GeocodeCandidateSchema>

/**
 * The verdict for one parsed admin qualifier.
 */
export const AdminCoherenceVerdictSchema = z.enum(["confirmed", "contradicted", "unstated", "unverifiable"])

export type AdminCoherenceVerdict = z.infer<typeof AdminCoherenceVerdictSchema>

/**
 * Whether the variant-alias exemption lifted a node's winner past the cross-country alias penalty.
 */
export const VariantAliasExemptionSchema = z
	.enum(["applied", "not_applied"])
	.meta({ id: "VariantAliasExemption", description: "Whether the variant-alias exemption chose a node's winner." })

export type VariantAliasExemption = z.infer<typeof VariantAliasExemptionSchema>

/**
 * Whether the winner's resolved ancestry confirms, contradicts or cannot check
 * the parsed `region` and `country`.
 *
 * `unstated` is the explicit claim that the input had no such qualifier.
 */
export const AdminCoherenceReportSchema = z
	.object({ region: AdminCoherenceVerdictSchema, country: AdminCoherenceVerdictSchema })
	.meta({ id: "AdminCoherenceReport", description: "Flag-only verdicts for the parsed region and country." })

export type AdminCoherenceReport = z.infer<typeof AdminCoherenceReportSchema>

/**
 * The resolved candidate tiers eligible for extent-based selection when rooftop and interpolation miss.
 */
export const AdminChoiceTierSchema = z
	.enum(["street", "postcode", "locality"])
	.meta({ id: "AdminChoiceTier", description: "Resolved candidate tier eligible for extent-based selection." })

export type AdminChoiceTier = z.infer<typeof AdminChoiceTierSchema>

/**
 * The rule that selected the winning place over a coarser agreeing candidate.
 */
export const AdminChoiceRuleSchema = z
	.enum(["smaller_extent"])
	.meta({ id: "AdminChoiceRule", description: "Rule that selected the winning place over a coarser candidate." })

export type AdminChoiceRule = z.infer<typeof AdminChoiceRuleSchema>

/**
 * Extent-based selection provenance among agreeing `street`, `postcode`, and `locality` hits.
 *
 * Set when `extentAdminWinner` picks a candidate contained inside a coarser bounding box.
 * It is populated only when that candidate supplies the answer's coordinate.
 */
export const AdminChoiceSchema = z
	.object({
		/**
		 * The resolved tier that supplied the coordinate (`street`, `postcode`, or `locality`).
		 */
		chosen_tier: AdminChoiceTierSchema,
		/**
		 * The resolved place name or span value of the winning candidate, or null when unrecorded.
		 */
		chosen_name: z.string().nullable(),
		/**
		 * Approximate bounding-box area of the chosen candidate in square kilometers, or null when unmeasured.
		 */
		chosen_area_km2: z.number().nonnegative().nullable(),
		/**
		 * The coarser resolved tier whose bounding box contained the chosen candidate.
		 */
		over_tier: AdminChoiceTierSchema,
		/**
		 * Approximate bounding-box area of the coarser candidate in square kilometers, or null when unmeasured.
		 */
		over_area_km2: z.number().nonnegative().nullable(),
		/**
		 * Selection rule that picked the winning candidate.
		 */
		rule: AdminChoiceRuleSchema,
		/**
		 * Spatial containment check satisfied by the winning candidate against the coarser candidate.
		 */
		containment: z.enum(["point_in_bbox"]),
	})
	.meta({
		id: "AdminChoice",
		description: "Provenance of extent-based selection among agreeing street, postcode, and locality candidates.",
	})

export type AdminChoice = z.infer<typeof AdminChoiceSchema>

/**
 * One authoritative-provider match, field for field from the provider's answer.
 */
export const AuthoritativeAssertionMatchSchema = z.object({
	provider_place_id: z.string(),
	object_ids: z.record(z.string(), z.string()).nullable(),
	canonical_fields: z.record(z.string(), z.string()).nullable(),
	lat: z.number().nullable(),
	lon: z.number().nullable(),
	precision: z.string().nullable(),
	match_status: z.enum(["exact", "approximate"]),
	provider_score: z.number().nullable(),
})

export type AuthoritativeAssertionMatch = z.infer<typeof AuthoritativeAssertionMatchSchema>

/**
 * A configured authoritative provider's answer.
 *
 * `status` is the provider's response status plus `transport_error`.
 * `matches` is non-null exactly when the provider returned candidates: one for `matched`,
 * all of them in the provider's order for `ambiguous`.
 */
export const AuthoritativeAssertionSchema = z
	.object({
		provider: z.string(),
		status: z.enum(["matched", "ambiguous", "refused", "transport_error"]),
		matches: z.array(AuthoritativeAssertionMatchSchema).nullable(),
		attribution: z.string().nullable(),
		license: z.string().nullable(),
		retrieved_at: z.string().nullable(),
		dataset_version: z.string().nullable(),
		/**
		 * `transport_error` only: the thrown message, verbatim.
		 */
		error: z.string().nullable(),
	})
	.meta({ id: "AuthoritativeAssertion", description: "A configured authoritative provider's answer." })

export type AuthoritativeAssertion = z.infer<typeof AuthoritativeAssertionSchema>

/**
 * A parsed component that the answer's coordinate ignored or relaxed.
 *
 * - `postcode_move_refused`: the postcode resolved too far from the selected locality.
 * - `postcode_unfollowed`: the lookup ignored a stated postcode or reverted a postcode move.
 * - `postcode_edit1_recovered`: one exact `(postcode, street, number)` hit repaired a postcode edit.
 * - `rooftop_outside_locality`: the address-point row lies too far from the selected
 *   locality, and no alternative locality lies near it.
 *   The coordinate is the rooftop.
 *   The hierarchy still holds the selected locality.
 *   The rooftop contradicts that locality.
 * - `locality_neighbor_suburb`: the lookup missed the locality and matched a compact adjacent suburb.
 * - `house_number_base_fallback`: the address-point lookup missed every
 *   spelling of the written house number and answered from the base number,
 *   so the coordinate belongs to a neighboring or parent number.
 * - `street_directional_relaxed`: the address-point, interpolation, or street lookup missed
 *   every written street key and answered from a scoped street differing by a directional.
 * - `street_bare_core`: the address-point or street lookup matched a thoroughfare-less
 *   query core against a unique scoped street with a thoroughfare type.
 * - `street_fuzzy_edit1`: the address-point lookup missed exact and canonical-alias keys
 *   and answered from the unique street in the postcode or locality scope within one
 *   character edit of the query street core, confirmed by the house number.
 */
export const UnfollowedComponentSchema = z.object({
	tag: ComponentTagSchema,
	value: z.string(),
	reason: z.enum([
		"postcode_move_refused",
		"postcode_unfollowed",
		"postcode_edit1_recovered",
		"rooftop_outside_locality",
		"locality_neighbor_suburb",
		"house_number_base_fallback",
		"street_directional_relaxed",
		"street_bare_core",
		"street_fuzzy_edit1",
	]),
	/**
	 * The distance in kilometers that following this component would have moved
	 * the answer, when the resolver measured one.
	 */
	distance_km: z.number().optional(),
})

export type UnfollowedComponent = z.infer<typeof UnfollowedComponentSchema>

/**
 * How an address-point hit's stored house number relates to the query's normalized house number.
 */
export const NumberMatchKindSchema = z
	.enum(NUMBER_MATCH_KINDS)
	.meta({ id: "NumberMatchKind", description: "How the matched house number relates to the written number." })

/**
 * How an address-point or interpolated hit's stored street key relates to the
 * query's primary normalized street key.
 */
export const StreetMatchKindSchema = z
	.enum(STREET_MATCH_KINDS)
	.meta({ id: "StreetMatchKind", description: "How the matched street key relates to the written street." })

/**
 * The stored register key that answered an `address_point` or `interpolated` lookup
 * and how that key relates to the query's normalized key.
 */
export const MatchedKeySchema = z
	.object({
		matchedNumber: z.string().optional(),
		numberMatch: NumberMatchKindSchema.optional(),
		matchedStreet: z.string().optional(),
		streetMatch: StreetMatchKindSchema.optional(),
	})
	.meta({
		id: "MatchedKey",
		description: "The stored house-number or street key that answered an address-point or interpolated lookup.",
	})

export type MatchedKey = z.infer<typeof MatchedKeySchema>

/**
 * Normalized placement class for an address-point coordinate.
 */
export const AddressPlacementSchema = z
	.enum(ADDRESS_PLACEMENTS)
	.meta({ id: "AddressPlacement", description: "Normalized placement class for an address-point coordinate." })

/**
 * Caller-selectable placement classes for ranking multi-position address-point candidates.
 */
export const AddressPositionPreferenceSchema = z.enum(ADDRESS_POSITION_PREFERENCES).meta({
	id: "AddressPositionPreference",
	description: "Preferred placement class when multiple candidate positions share one address key.",
})

/**
 * One ranked candidate coordinate returned for an address-point lookup when `includePositions` is enabled.
 */
export const AddressPositionSchema = z
	.object({
		lat: z.number(),
		lon: z.number(),
		/**
		 * Normalized placement class from `detail.db`, or null when unrecorded.
		 */
		placement: AddressPlacementSchema.nullable(),
		/**
		 * Raw placement string from `detail.db`, or null when unrecorded.
		 */
		rawPlacement: z.string().nullable(),
		source: z.string(),
		authority: z.string().nullable(),
		unit: z.string().nullable(),
		/**
		 * Distance in meters from the resolved place when supplied, or null.
		 */
		distanceM: z.number().nullable(),
		/**
		 * True for the single winning candidate selected by the ranking policy.
		 */
		chosen: z.boolean(),
	})
	.meta({
		id: "AddressPosition",
		description: "One ranked candidate coordinate returned for an address-point lookup.",
	})

export type AddressPosition = z.infer<typeof AddressPositionSchema>

/**
 * ISO 19160-1 lifecycle status for a matched street alias.
 *
 * @public
 */
export const AddressLifecycleStatusSchema = z
	.enum(ADDRESS_LIFECYCLE_STATUSES)
	.meta({ id: "AddressLifecycleStatus", description: "ISO 19160-1 lifecycle status for a matched street alias." })

/**
 * Locality key, postcode, placement, optional external record identifiers,
 * and optional historical alias provenance from the matched address-point row.
 */
export const RooftopSchema = z.object({
	localityNorm: z.string().nullable(),
	postcode: z.string().nullable(),
	/**
	 * Normalized coordinate placement class (`entrance`, `rooftop`, `parcel`, `access`, `unknown`),
	 * present when `detail.db` records a placement string.
	 */
	placement: AddressPlacementSchema.optional(),
	/**
	 * Publisher canonical record identifier (for example an Ordnance Survey `UPRN` or customer record ID),
	 * present when the answering address-point layer stores one.
	 */
	sourceRecordID: z.string().optional(),
	/**
	 * Structured publisher external identifiers (for example `{ uprn, usrn, toid }`),
	 * present when the answering address-point layer stores them.
	 */
	externalIDs: z.record(z.string(), z.string()).optional(),
	/**
	 * Lifecycle status of the matched street alias when the lookup resolved through
	 * a `retired` or `historical` alias.
	 */
	matched_status: AddressLifecycleStatusSchema.optional(),
	/**
	 * Canonical active street name that superseded the matched `retired` or `historical` alias.
	 */
	current_street: z.string().optional(),
	/**
	 * True when build-time multi-source deduplication marked this coordinate as disputed
	 * due to cross-source disagreement in `(50 m, 500 m)`.
	 */
	disputed: z.boolean().optional(),
})

export type Rooftop = z.infer<typeof RooftopSchema>

/**
 * The register row that supplied an `address_point` or `interpolated` coordinate,
 * as the row itself records it.
 */
export const CoordinateSourceSchema = z
	.object({
		/**
		 * The row's provenance stamp, verbatim: `openstreetmap:nz` for a row an operator built
		 * from an OpenStreetMap extract, `overture:NAD` for an Overture row, and so on.
		 */
		source: z.string(),
		/**
		 * The data release the row came from, as the row records it, or null when the resolved tree
		 * records no release value, as may happen with a tree a client sends to `/v1/resolve`.
		 */
		release: z.string().nullable(),
		/**
		 * Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`.
		 *
		 * Omitted or null when the answering layer manifest records no snapshot date.
		 */
		source_snapshot_date: z.string().nullable().optional(),
	})
	.meta({ id: "CoordinateSource", description: "The register row that supplied the coordinate." })

export type CoordinateSource = z.infer<typeof CoordinateSourceSchema>

/**
 * Physical building-scale separation threshold in meters for spatial corroboration.
 *
 * Two address-point sources within this distance are classified as corroborated.
 */
export const CORROBORATION_AGREEMENT_THRESHOLD_M = 50

/**
 * Cross-source corroboration verdict when a geocode probes both a register and OpenStreetMap.
 *
 * - `corroborated`: both sources hold the key and agree within {@link CORROBORATION_AGREEMENT_THRESHOLD_M}.
 * - `disputed`: both sources hold the key and lie farther apart
 *   than {@link CORROBORATION_AGREEMENT_THRESHOLD_M}.
 * - `register_only`: a national or regional register answered because OpenStreetMap
 *   is absent or lacks the key.
 * - `observed_only`: OpenStreetMap answered because no register covers the country or key.
 */
export const CORROBORATION_STATUS = {
	Corroborated: "corroborated",
	Disputed: "disputed",
	RegisterOnly: "register_only",
	ObservedOnly: "observed_only",
} as const

export type CorroborationStatus = (typeof CORROBORATION_STATUS)[keyof typeof CORROBORATION_STATUS]

/**
 * Zod schema for {@link CorroborationStatus}.
 */
export const CorroborationStatusSchema = z
	.enum([
		CORROBORATION_STATUS.Corroborated,
		CORROBORATION_STATUS.Disputed,
		CORROBORATION_STATUS.RegisterOnly,
		CORROBORATION_STATUS.ObservedOnly,
	])
	.meta({
		id: "CorroborationStatus",
		description: "Cross-source agreement state for a dual-source address-point lookup.",
	})

/**
 * One source's coordinate, provenance, and epistemic status inside a {@link SourceCorroboration} record.
 */
export const CorroborationEndpointSchema = z
	.object({
		source: CoordinateSourceSchema.nullable(),
		epistemic_status: EpistemicStatusSchema,
		lat: z.number(),
		lon: z.number(),
	})
	.meta({
		id: "CorroborationEndpoint",
		description: "One source's coordinate, provenance, and epistemic status in a corroboration record.",
	})

export type CorroborationEndpoint = z.infer<typeof CorroborationEndpointSchema>

/**
 * Cross-source corroboration record attached when a geocode probes both a register and OpenStreetMap.
 */
export const SourceCorroborationSchema = z
	.object({
		status: CorroborationStatusSchema,
		agreement_threshold_m: z.number().positive(),
		distance_m: z.number().nonnegative().nullable(),
		primary: CorroborationEndpointSchema,
		secondary: CorroborationEndpointSchema.nullable(),
	})
	.meta({
		id: "SourceCorroboration",
		description: "Cross-source corroboration evidence when a geocode probes both a register and OpenStreetMap.",
	})

export type SourceCorroboration = z.infer<typeof SourceCorroborationSchema>

/**
 * The service-level credit the OpenStreetMap Foundation's Geocoding Guideline asks
 * of a public geocoder that serves OpenStreetMap data.
 */
export const OPENSTREETMAP_CREDIT = "© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright"

/**
 * Whether a row's provenance stamp identifies an OpenStreetMap-derived row.
 *
 * `@mailwoman/osm` stamps every row `openstreetmap:<cc>` or `openstreetmap:<cc>#recovered`.
 * Worker street and landmark layers report `openstreetmap`.
 */
export function isOpenStreetMapSource(source: string | null | undefined): boolean {
	return typeof source === "string" && (source === "openstreetmap" || source.startsWith("openstreetmap:"))
}

const GeocodeLicenseObligationSchema = z
	.enum(LICENSE_OBLIGATIONS)
	.meta({ id: "LicenseObligation", description: "A recorded license obligation class." })

/**
 * The poi.db or entity-alias record that supplied a `venue`-tier coordinate.
 */
export const GeocodeEntitySchema = z.object({
	name: z.string(),
	categoryID: z.string().nullable(),
	confidence: z.number(),
	country: z.string(),
	match: NameMatchSchema.optional(),
	/**
	 * Provenance identifier for the entity layer (for example `overture:places`,
	 * `openstreetmap:gb`, `wikidata`, or `custom:entity-aliases`).
	 */
	source: z.string().nullable().optional(),
	/**
	 * SPDX or `LicenseRef-` license expression recorded on the answering entity layer.
	 */
	license: z.string().nullable().optional(),
	/**
	 * Recorded license obligation classes for {@link license}.
	 */
	obligations: z.array(GeocodeLicenseObligationSchema).optional(),
	/**
	 * Wikidata QID of the entity's chain brand (for example `Q38076`), when recorded.
	 */
	brand_wikidata: z.string().nullable().optional(),
	/**
	 * Publisher record identifier (such as an Overture GERS ID, Wikidata QID, or BYOD record ID).
	 */
	source_record_id: z.string().nullable().optional(),
})

export type GeocodeEntity = z.infer<typeof GeocodeEntitySchema>

/**
 * Categories of field changes emitted in address standardization and correction diffs.
 *
 * @public
 */
export const FIELD_CORRECTION_KINDS = ["formatting", "semantic", "enrichment", "alias"] as const

/**
 * One of the {@link FIELD_CORRECTION_KINDS} values.
 *
 * @public
 */
export type FieldCorrectionKind = (typeof FIELD_CORRECTION_KINDS)[number]

/**
 * Zod schema for {@link FieldCorrectionKind}.
 *
 * @public
 */
export const FieldCorrectionKindSchema = z.enum(FIELD_CORRECTION_KINDS).meta({
	id: "FieldCorrectionKind",
	description:
		"Whether a field change is stylistic formatting, a semantic correction, enrichment, or an alias rewrite.",
})

/**
 * One standardized or corrected address field stamped with its data source, license, and obligations.
 *
 * @public
 */
export const FieldCorrectionSchema = z
	.object({
		/**
		 * Address component or field name that changed (for example `street`, `locality`, `postcode`).
		 */
		field: z.string(),
		/**
		 * Original value parsed from the input, or `null` when the field was inserted.
		 */
		from: z.string().nullable(),
		/**
		 * Standardized or corrected value, or `null` when removed.
		 */
		to: z.string().nullable(),
		/**
		 * Whether the edit is stylistic formatting, a semantic correction, enrichment, or an alias rewrite.
		 */
		kind: FieldCorrectionKindSchema.optional(),
		/**
		 * Machine-readable reason or rule identifier behind the change.
		 */
		reason: z.string().optional(),
		/**
		 * Provenance identifier of the source that authorized the change.
		 */
		source: z.string(),
		/**
		 * SPDX or `LicenseRef-` expression for {@link source}.
		 */
		license: z.string(),
		/**
		 * Recorded license obligation classes for {@link license}.
		 */
		obligations: z.array(GeocodeLicenseObligationSchema),
		/**
		 * Wikidata brand QID when an entity or brand catalog contributed the change.
		 */
		brand_wikidata: z.string().nullable().optional(),
		/**
		 * Publisher record identifier backing the change, when recorded.
		 */
		source_record_id: z.string().nullable().optional(),
	})
	.meta({
		id: "FieldCorrection",
		description: "One standardized or corrected address field stamped with its source, license, and obligations.",
	})

export type FieldCorrection = z.infer<typeof FieldCorrectionSchema>

/**
 * Action verdict emitted by a standardized address projection.
 *
 * - `ACCEPT`: input components are valid and retained, with at most postal formatting applied.
 * - `CONFIRM`: candidate standardization is suggested without automatic mutation.
 * - `FIX`: evidenced register or gazetteer correction or enrichment was applied.
 * - `ABSTAIN`: insufficient evidence to standardize beyond formatting the raw input.
 *
 * @public
 */
export const STANDARDIZATION_ACTIONS = ["ACCEPT", "CONFIRM", "FIX", "ABSTAIN"] as const

/**
 * Constants for {@link STANDARDIZATION_ACTIONS}.
 *
 * @public
 */
export const StandardizationAction = {
	Accept: "ACCEPT",
	Confirm: "CONFIRM",
	Fix: "FIX",
	Abstain: "ABSTAIN",
} as const

/**
 * One of the {@link STANDARDIZATION_ACTIONS} values.
 *
 * @public
 */
export type StandardizationAction = (typeof STANDARDIZATION_ACTIONS)[number]

/**
 * Zod schema for {@link StandardizationAction}.
 *
 * @public
 */
export const StandardizationActionSchema = z.enum(STANDARDIZATION_ACTIONS).meta({
	id: "StandardizationAction",
	description: "Action verdict for a standardized address projection: ACCEPT, CONFIRM, FIX, or ABSTAIN.",
})

/**
 * Evidence tier backing a standardized address projection.
 *
 * @public
 */
export const STANDARDIZATION_BASES = ["address_point", "street", "admin", "input_only"] as const

/**
 * One of the {@link STANDARDIZATION_BASES} values.
 *
 * @public
 */
export type StandardizationBasis = (typeof STANDARDIZATION_BASES)[number]

/**
 * Zod schema for {@link StandardizationBasis}.
 *
 * @public
 */
export const StandardizationBasisSchema = z.enum(STANDARDIZATION_BASES).meta({
	id: "StandardizationBasis",
	description: "Evidence tier backing a standardized address projection.",
})

/**
 * Per-field provenance classification inside a standardized address projection.
 *
 * - `verified`: field matched and was confirmed by the backing register or gazetteer.
 * - `corrected`: field was semantically corrected from the backing register or gazetteer.
 * - `enriched`: field was absent from input and supplied by the backing register or gazetteer.
 * - `formatted`: field retains the caller's value with postal-profile formatting only.
 * - `input`: field was preserved verbatim from the caller's input without external verification.
 * - `unverified`: field was stated by the caller and couldn't be verified by the backing record.
 *
 * @public
 */
export const FIELD_PROVENANCE_KINDS = ["verified", "corrected", "enriched", "formatted", "input", "unverified"] as const

/**
 * One of the {@link FIELD_PROVENANCE_KINDS} values.
 *
 * @public
 */
export type FieldProvenanceKind = (typeof FIELD_PROVENANCE_KINDS)[number]

/**
 * Zod schema for {@link FieldProvenanceKind}.
 *
 * @public
 */
export const FieldProvenanceKindSchema = z.enum(FIELD_PROVENANCE_KINDS).meta({
	id: "FieldProvenanceKind",
	description:
		"Per-field provenance distinguishing verified, corrected, enriched, formatted, input, and unverified fields.",
})

/**
 * Per-component verification grade inside a standardized address projection.
 *
 * - `verified`: stated in input and matches the corroborated register or gazetteer value,
 *   including formatting-only normalizations classified as non-semantic.
 * - `corrected`: stated in input with a semantic correction or fuzzy recovery.
 * - `appended`: absent from input and supplied by the corroborated register or gazetteer.
 * - `unmatched`: stated in input and contradicted or uncorroborated by the resolved record.
 * - `absent`: absent from both input and resolved output.
 *
 * @public
 */
export const ComponentMatchGrade = {
	Verified: "verified",
	Corrected: "corrected",
	Appended: "appended",
	Unmatched: "unmatched",
	Absent: "absent",
} as const

/**
 * One of the {@link ComponentMatchGrade} values.
 *
 * @public
 */
export type ComponentMatchGrade = (typeof ComponentMatchGrade)[keyof typeof ComponentMatchGrade]

/**
 * Zod schema for {@link ComponentMatchGrade}.
 *
 * @public
 */
export const ComponentMatchGradeSchema = z
	.enum([
		ComponentMatchGrade.Verified,
		ComponentMatchGrade.Corrected,
		ComponentMatchGrade.Appended,
		ComponentMatchGrade.Unmatched,
		ComponentMatchGrade.Absent,
	])
	.meta({
		id: "ComponentMatchGrade",
		description: "Per-component verification grade: verified, corrected, appended, unmatched, or absent.",
	})

/**
 * One postal-profile formatting rewrite applied by `@mailwoman/codex` `standardizeComponents()`,
 * kept separate from register-backed semantic edits in `corrections[]`.
 *
 * @public
 */
export const FormattingChangeSchema = z
	.object({
		field: ComponentTagSchema,
		from: z.string(),
		to: z.string(),
		reason: z.string(),
	})
	.meta({
		id: "FormattingChange",
		description:
			"Postal-profile formatting change from standardizeComponents, kept separate from semantic corrections.",
	})

export type FormattingChange = z.infer<typeof FormattingChangeSchema>

/**
 * Diagnostic codes emitted on a standardized address projection.
 *
 * Combines postal-profile constraint codes with projection safety diagnostics.
 *
 * @public
 */
export const STANDARDIZED_PROJECTION_ISSUE_CODES = [
	...STANDARDIZATION_ISSUE_CODES,
	"unverified_unit",
	"house_number_suffix_unverified",
	"source_text_disagreement",
	"disputed_source_coordinates",
	"postcode_unfollowed",
	"osm_standardization_disallowed",
	"vetoed_by_ranker",
	"low_distinguishability_margin",
	"incomplete_work_budget",
] as const

/**
 * One of the {@link STANDARDIZED_PROJECTION_ISSUE_CODES} values.
 *
 * @public
 */
export type StandardizedProjectionIssueCode = (typeof STANDARDIZED_PROJECTION_ISSUE_CODES)[number]

/**
 * One constraint violation or diagnostic recorded on a standardized address projection.
 *
 * @public
 */
export const StandardizedProjectionIssueSchema = z
	.object({
		code: z.enum(STANDARDIZED_PROJECTION_ISSUE_CODES),
		message: z.string(),
		field: ComponentTagSchema.optional(),
		line: z.number().int().positive().optional(),
		maxLength: z.number().int().positive().optional(),
		actualLength: z.number().int().positive().optional(),
		maxLines: z.number().int().positive().optional(),
		actualLines: z.number().int().positive().optional(),
	})
	.meta({
		id: "StandardizedProjectionIssue",
		description: "Constraint violation or projection diagnostic recorded during address standardization.",
	})

export type StandardizedProjectionIssue = z.infer<typeof StandardizedProjectionIssueSchema>

/**
 * Provenance metadata for the backing register or gazetteer record behind a standardized projection.
 *
 * @public
 */
export const StandardizedRecordSourceSchema = z
	.object({
		source: z.string(),
		license: z.string().nullable(),
		obligations: z.array(GeocodeLicenseObligationSchema),
		authority: z.string().nullable().optional(),
		release: z.string().nullable().optional(),
		source_record_id: z.string().nullable().optional(),
		admin_code: z.string().nullable().optional(),
		external_ids: z.record(z.string(), z.string()).nullable().optional(),
		status: AddressLifecycleStatusSchema.nullable().optional(),
		superseded_by: z.string().nullable().optional(),
	})
	.meta({
		id: "StandardizedRecordSource",
		description: "Provenance metadata for the backing record that supported standardization.",
	})

export type StandardizedRecordSource = z.infer<typeof StandardizedRecordSourceSchema>

/**
 * One ranked alternative candidate suggested when standardization emits `CONFIRM` or `ABSTAIN`.
 *
 * @public
 */
export const StandardizedSuggestionSchema = z
	.object({
		/**
		 * Single-line display label for the suggested candidate.
		 */
		label: z.string(),
		/**
		 * Postal-formatted rendering of the suggested candidate.
		 */
		formatted: z.string(),
		/**
		 * Structured components for the suggested candidate, when available.
		 */
		components: z.partialRecord(ComponentTagSchema, z.string()).optional(),
		/**
		 * Calibrated confidence or ranking score for the candidate, when available.
		 */
		score: z.number().optional(),
		/**
		 * Score or probability gap below the top-ranked candidate (`0` for the leading suggestion).
		 */
		marginToTop: z.number().nonnegative().optional(),
		/**
		 * Evidence tier backing this suggestion.
		 */
		basis: StandardizationBasisSchema,
		/**
		 * Machine-readable reason this suggestion was surfaced.
		 */
		reason: z.string(),
		/**
		 * Data source provenance identifier for this suggestion, when known.
		 */
		source: z.string().nullable().optional(),
	})
	.meta({
		id: "StandardizedSuggestion",
		description: "One ranked alternative candidate suggested on CONFIRM or ABSTAIN projections.",
	})

export type StandardizedSuggestion = z.infer<typeof StandardizedSuggestionSchema>

/**
 * Opt-in canonicalized and postal-standardized address projection.
 *
 * Keeps top-level parsed fields verbatim and separates formatting from register edits.
 *
 * @public
 */
export const StandardizedAddressProjectionSchema = z
	.object({
		action: StandardizationActionSchema,
		basis: StandardizationBasisSchema,
		components: z.partialRecord(ComponentTagSchema, z.string()),
		formatted: z.string(),
		single_line: z.string(),
		lines: z.array(z.string()),
		standard: z.enum(POSTAL_STANDARDS),
		field_provenance: z.partialRecord(ComponentTagSchema, FieldProvenanceKindSchema),
		componentMatchGrades: z.partialRecord(ComponentTagSchema, ComponentMatchGradeSchema).optional(),
		corrections: z.array(FieldCorrectionSchema),
		formatting_changes: z.array(FormattingChangeSchema),
		issues: z.array(StandardizedProjectionIssueSchema),
		source_text_disagreement: z.boolean(),
		disputed: z.boolean().optional(),
		record_source: StandardizedRecordSourceSchema.nullable(),
		suggestions: z.array(StandardizedSuggestionSchema).optional(),
	})
	.meta({
		id: "StandardizedAddressProjection",
		description: "Opt-in canonicalized and postal-standardized address projection with provenance and diffs.",
	})

export type StandardizedAddressProjection = z.infer<typeof StandardizedAddressProjectionSchema>

/**
 * The input rewrite whose retry produced the returned answer.
 */
export const InputRewriteSchema = z
	.object({
		kind: z.enum(["glued_house_number"]),
		/**
		 * The original input before the rewrite.
		 */
		from: z.string(),
		/**
		 * The rewritten input that produced the accepted retry answer.
		 */
		to: z.string(),
	})
	.meta({ id: "InputRewrite", description: "The input rewrite whose retry produced the returned answer." })

export type InputRewrite = z.infer<typeof InputRewriteSchema>

/**
 * Exposure status of a predicted ordered component-label sequence relative to
 * the served model's consumed training rows.
 *
 * - `observed`: a model-matched exposure index recorded at least one consumed
 *   training row for `(inferred_country, ordered_shape)`.
 * - `unseen`: a model-matched exposure index recorded zero consumed training
 *   rows for `(inferred_country, ordered_shape)`.
 * - `unknown`: exposure couldn't be classified because no matching exposure index is bound to the
 *   served model artifact, the inferred country is unavailable, or the parser emitted zero spans.
 */
export const SHAPE_EXPOSURE_STATUS = {
	Observed: "observed",
	Unseen: "unseen",
	Unknown: "unknown",
} as const

export type ShapeExposureStatus = (typeof SHAPE_EXPOSURE_STATUS)[keyof typeof SHAPE_EXPOSURE_STATUS]

/**
 * Zod schema for {@link ShapeExposureStatus}.
 */
export const ShapeExposureStatusSchema = z
	.enum([SHAPE_EXPOSURE_STATUS.Observed, SHAPE_EXPOSURE_STATUS.Unseen, SHAPE_EXPOSURE_STATUS.Unknown])
	.meta({
		id: "ShapeExposureStatus",
		description:
			"Whether the predicted ordered component-label sequence appeared in the model's consumed training rows.",
	})

/**
 * Reason a {@link ShapeExposureDiagnostic} reports `status: "unknown"`.
 */
export const ShapeExposureUnknownReasonSchema = z
	.enum(["no_exposure_index", "artifact_mismatch", "missing_country", "empty_shape"])
	.meta({
		id: "ShapeExposureUnknownReason",
		description: "Why training exposure for the predicted ordered shape could not be determined.",
	})

export type ShapeExposureUnknownReason = z.infer<typeof ShapeExposureUnknownReasonSchema>

/**
 * Training-exposure reading for the parser's predicted ordered component-label sequence.
 *
 * This diagnostic describes the predicted sequence only.
 * It doesn't establish whether the prediction is right or wrong.
 */
export const ShapeExposureDiagnosticSchema = z
	.object({
		status: ShapeExposureStatusSchema,
		/**
		 * Canonical ordered component-label sequence predicted by the parser
		 * (tags in source order joined by ` -> `), or null when the parser emitted zero spans.
		 */
		ordered_shape: z.string().nullable(),
		/**
		 * Uppercase ISO 3166-1 alpha-2 country used as the country-scoped lookup key,
		 * or null when no country was inferred.
		 */
		inferred_country: z.string().nullable(),
		/**
		 * Consumed training rows matching `(inferred_country, ordered_shape)` in the served
		 * model's realized training segments, or null when `status` is `unknown`.
		 */
		consumed_rows: z.number().int().nonnegative().nullable(),
		/**
		 * Whether `ordered_shape` appeared in any country among the served model's consumed training
		 * rows, or null when no matching exposure index is bound or `ordered_shape` is null.
		 */
		observed_globally: z.boolean().nullable(),
		/**
		 * Consumed training rows matching `ordered_shape` across all countries, or null
		 * when no matching exposure index is bound or `ordered_shape` is null.
		 */
		global_consumed_rows: z.number().int().nonnegative().nullable(),
		/**
		 * Present when `status` is `unknown`, naming why exposure couldn't be classified.
		 */
		unknown_reason: ShapeExposureUnknownReasonSchema.optional(),
	})
	.meta({
		id: "ShapeExposureDiagnostic",
		description:
			"Training-exposure reading for the parser's predicted ordered component-label sequence in the inferred country and globally.",
	})

export type ShapeExposureDiagnostic = z.infer<typeof ShapeExposureDiagnosticSchema>

/**
 * Deterministic counter-based work-budget usage recorded for one geocode request.
 */
export const WorkBudgetUsageSchema = z
	.object({
		queries: z.number().int().nonnegative(),
		rowsScanned: z.number().int().nonnegative(),
		rangeFetches: z.number().int().nonnegative(),
		fallbackPasses: z.number().int().nonnegative(),
		truncated: z.boolean(),
		budgetTruncated: z.boolean(),
		firstDeniedOperation: z.enum(WORK_BUDGET_OPERATIONS).nullable(),
	})
	.meta({
		id: "WorkBudgetUsage",
		description: "Deterministic counter-based work-budget usage recorded for one geocode request.",
	})

/**
 * Explicit record of a calibrated ranker veto that downgraded a deterministic `FIX` to `CONFIRM`.
 */
export const RankerVetoDiagnosticSchema = z
	.object({
		vetoed: z.boolean(),
		reason: z.string(),
		ranker_action: z.enum(["FIX", "CONFIRM", "ABSTAIN"]),
	})
	.meta({
		id: "RankerVetoDiagnostic",
		description: "Explicit record of a calibrated ranker veto transition on one geocode request.",
	})

export type RankerVetoDiagnostic = z.infer<typeof RankerVetoDiagnosticSchema>

/**
 * Optional non-behavioral diagnostics attached to a {@link GeocodeResult}.
 */
export const GeocodeDiagnosticsSchema = z
	.object({
		/**
		 * Training-exposure diagnostic for the predicted ordered component-label sequence.
		 *
		 * Absent when shape-exposure diagnostics are not configured.
		 */
		shape_exposure: ShapeExposureDiagnosticSchema.optional(),
		/**
		 * True when any work-budget ceiling stopped further queries, range fetches, or fallbacks.
		 */
		budget_truncated: z.boolean().optional(),
		/**
		 * Counter usage snapshot recorded by the request's work-budget tracker.
		 */
		work_budget_usage: WorkBudgetUsageSchema.optional(),
		/**
		 * Explicit ranker-caused veto transition recorded when the calibrated ranker downgraded a `FIX`.
		 */
		ranker_veto: RankerVetoDiagnosticSchema.optional(),
	})
	.meta({
		id: "GeocodeDiagnostics",
		description: "Optional non-behavioral diagnostics about a geocode result.",
	})

export type GeocodeDiagnostics = z.infer<typeof GeocodeDiagnosticsSchema>

/**
 * The result of geocoding one input.
 */
export const GeocodeResultSchema = z
	.object({
		input: z.string(),

		/**
		 * Every parsed component, projected from the resolved tree.
		 *
		 * It includes locale-specific tags, such as `prefecture` and `block`, that the fixed fields omit.
		 */
		components: z.partialRecord(ComponentTagSchema, z.string()),

		/**
		 * Spans that the one-value-per-tag projection dropped.
		 * The field is null unless some were dropped.
		 */
		dropped_components: z.array(DroppedSpanSchema).nullable(),

		/**
		 * Components in `components` that the coordinate ignored.
		 * The field is null unless some exist.
		 */
		unfollowed_components: z.array(UnfollowedComponentSchema).nullable(),
		lat: z.number().nullable(),
		lon: z.number().nullable(),

		/**
		 * Altitude in meters above the geoid, present when a 3D volumetric tier supplies elevation.
		 *
		 * Omitted or null on 2D tiers without fabricating elevation.
		 */
		altitude_m: z.number().nullable().optional(),

		/**
		 * Vertical altitude interval `[minAltitudeM, maxAltitudeM]` in meters above the geoid,
		 * present when a 3D volumetric tier supplies vertical bounds.
		 *
		 * Omitted or null on 2D tiers without fabricating elevation.
		 */
		altitude_bounds_m: z.tuple([z.number(), z.number()]).nullable().optional(),
		resolution_tier: ResolutionTierSchema,

		/**
		 * Whether this result represents an addressable object (`address`) or a spatial grid
		 * or coordinate reference (`grid_reference`).
		 */
		kind: GeocodeResultKindSchema.optional(),

		/**
		 * What may be claimed about the coordinate.
		 *
		 * It varies independently of `resolution_tier`.
		 * A rooftop answer is `designated` when its register is declared complete
		 * and `observed` when it comes from a crowdsourced extract.
		 */
		epistemic_status: EpistemicStatusSchema,

		/**
		 * The derivation behind this answer.
		 *
		 * It is null unless the caller supplied a resolver trace sink.
		 */
		derivation: DerivationProjectionSchema.nullable(),

		/**
		 * The poi.db entity that supplied the coordinate.
		 * It is null unless the `venue` tier answered.
		 */
		entity: GeocodeEntitySchema.nullable(),

		/**
		 * Normalized coordinate placement class (`entrance`, `rooftop`, `parcel`, `access`, `unknown`),
		 * present when an address-point layer recorded a placement string in `detail.db`.
		 */
		placement: AddressPlacementSchema.optional(),

		/**
		 * Ranked address-point candidate coordinates, present only when the request enables
		 * `includePositions` and an address-point layer answered.
		 */
		positions: z.array(AddressPositionSchema).optional(),

		/**
		 * The locality key and postcode stored on the matched address-point row.
		 *
		 * These values describe the rooftop rather than the query.
		 * Consumers may display them but must not filter on them.
		 */
		rooftop: RooftopSchema.nullable(),

		/**
		 * True when the answering address-point record stores build-time disputed coordinate
		 * provenance from multi-source coordinate disagreement in `(50 m, 500 m)`.
		 */
		disputed: z.boolean().optional(),

		/**
		 * The register or street-table row that supplied the coordinate, with its source and release.
		 *
		 * Set on `address_point`, `interpolated`, `intersection`, and `street` when stamped.
		 *
		 * A landmark answer also sets it, at the `venue` tier.
		 * Its source is the landmark record's `landmark_source`, or `wikidata`
		 * when the record names none, and its release is null.
		 *
		 * It is null on every other tier, including a coordinate a later pass moved to a venue
		 * or a plus code, because that coordinate no longer comes from the row.
		 */
		coordinate_source: CoordinateSourceSchema.nullable(),

		/**
		 * The stored register key that answered an `address_point` or `interpolated` lookup
		 * and how it relates to the query's normalized key.
		 *
		 * Absent when another tier answered or when the lookup recorded no key-match provenance.
		 */
		matched_key: MatchedKeySchema.optional(),

		/**
		 * Cross-source corroboration evidence when `corroborateSources` is enabled or `sourceOrder`
		 * reads OpenStreetMap beside registers, street tables, POI layers, or place-name gazetteers.
		 *
		 * Absent when corroboration isn't requested or when no dual-source tier answered.
		 */
		corroboration: SourceCorroborationSchema.optional(),

		/**
		 * The uncertainty radius in meters, or null when the tier reports none.
		 */
		uncertainty_m: z.number().nullable(),
		locality: z.string().nullable(),
		region: z.string().nullable(),
		postcode: z.string().nullable(),

		/**
		 * The parsed house number, filled on every tier.
		 *
		 * Only the `address_point` and `interpolated` tiers place the coordinate at the house.
		 */
		house_number: z.string().nullable(),

		/**
		 * The parsed street name, reassembled from prefix, base and suffix.
		 */
		street: z.string().nullable(),

		/**
		 * The parsed venue span.
		 */
		venue: z.string().nullable(),

		/**
		 * The parsed dependent-locality span.
		 *
		 * It appears here even when `hierarchy` omits it for lack of a gazetteer match.
		 */
		dependent_locality: z.string().nullable(),

		/**
		 * The parsed unit or sub-venue span, such as `Suite 300` or `Apt 4B`.
		 */
		unit: z.string().nullable(),

		/**
		 * The uppercase ISO 3166-1 alpha-2 code from the first node that includes a resolver country.
		 */
		countryCode: z.string().nullable(),

		/**
		 * The admin hierarchy from the resolver, most specific first.
		 */
		hierarchy: z.array(HierarchyEntrySchema),

		/**
		 * The places the resolver weighed, grouped by parsed span.
		 *
		 * The primary place's span comes first, its winner at the head of the list.
		 * Each other resolved span follows with the places it passed over.
		 *
		 * Within a span, the resolver's ranked runner-ups come first, then the side-probe
		 * winners and the places a later pass replaced.
		 * A place appears once, under the first span that weighed it.
		 *
		 * A span lists at most 10 places and the list holds at most 25.
		 */
		candidates: z.array(GeocodeCandidateSchema),

		/**
		 * The country that the postcode-country coherence pass scoped the resolve to.
		 *
		 * It is null unless the pass overrode the default country.
		 */
		postcode_country_scope: z.string().nullable(),

		/**
		 * The promoted candidate's country.
		 *
		 * It is null unless capital promotion changed a node's leading candidate.
		 */
		capital_promotion: z.string().nullable(),

		/**
		 * `applied` when the variant-alias exemption lifted a node's winner past
		 * the cross-country alias penalty.
		 */
		variant_alias_exemption: VariantAliasExemptionSchema,

		/**
		 * Query-intent advisories.
		 * They never change the answer.
		 *
		 * The field is always present.
		 * An empty array means no intent marker matched.
		 */
		intent_markers: z.array(QueryIntentMarkerSchema),

		/**
		 * Whether the winner's resolved ancestry confirms, contradicts or cannot
		 * check the parsed `region` and `country`.
		 *
		 * It is non-null whenever a winner resolved.
		 * Downstream ranking doesn't read it.
		 */
		admin_coherence: AdminCoherenceReportSchema.nullable(),

		/**
		 * Provenance of extent-based selection among agreeing `street`, `postcode`,
		 * and `locality` candidates under the `extentAdminWinner` switch.
		 *
		 * It is null when the switch is off or when extent selection didn't choose the tier.
		 */
		admin_choice: AdminChoiceSchema.nullable().optional(),

		/**
		 * The answer from a configured authoritative provider, reported alongside Mailwoman's own answer.
		 *
		 * The field is null when no provider is configured.
		 * Every value inside comes from the provider, including `refused` and `transport_error`.
		 */
		authoritative: AuthoritativeAssertionSchema.nullable(),

		/**
		 * `unsupported` when the loaded model has no outcome head, so only the resolver read
		 * the request's outcome fields, and `applied` when the model read them too.
		 *
		 * The field is present when the request set `outcomeHint` or `outcomeFilter`.
		 */
		outcome_hint_model: OutcomeHintModelSchema.optional(),

		/**
		 * The input rewrite whose retry produced this answer, when a retry option ran
		 * and resolved at a strictly finer tier than the original input.
		 *
		 * Absent when the original input answered directly or no retry improved on it.
		 */
		input_rewrite: InputRewriteSchema.optional(),

		/**
		 * Name-variant provenance (`kind`, `attestation`, `script`) of the winning surface.
		 *
		 * Omitted when the winning layer doesn't record variant metadata.
		 */
		match: NameMatchSchema.optional(),

		/**
		 * Query-time transcription candidates proposed inside a geographically narrowed area.
		 *
		 * Absent when no cross-script transcription ran.
		 */
		transcriptions: z.array(TranscriptionCandidateSchema).optional(),

		/**
		 * Optional diagnostics describing properties of the parse and lookup without
		 * altering coordinates, parse tags, or resolution tiers.
		 *
		 * Absent when no diagnostic is configured.
		 */
		diagnostics: GeocodeDiagnosticsSchema.optional(),

		/**
		 * Additive canonicalized and postal-standardized address projection with per-field
		 * provenance, semantic corrections, formatting changes, and action semantics.
		 *
		 * Absent unless `include_standardized` is enabled.
		 * Top-level parsed fields remain verbatim regardless of this block.
		 */
		standardized: StandardizedAddressProjectionSchema.optional(),
	})
	.meta({ id: "GeocodeResult", description: "One geocoded input: its coordinate, tier, components and evidence." })

export type GeocodeResult = z.infer<typeof GeocodeResultSchema>
