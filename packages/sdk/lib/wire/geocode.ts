// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Self-contained HTTP wire types for Mailwoman's native `/geocode` and `/reverse` endpoints.
 *
 * Defined locally so `@mailwoman/maplibre-geocoder` ships under `Apache-2.0` without referencing
 * dual-licensed `@mailwoman/api` or `@mailwoman/core` declarations in its emitted `.d.ts` files.
 * Compile-time tests verify structural assignability against `@mailwoman/api` and `@mailwoman/core`.
 */

/**
 * Recognized address component tag emitted by Mailwoman's neural parser.
 */
export type ComponentTag =
	| "country"
	| "region"
	| "locality"
	| "dependent_locality"
	| "postcode"
	| "subregion"
	| "house_number"
	| "street"
	| "street_prefix"
	| "street_prefix_particle"
	| "street_suffix"
	| "intersection_a"
	| "intersection_b"
	| "unit"
	| "venue"
	| "attention"
	| "po_box"
	| "cedex"
	| "prefecture"
	| "municipality"
	| "district"
	| "block"
	| "sub_block"
	| "building_number"
	| "building_name"
	| "locality_unit"

/**
 * Every geocoder resolution tier, most precise first.
 */
export const RESOLUTION_TIERS = [
	"address_point",
	"interpolated",
	"intersection",
	"street",
	"postcode",
	"admin",
	"venue",
	"plus_code",
	"digipin",
	"spatial_id",
	"coordinate",
	"h3",
	"geohash",
] as const

/**
 * Geocoder resolution tier that produced a coordinate.
 */
export type ResolutionTier = (typeof RESOLUTION_TIERS)[number]

/**
 * Epistemic statuses describing what the evidence permits claiming about a returned value.
 */
const EPISTEMIC_STATUSES = ["designated", "observed", "derived", "inferred", "unresolved"] as const

/**
 * Epistemic status describing what the evidence permits claiming about a returned value.
 */
export type EpistemicStatus = (typeof EPISTEMIC_STATUSES)[number]

/**
 * Input register selection for `POST /geocode`.
 */
export type InputModeSelection = "fragmented" | "formatted" | "auto"

/**
 * Caller-selectable placement preference for multi-position address-point lookups.
 */
export type AddressPositionPreference = "entrance" | "rooftop" | "parcel" | "access"

/**
 * Normalized placement class for an address-point coordinate.
 */
export type AddressPlacement = AddressPositionPreference | "unknown"

/**
 * ISO 19160-1 lifecycle status for a matched street alias or address record.
 */
export type AddressLifecycleStatus = "current" | "retired" | "historical" | "reserved" | "unknown"

/**
 * Response profile governing whether bare spatial grid references supply coordinates.
 */
export type GeocodeProfile = "legal" | "functional"

/**
 * Supported postal standardization profiles for `POST /geocode`.
 */
export type PostalStandard = "national" | "usps-pub28" | "afnor-nf-z-10-011" | "din-5008" | "upu-s42"

/**
 * Recorded license obligation class on third-party data provenance.
 */
export type LicenseObligation =
	| "attribution"
	| "share_alike"
	| "source_offer"
	| "use_restriction"
	| "notice_pass_through"
	| "indemnity"
	| "data_residency"
	| "confidentiality"
	| "deletion_on_termination"
	| "third_party_software_restriction"

/**
 * Point that the resolver prefers candidates near.
 */
export interface GeocodeBiasPoint {
	lat: number
	lon: number
	weight?: number
}

/**
 * Parent place scoping all lookups of a `/geocode` request.
 */
export interface GeocodeParent {
	id: number
	scope: "hard" | "soft"
}

/**
 * Wire request body of `POST /geocode`.
 */
export interface GeocodeRequest {
	address: string
	input_mode: InputModeSelection
	bias: GeocodeBiasPoint[]
	parent: GeocodeParent | null
	include_tree: boolean
	outcome_hint?: string
	outcome_filter?: string[]
	include_positions: boolean
	position_preference?: AddressPositionPreference
	profile: GeocodeProfile
	allow_osm_standardization: boolean
	include_standardized: boolean
	postal_standard?: PostalStandard
	include_access_hint: boolean
	access_hint_router?: "valhalla" | "graphhopper" | "osrm"
}

