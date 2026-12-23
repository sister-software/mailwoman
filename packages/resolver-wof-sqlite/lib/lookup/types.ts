// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The place-lookup interface: the query a caller sends, the candidate a backend
 *   returns, and the placetypes both speak in.
 */

import type { ScoreUnmeasuredReason } from "@mailwoman/core/resolver"
import type { OutcomeMembership, OutcomeQuery } from "@mailwoman/core/resolver/outcome"
import type { NameMatch } from "@mailwoman/evidence"
import type { LatLon, LatLonBounds } from "@mailwoman/spatial"

/**
 * Lists the Who's On First placetypes this resolver looks up, ordered roughly from coarsest to finest.
 */
export type WOFPlacetype =
	| "country"
	| "macroregion"
	| "region"
	| "macrocounty"
	| "county"
	| "localadmin"
	| "locality"
	| "borough"
	| "neighbourhood"
	| "microhood"
	| "postalcode"
	| "venue"
	| "campus"
	| "address"

/**
 * Describes one ranked match for a place lookup, with `id` as the WOF id
 * so the shape satisfies `ResolvedPlace`.
 */
export interface PlaceCandidate {
	id: number
	name: string
	placetype: WOFPlacetype

	/**
	 * The ISO 3166-1 alpha-2 country code.
	 */
	country: string
	lat: number
	lon: number

	/**
	 * The place's depth-1 ancestor id from the ancestors sidecar, absent when the
	 * artifact has no sidecar even for a place with a parent.
	 */
	parent_id: number | null
	score: number
	/**
	 * Why `score` is unmeasured: the candidate table ranks by a population the place doesn't record.
	 */
	scoreUnmeasured?: ScoreUnmeasuredReason | null
	distanceKm: number | null

	/**
	 * Whether the candidate's name or an alias exactly equals the query, used by a
	 * later re-rank to stay within the exact-match tier.
	 */
	exactMatch: boolean | null

	/**
	 * True when the candidate came from typo-tolerant fuzzy fallback (`del1`, `skel`, or `fts`)
	 * rather than an exact primary or alias key match.
	 */
	fuzzyMatch?: true | null

	/**
	 * The population term plus the best proximity-bias term.
	 *
	 * The exact tier sorts by this value instead of population when the query has `near` or `bias`.
	 */
	prominence: number | null

	/**
	 * The WOF `wof:population` value, absent when the population is unknown.
	 */
	population: number | null

	/**
	 * The referential likelihood in [0, 1], derived from {@link PlaceCandidate.population}
	 * and absent whenever it is.
	 */
	referential: number | null

	/**
	 * The encyclopedia-evidence importance in [0, 1], used for display only and present only
	 * when the extract's `place_importance` table has the split columns.
	 */
	encyclopedic: number | null

	/**
	 * The blended toponym prior in [0, 1] that `rankByImportance` reads for bare toponyms,
	 * set only by the candidate-table backend.
	 */
	importance: number | null

	/**
	 * The bounding box from the WOF `spr` extent columns, omitted when the schema lacks them.
	 */
	bbox: LatLonBounds | null

	/**
	 * Set by the postcode path when the chosen locality is far from the postcode's own
	 * locality. the candidate is still returned so callers can lower their confidence.
	 */
	mismatch: boolean | null

	/**
	 * Whether the ancestors sidecar places this candidate under the query's
	 * {@link FindPlaceQuery.regionQualifier}, with `false` meaning the check ran
	 * and an absent value meaning it didn't.
	 */
	containedByQualifier: boolean | null

	/**
	 * Set when the candidate lies outside the query's parent scope, so callers can demote it.
	 */
	regionScopeMiss: boolean | null

	/**
	 * Set when the variant exemption spared the candidate from the alias penalty,
	 * by the candidate-table backend only.
	 */
	variantAliasExempted: true | null

	/**
	 * Set when the input matched an alias of this place, by the candidate-table backend only.
	 */
	matchedAlias?: true | null

	/**
	 * The matched row's `name_role` (`"abbr"`, `"variant"`, `"foreign-script"`, `"gloss"`),
	 * or `null` when unstamped or primary, by the candidate-table backend only.
	 */
	nameRole?: string | null