/**
 * Precision ceiling metadata attached to {@link EngineStamp}.
 */
export interface EngineCoverage {
	resolved: string
	tier: string
	command: string
}

/**
 * License and version stamp attached to hosted Mailwoman API responses.
 */
export interface EngineStamp {
	name: "mailwoman"
	version: string
	license: string
	license_url: string
	notice: string | null
	coverage?: EngineCoverage
}

/**
 * Structured third-party data attribution attached to API responses.
 */
export interface DataAttribution {
	credit: string
	license: string
	url: string
	notice: string
}

/**
 * Provenance stamp for the register or street-table row that supplied a coordinate.
 */
export interface CoordinateSource {
	source: string
	release: string | null
	source_snapshot_date?: string | null
}

/**
 * Matched rooftop provenance attached to an address-point hit.
 */
export interface Rooftop {
	localityNorm: string | null
	postcode: string | null
	placement?: AddressPlacement
	sourceRecordID?: string
	externalIDs?: Record<string, string>
	matched_status?: AddressLifecycleStatus
	current_street?: string
	disputed?: boolean
}

/**
 * One authoritative-provider match returned alongside Mailwoman's coordinate.
 */
export interface AuthoritativeAssertionMatch {
	provider_place_id: string
	object_ids: Record<string, string> | null
	canonical_fields: Record<string, string> | null
	lat: number | null
	lon: number | null
	precision: string | null
	match_status: "exact" | "approximate"
	provider_score: number | null
}

/**
 * Configured authoritative-provider assertion returned on `/geocode`.
 */
export interface AuthoritativeAssertion {
	provider: string
	status: "matched" | "ambiguous" | "refused" | "transport_error"
	matches: AuthoritativeAssertionMatch[] | null
	attribution: string | null
	license: string | null
	retrieved_at: string | null
	dataset_version: string | null
	error: string | null
}

/**
 * Name-variant provenance metadata attached to a matched surface.
 */
export interface NameMatch {
	kind: "preferred" | "variant" | "exonym" | "transliteration" | "transcription" | "translation" | "brand"
	attestation: EpistemicStatus
	script: string | null
}

/**
 * Query-time cross-script transcription candidate.
 */
export interface TranscriptionCandidate {
	original: string
	candidate: string
	mechanism: string
	provider: string
	searchedWithin: string
}

/**
 * Secondary tag interpretation attached to an {@link AddressNode}.
 */
export interface AddressNodeInterpretation {
	tag: ComponentTag
	placeID?: string
	sourceID?: string
	lat?: number
	lon?: number
	confidence?: number
	metadata?: Record<string, unknown>
}

/**
 * One decoded address component span and its children.
 */
export interface AddressNode {
	tag: ComponentTag
	value: string
	start: number
	end: number
	confidence: number
	children: AddressNode[]
	source?: string | null
	sourceID?: string | null
	lat?: number
	lon?: number
	placeID?: string
	metadata?: Record<string, unknown> | null
	alternatives?: ReadonlyArray<unknown>
	considered?: ReadonlyArray<unknown>
	interpretations?: ReadonlyArray<AddressNodeInterpretation>
	script?: string
}

/**
 * Outcome head probability entry on an {@link AddressTree}.
 */
export interface OutcomeProbability {
	outcome: string
	probability: number
}

/**
 * Addressing hierarchy of a decoded address tree.
 * `japanese` currently uses the Western hierarchy.
 */
export type AddressSystem = "western" | "japanese" | (string & {})

/**
 * Decoded address tree returned when `include_tree` is enabled on `/geocode`.
 */
export interface AddressTree {
	raw: string
	roots: AddressNode[]
	system?: AddressSystem | null
	country?: string
	localeCountry?: { country: string; confidence: number }
	outcomeDistribution?: readonly OutcomeProbability[] | null
	truncated?: boolean
}

/**
 * One resolved administrative hierarchy rung on `/geocode`.
 */
export interface HierarchyEntry {
	tag: string
	value: string
	name: string
	lat: number | null
	lon: number | null
	placeID: string | null
	in_winner_lineage: boolean | null
}

/**
 * One member of a candidate place's outcome set.
 */
export interface OutcomeMembership {
	outcome: string
	contested: boolean
	sources: string[]
}

/**
 * One candidate place weighed by the resolver on `/geocode`.
 */
export interface GeocodeCandidate {
	name: string
	tag: string
	value: string
	placetype: string
	lat: number
	lon: number
	countryCode: string | null
	placeID: string | null
	score: number | null
	scoreUnmeasured?: "population_unrecorded" | "population_estimated" | "unrecorded"
	matchedAlias?: true
	outsideScope?: true
	outcomes?: OutcomeMembership[]
	match?: NameMatch
}

/**
 * Span dropped by first-occurrence-wins flat component projection.
 */
export interface DroppedSpan {
	tag: ComponentTag
	value: string
	kept: string
}

/**
 * Parsed component ignored or relaxed during geocoding.
 */
export interface UnfollowedComponent {
	tag: ComponentTag
	value: string
	reason:
		| "postcode_move_refused"
		| "postcode_unfollowed"
		| "postcode_edit1_recovered"
		| "rooftop_outside_locality"
		| "locality_neighbor_suburb"
		| "house_number_base_fallback"
		| "street_directional_relaxed"
		| "street_bare_core"
		| "street_fuzzy_edit1"
	distance_km?: number
}

/**
 * Typed evidence entry inside a derivation constraint node.
 */
export type DerivationEvidence =
	| { kind: "observation"; source: string; vintage: string | null; value: unknown }
	| {
			kind: "exclusion"
			source: string
			vintage: string
			scope: { layer: string; h3Cell: number; basis: "designated" | "surveyed" | "source_present"; fold: string }
	  }
	| {
			kind: "relation"
			source: string
			vintage: string
			relationship: string
			assertion: "authoritative" | "inferred"
			score: number | null
	  }
	| { kind: "prior"; source: string; label: string; weight: number }

/**
 * One constraint behind a geocoded answer's derivation.
 */
export interface DerivationNode {
	label: string
	evidence: DerivationEvidence
	contribution: string
}

/**
 * Frozen derivation projection returned when tracing is enabled.
 */
export interface DerivationProjection {
	status: EpistemicStatus
	constraints: readonly DerivationNode[]
	uncertaintyM: number | null
}

/**
 * Entity record returned when the `venue` tier supplies the coordinate.
 */
export interface GeocodeEntity {
	name: string
	categoryID: string | null
	confidence: number
	country: string
	match?: NameMatch
	source?: string | null
	license?: string | null
	obligations?: LicenseObligation[]
	brand_wikidata?: string | null
	source_record_id?: string | null
}

/**
 * Ranked candidate position returned when `include_positions` is enabled.
 */
export interface AddressPosition {
	lat: number
	lon: number
	placement: AddressPlacement | null
	rawPlacement: string | null
	source: string
	authority: string | null
	unit: string | null
	distanceM: number | null
	chosen: boolean
}

/**
 * Stored key match provenance on an address-point or interpolated hit.
 */
export interface MatchedKey {
	matchedNumber?: string
	numberMatch?: "written" | "respelled" | "base"
	matchedStreet?: string
	streetMatch?: "written" | "respelled" | "directional-relaxed" | "canonical-alias" | "bare-core" | "fuzzy-edit1"
}

/**
 * One source endpoint inside a cross-source corroboration record.
 */
export interface CorroborationEndpoint {
	source: CoordinateSource | null
	epistemic_status: EpistemicStatus
	lat: number
	lon: number
}

/**
 * Cross-source corroboration verdict across register and OpenStreetMap lookups.
 */
export interface SourceCorroboration {
	status: "corroborated" | "disputed" | "register_only" | "observed_only"
	agreement_threshold_m: number
	distance_m: number | null
	primary: CorroborationEndpoint
	secondary: CorroborationEndpoint | null
}

/**
 * Query-intent advisory emitted by the kind classifier.
 */