	/**
	 * Name-variant provenance (`kind`, `attestation`, `script`) of the matched candidate row,
	 * omitted on artifacts that predate those columns.
	 */
	match?: NameMatch | null

	/**
	 * The place's effective outcome set, read only for a query with `outcome`.
	 */
	outcomes?: readonly OutcomeMembership[] | null

	/**
	 * The place's `wd:id` concordance, read only for a query with `outcome`, when the artifact records one.
	 */
	wikidata?: string | null
}

/**
 * Describes a place lookup.
 *
 * Every field except `text` narrows or ranks the search.
 * An extract without the R*Tree index ignores `bbox` and `near.maxDistanceKm` without an error.
 */
export interface FindPlaceQuery {
	text: string
	placetype?: WOFPlacetype | WOFPlacetype[]

	/**
	 * Restricts matches to one ISO 3166-1 alpha-2 country.
	 */
	country?: string

	/**
	 * Restricts the typo-fuzzy tier to one ISO 3166-1 alpha-2 country, returning no
	 * result on a miss rather than falling back worldwide.
	 * Ignored when `country` is set.
	 */
	fuzzyCountry?: string

	/**
	 * Whether to match only primary names, set by probes that re-read a token from
	 * a longer span because that token was never an alias.
	 */
	primaryOnly?: boolean

	/**
	 * Skip typo-fuzzy fallback when no exact or stripped key matches.
	 */
	exactOnly?: boolean

	/**
	 * Alias name roles, such as `abbr` or `gloss`, that the probe excludes.
	 *
	 * Rows with no role and artifacts without a role column are unaffected.
	 */
	excludeNameRoles?: readonly string[]

	/**
	 * Restricts matches to rows whose recorded `name_script` matches this ISO 15924 script code.
	 *
	 * Ignored on artifacts that predate `name_script`.
	 */
	script?: string

	/**
	 * Restricts matches to descendants of this WOF place id.
	 */
	parentID?: number

	/**
	 * A resolved parent place whose containment orders the rows and admits contained sub-locality
	 * rows the placetype filter excludes, read through the ancestors sidecar (#2804).
	 *
	 * It ranks rather than filters, so a query sets this or `parentID`.
	 */
	parentQualifierID?: number

	/**
	 * The sibling postcode for a `locality` query.
	 *
	 * A `postcode_locality` table adds that postcode's localities and scores them on a
	 * weighted blend so small localities a name match misses are found.
	 */
	postcode?: string

	/**
	 * The parsed region qualifier for a locality lookup.
	 *
	 * A backend with the ancestors sidecar marks contained candidates.
	 * It ranks them first.
	 *
	 * It may add candidates hidden by a country scope.
	 * It never removes candidates.
	 */
	regionQualifier?: string

	/**
	 * A proximity hint that boosts candidates closer to the point and filters by
	 * radius only when `maxDistanceKm` is set.
	 */
	near?: LatLon & { maxDistanceKm?: number }

	/**
	 * Ordered proximity-bias points with an optional weight defaulting to 1.
	 *
	 * The bias re-ranks exact-tier candidates by combined prominence.
	 * It keeps every candidate.
	 * It counts `near` as weight 1.
	 */
	bias?: Array<LatLon & { weight?: number }>

	/**
	 * Returns only candidates whose bounding box intersects this box.
	 */
	bbox?: LatLonBounds

	/**
	 * Reads each candidate's outcome set, and with `admit` keeps only the rows that
	 * hold an admitted id, as a predicate of the fetch.
	 *
	 * A backend whose artifact lacks the outcome tables throws an `OutcomeRequestError`.
	 */
	outcome?: OutcomeQuery

	/**
	 * Excludes ODbL-1.0 synthetic gazetteer rows (`overture`, `overture-postal`, and `ni-osm`)
	 * from `candidate.db` lookups.
	 */
	excludeOSMSources?: boolean

	/**
	 * The maximum number of candidates to return, defaulting to 10.
	 */
	limit?: number
}

/**
 * Resolves a {@link FindPlaceQuery} to ranked {@link PlaceCandidate}s, asynchronously
 * so a worker-backed implementation can share the interface.
 */
export interface PlaceLookup extends Disposable {
	findPlace(query: FindPlaceQuery): Promise<PlaceCandidate[]>
}