export interface QueryIntentMarker {
	kind:
		| "postcode_only"
		| "locality_only"
		| "structured_address"
		| "intersection"
		| "po_box"
		| "landmark"
		| "poi_query"
		| "vague"
		| "bare_toponym"
		| "route_pair"
		| "near_me"
		| "poi_category"
	code:
		| "declared_ambiguity"
		| "declared_fork"
		| "focus_point_required"
		| "poi_category"
		| "coverage_qualified_absence"
		| "authority_designation"
		| "declared_coarser_answer"
		| "outcome_hint_unsatisfied"
		| "outcome_filter_empty"
		| "non_address_input"
		| "grid_reference_withheld"
	mechanism: string
	message: string
	evidence: Record<string, unknown> | null
}

/**
 * Flag-only coherence report for parsed `region` and `country` qualifiers.
 */
export interface AdminCoherenceReport {
	region: "confirmed" | "contradicted" | "unstated" | "unverifiable"
	country: "confirmed" | "contradicted" | "unstated" | "unverifiable"
}

/**
 * Extent-based selection provenance among agreeing `street`, `postcode`, and `locality` hits.
 */
export interface AdminChoice {
	chosen_tier: "street" | "postcode" | "locality"
	chosen_name: string | null
	chosen_area_km2: number | null
	over_tier: "street" | "postcode" | "locality"
	over_area_km2: number | null
	rule: "smaller_extent"
	containment: "point_in_bbox"
}

/**
 * Input rewrite metadata when a retry produced a finer tier.
 */
export interface InputRewrite {
	kind: "glued_house_number"
	from: string
	to: string
}

/**
 * Optional non-behavioral diagnostics attached to a geocode response.
 */
export interface GeocodeDiagnostics {
	shape_exposure?: {
		status: "observed" | "unseen" | "unknown"
		ordered_shape: string | null
		inferred_country: string | null
		consumed_rows: number | null
		observed_globally: boolean | null
		global_consumed_rows: number | null
		unknown_reason?: "no_exposure_index" | "artifact_mismatch" | "missing_country" | "empty_shape"
	}
	budget_truncated?: boolean
	work_budget_usage?: {
		queries: number
		rowsScanned: number
		rangeFetches: number
		fallbackPasses: number
		truncated: boolean
		budgetTruncated: boolean
		firstDeniedOperation: "query" | "rows" | "range_fetch" | "fallback_pass" | null
	}
	ranker_veto?: {
		vetoed: boolean
		reason: string
		ranker_action: "FIX" | "CONFIRM" | "ABSTAIN"
	}
}

/**
 * One field correction stamped with data provenance inside a standardized projection.
 */
export interface FieldCorrection {
	field: string
	from: string | null
	to: string | null
	kind?: "formatting" | "semantic" | "enrichment" | "alias"
	reason?: string
	source: string
	license: string
	obligations: LicenseObligation[]
	brand_wikidata?: string | null
	source_record_id?: string | null
}

/**
 * Opt-in canonicalized and postal-standardized address projection.
 */
export interface StandardizedAddressProjection {
	action: "ACCEPT" | "CONFIRM" | "FIX" | "ABSTAIN"
	basis: "address_point" | "street" | "admin" | "input_only"
	components: Partial<Record<ComponentTag, string>>
	formatted: string
	single_line: string
	lines: string[]
	standard: PostalStandard
	field_provenance: Partial<
		Record<ComponentTag, "verified" | "corrected" | "enriched" | "formatted" | "input" | "unverified">
	>
	componentMatchGrades?: Partial<Record<ComponentTag, "verified" | "corrected" | "appended" | "unmatched" | "absent">>
	corrections: FieldCorrection[]
	formatting_changes: Array<{ field: ComponentTag; from: string; to: string; reason: string }>
	issues: Array<{
		code:
			| "line_length_exceeded"
			| "line_count_exceeded"
			| "unsupported_s42_jurisdiction"
			| "unrecognized_postcode"
			| "unrecognized_state"
			| "missing_secondary_range"
			| "unverified_unit"
			| "house_number_suffix_unverified"
			| "source_text_disagreement"
			| "disputed_source_coordinates"
			| "postcode_unfollowed"
			| "osm_standardization_disallowed"
			| "vetoed_by_ranker"
			| "low_distinguishability_margin"
			| "incomplete_work_budget"
		message: string
		field?: ComponentTag
		line?: number
		maxLength?: number
		actualLength?: number
		maxLines?: number
		actualLines?: number
	}>
	source_text_disagreement: boolean
	disputed?: boolean
	record_source: {
		source: string
		license: string | null
		obligations: LicenseObligation[]
		authority?: string | null
		release?: string | null
		source_record_id?: string | null
		admin_code?: string | null
		external_ids?: Record<string, string> | null
		status?: AddressLifecycleStatus | null
		superseded_by?: string | null
	} | null
	suggestions?: Array<{
		label: string
		formatted: string
		components?: Partial<Record<ComponentTag, string>>
		score?: number
		marginToTop?: number
		basis: "address_point" | "street" | "admin" | "input_only"
		reason: string
		source?: string | null
	}>
}

/**
 * Support target matched for a query's country and script.
 */
export interface ReportedSupportTarget {
	country: string
	input: string
	embeddedNameScripts: string[]
	depth: "address-point" | "street" | "postcode" | "locality" | "region" | "country"
}

/**
 * Router-neutral access-point hint attached when `include_access_hint` is enabled.
 */
export interface RoutableAccessHintResponse {
	routablePoint: { lat: number; lon: number }
	displayPoint: { lat: number; lon: number }
	approachStreet: string | null
	sideOfStreet: "left" | "right" | "either"
	accessKind: "curb" | "entrance" | "dock" | "terminal" | "rooftop_fallback"
	provenance: string
	router_payload?: Record<string, unknown>
}

/**
 * Wire response body of `POST /geocode`.
 */
export interface GeocodeResponse {
	input: string
	components: Partial<Record<ComponentTag, string>>
	dropped_components: DroppedSpan[] | null
	unfollowed_components: UnfollowedComponent[] | null
	lat: number | null
	lon: number | null
	altitude_m?: number | null
	altitude_bounds_m?: [number, number] | null
	resolution_tier: ResolutionTier
	kind?: "address" | "grid_reference"
	epistemic_status: EpistemicStatus
	derivation: DerivationProjection | null
	entity: GeocodeEntity | null
	placement?: AddressPlacement
	positions?: AddressPosition[]
	rooftop: Rooftop | null
	disputed?: boolean
	coordinate_source: CoordinateSource | null
	matched_key?: MatchedKey
	corroboration?: SourceCorroboration
	uncertainty_m: number | null
	locality: string | null
	region: string | null
	postcode: string | null
	house_number: string | null
	street: string | null
	venue: string | null
	dependent_locality: string | null
	unit: string | null
	countryCode: string | null
	hierarchy: HierarchyEntry[]
	candidates: GeocodeCandidate[]
	postcode_country_scope: string | null
	capital_promotion: string | null
	variant_alias_exemption: "applied" | "not_applied"
	intent_markers: QueryIntentMarker[]
	admin_coherence: AdminCoherenceReport | null
	admin_choice?: AdminChoice | null
	authoritative: AuthoritativeAssertion | null
	outcome_hint_model?: "applied" | "unsupported"
	input_rewrite?: InputRewrite
	match?: NameMatch
	transcriptions?: TranscriptionCandidate[]
	diagnostics?: GeocodeDiagnostics
	standardized?: StandardizedAddressProjection
	tree: AddressTree | null
	support: ReportedSupportTarget | null
	attribution?: DataAttribution
	access_hint?: RoutableAccessHintResponse | null
}

/**
 * One administrative place in a `/reverse` containment hierarchy.
 */
export interface ReversePlace {
	id: number
	name: string
	placetype: string
	country: string
	lat: number
	lon: number
	distanceKm: number | null
}

/**
 * One nearest point of interest returned when the `poi` layer is requested on `/reverse`.
 */
export interface ReversePOI {
	name: string
	category: string | null
	brandWikidata: string | null
	lat: number
	lon: number
	country: string
	distanceM: number
	street: string | null
}

/**
 * Wire response body of `POST /reverse`.
 */
export interface ReverseResponse {
	lat: number
	lon: number
	containment: "polygon" | "approximate"
	hierarchy: ReversePlace[]
	pois?: ReversePOI[]
	formatted?: string | null
	attribution?: DataAttribution
}
