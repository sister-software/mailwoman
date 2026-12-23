// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This module defines the street-tier lookup interfaces used by the resolution ladder.
 *
 *   The ladder checks address points and interpolation results.
 *   It also checks street centroids and postcode prefixes.
 *
 *   `AddressPointLookup` is async-capable so Node, browser, and Worker runtimes share one reader.
 *   `InterpolationLookup` and `StreetCentroidLookup` stay synchronous until their layers migrate.
 */

import type { WorkBudgetTracker } from "#resolver/work-budget"

/**
 * How an address-point hit's stored house number relates to the query's normalized house number.
 *
 * - `written`: matched the normalized query number verbatim.
 * - `respelled`: matched an equivalent spelling of the same number, such as `3bis` matching `3 b`.
 * - `base`: matched the base number after dropping a suffix, repetition index,
 *   sub-number, or range high end.
 */
export const NUMBER_MATCH_KINDS = ["written", "respelled", "base"] as const

export type NumberMatchKind = (typeof NUMBER_MATCH_KINDS)[number]

/**
 * How an address-point, interpolated, or street-centroid hit's stored street key
 * relates to the query's primary normalized street key.
 *
 * - `written`: matched the primary normalized street key verbatim.
 * - `respelled`: matched an equivalent street-key variant, such as `saint` matching `st`.
 * - `directional-relaxed`: matched a scoped street after relaxing a leading or trailing directional.
 * - `canonical-alias`: matched via the build-time canonical thoroughfare class
 *   and connector-stripped key, such as `Carrer de Barcelona` matching `CALLE BARCELONA`.
 * - `bare-core`: matched a scoped street whose canonical proper-name core equals the
 *   query's thoroughfare-less core, confirmed uniquely in scope.
 * - `fuzzy-edit1`: matched the unique street in the postcode or locality scope within one
 *   restricted Damerau-Levenshtein edit of the query core, confirmed by the house number.
 */
export const STREET_MATCH_KINDS = [
	"written",
	"respelled",
	"directional-relaxed",
	"canonical-alias",
	"bare-core",
	"fuzzy-edit1",
] as const

export type StreetMatchKind = (typeof STREET_MATCH_KINDS)[number]

/**
 * How an address-point hit's postcode relates to a stated query postcode.
 *
 * - `written`: matched the stated postcode verbatim.
 * - `edit1`: matched one exact `(postcode, street, number)` row in `key_postcode`
 *   after a single-edit repair (`O`/`0`, `I`/`l`/`1`, transposition, or digit typo).
 * - `unfollowed`: ignored or overrode a stated postcode that missed or disagreed.
 */
export const POSTCODE_MATCH_KINDS = ["written", "edit1", "unfollowed"] as const

export type PostcodeMatchKind = (typeof POSTCODE_MATCH_KINDS)[number]

/**
 * Normalized coordinate placement classes derived from `detail.db`'s `placement` column.
 */
export const ADDRESS_PLACEMENTS = ["entrance", "rooftop", "parcel", "access", "unknown"] as const

/**
 * Enumerated constants for {@link ADDRESS_PLACEMENTS}.
 */
export const AddressPlacement = {
	Entrance: "entrance",
	Rooftop: "rooftop",
	Parcel: "parcel",
	Access: "access",
	Unknown: "unknown",
} as const

export type AddressPlacement = (typeof AddressPlacement)[keyof typeof AddressPlacement]

/**
 * Caller-selectable placement classes for ranking multi-position address-point candidates.
 */
export const ADDRESS_POSITION_PREFERENCES = ["entrance", "rooftop", "parcel", "access"] as const

export type AddressPositionPreference = (typeof ADDRESS_POSITION_PREFERENCES)[number]

/**
 * ISO 19160-1 lifecycle status values for an address record or street alias.
 */
export const ADDRESS_LIFECYCLE_STATUSES = ["current", "retired", "historical", "reserved", "unknown"] as const

/**
 * ISO 19160-1 lifecycle status of an address record or street alias.
 */
export const AddressLifecycleStatus = {
	Current: "current",
	Retired: "retired",
	Historical: "historical",
	Reserved: "reserved",
	Unknown: "unknown",
} as const

export type AddressLifecycleStatus = (typeof AddressLifecycleStatus)[keyof typeof AddressLifecycleStatus]

/**
 * One candidate row returned by the answering key level of an address-point lookup.
 *
 * Candidates are ordered best-first under the reader's ranking policy, with `chosen: true`
 * on the selected row so callers can inspect multi-source agreement or disagreement.
 */
export interface AddressPointCandidate {
	lat: number
	lon: number
	source: string
	/**
	 * Authority recorded for the candidate's source, when present.
	 */
	authority?: string | null
	/**
	 * Sub-unit designator recorded on the candidate's detail row, when present.
	 */
	unit?: string | null
	/**
	 * Raw placement string from `detail.db`, or `null` when absent or unread.
	 */
	placement: string | null
	/**
	 * Normalized placement class derived from `placement`, or `null` when absent or unread.
	 */
	placementClass?: AddressPlacement | null
	/**
	 * Distance in meters from the resolved place when supplied, or `null`.
	 */
	distanceM: number | null
	/**
	 * True for the single winning candidate selected by the ranking policy.
	 */
	chosen: boolean
	/**
	 * True when build-time cross-source deduplication recorded coordinate disagreement in `(50 m, 500 m)`.
	 */
	disputed?: boolean
}

/**
 * One administrative place name stored in `detail.db`'s `names` JSON array.
 *
 * @public
 */
export interface AddressPointRecordName {
	level: string
	form: string
	value: string
}

/**
 * Full canonical address record read from `detail.db` when `includeRecord: true`.
 *
 * Keeps the register's raw street, number, unit, postcode, preferred postal locality,
 * full `names` list, administrative code, authority, provenance, and optional lifecycle metadata.
 *
 * @public
 */
export interface AddressPointRecord {
	/**
	 * Publisher raw street name (`detail.db.street_raw`).
	 */
	streetRaw: string
	/**
	 * Publisher stored house number (`detail.db.number`).
	 */
	number: string
	/**
	 * Publisher stored secondary unit (`detail.db.unit`), or `null` when absent.
	 */
	unit: string | null
	/**
	 * Publisher stored postcode (`detail.db.postcode`), or `null` when absent.
	 */
	postcode: string | null
	/**
	 * Preferred locality name (`postal` > `bare` > `written`), or `null` when absent.
	 */
	locality: string | null
	/**
	 * Preferred dependent locality name selected from `names`, or `null` when absent.
	 */
	dependentLocality?: string | null
	/**
	 * Preferred region name selected from `names`, or `null` when absent.
	 */
	region?: string | null
	/**
	 * Preferred subregion name selected from `names`, or `null` when absent.
	 */
	subregion?: string | null
	/**
	 * Every place name stored in `detail.db.names` (`[{ level, form, value }]`).
	 */
	names: readonly AddressPointRecordName[]
	/**
	 * Publisher administrative code (`detail.db.admin_code`), or `null` when absent.
	 */
	adminCode: string | null
	/**
	 * Publisher authority (`detail.db.authority` or `source.authority`), or `null` when absent.
	 */
	authority: string | null
	/**
	 * Wire source identifier of the chosen row (for example `usgov-nad` or `ban:fr`).
	 */
	source: string
	/**
	 * License expression recorded in `lookup.db.source`, or `null` when unrecorded.
	 */
	license: string | null
	/**
	 * Publisher canonical record identifier (`detail.db.source_record_id`).
	 */
	sourceRecordID: string
	/**
	 * Structured publisher external identifiers (`detail.db.external_ids`), or `null` when absent.
	 */
	externalIDs?: Readonly<Record<string, string>> | null
	/**
	 * Optional ISO 19160-1 lifecycle status (`detail.db.status`).
	 */
	status?: AddressLifecycleStatus | null
	/**
	 * Optional superseding canonical street or record identifier (`detail.db.superseded_by`).
	 */
	supersededBy?: string | null
	/**
	 * True when multiple sources or alternate record forms under the same key disagree
	 * meaningfully on `street_raw`, `postcode`, or postal locality text.
	 */
	sourceTextDisagreement?: boolean
	/**
	 * True when distinct sources for the same canonical address disagreed on coordinates
	 * within the `(50 m, 500 m)` build-time dispute band.
	 */
	disputed?: boolean
}

/**
 * One exact address-point hit, a real situs coordinate for `(street, number)`
 * within a postcode or locality scope.
 *
 * This is the street-level tier in front of admin-centroid resolution.
 */
export interface AddressPointHit {
	lat: number
	lon: number
	/**
	 * Provenance, e.g. `"overture:NAD"`.
	 */
	source: string
	/**
	 * Pinned data release the point came from, e.g. `"2026-05-20.0"`.
	 */
	release: string
	/**
	 * Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`,
	 * omitted when the manifest records none.
	 */
	sourceSnapshotDate?: string | null
	/**
	 * Normalized placement class derived from the chosen row's `detail.db` placement text,
	 * omitted when absent or unread.
	 */
	placement?: AddressPlacement | null
	/**
	 * Raw placement string from `detail.db` for the chosen row, omitted when absent or unread.
	 */
	rawPlacement?: string | null
	/**
	 * The point's own scope tags, when the extract row contains them.
	 *
	 * These hold the register's locality in normalized key form and its postcode.
	 *
	 * The resolver can then decorate a rooftop answer with the commune and postcode attested by the register.
	 * A query that never contained those values cannot supply them.
	 * Optional, because some sources omit one or both.
	 */
	localityNorm: string | null
	postcode: string | null
	/**
	 * The stored house-number key that answered, when the lookup reports key-match provenance.
	 */
	matchedNumber?: string
	/**
	 * How {@link matchedNumber} relates to the query's normalized house number.
	 */
	numberMatch?: NumberMatchKind
	/**
	 * The stored street key that answered, when the lookup reports key-match provenance.
	 */
	matchedStreet?: string
	/**
	 * How {@link matchedStreet} relates to the query's primary normalized street key.
	 */
	streetMatch?: StreetMatchKind
	/**
	 * Every candidate row returned by the answering key level, ranked best-first
	 * with `chosen: true` on the selected row.
	 */
	candidates?: readonly AddressPointCandidate[]
	/**
	 * Maximum distance in meters from the chosen row to any candidate from a different
	 * source under the same key, or `null` when fewer than two distinct sources answered.
	 */
	sourceDisagreementM?: number | null
	/**
	 * True when the chosen row stores the build-time disputed coordinate flag from
	 * multi-source coordinate disagreement in `(50 m, 500 m)`.
	 */
	disputed?: boolean
	/**
	 * Publisher canonical record identifier for the matched point
	 * (for example a UK `UPRN` or a customer record ID), when stored by the answering layer.
	 */
	sourceRecordID?: string | null
	/**
	 * Structured publisher external identifiers for the matched point
	 * (for example `{ uprn, usrn, toid }`), when stored by the answering layer.
	 */
	externalIDs?: Readonly<Record<string, string>> | null
	/**
	 * When the query stated a unit, whether the chosen row's stored unit matched it.
	 *
	 * `true` indicates a matching unit record answered; `false` indicates fallback to a
	 * base-building or sibling row without verifying the missing unit.
	 * Omitted when the query stated no unit.
	 */
	unitMatched?: boolean
	/**
	 * Publisher certification flag read from `detail.db` (`true` for `1`, `false` for `0`),
	 * omitted when absent or unread.
	 */
	certified?: boolean
	/**
	 * Lifecycle status of the matched street alias when the lookup resolved through
	 * a `retired` or `historical` alias.
	 */
	matchedStatus?: AddressLifecycleStatus
	/**
	 * Canonical active street name that superseded the matched `retired` or `historical` alias.
	 */
	currentStreet?: string
	/**
	 * How the matched record's postcode relates to a stated query postcode.
	 */
	postcodeMatch?: PostcodeMatchKind
	/**
	 * True when the address-point lookup missed the stated locality and recovered a unique
	 * compact cluster in an adjacent suburb within the bounded distance threshold.
	 */
	neighborSuburb?: boolean
	/**
	 * Distance in kilometers from the stated locality extent edge (or centroid) to the
	 * recovered adjacent-suburb hit when {@link neighborSuburb} is `true`.
	 */
	neighborSuburbDistanceKm?: number
	/**
	 * Full canonical register record read from `detail.db` when the caller sets `includeRecord: true`.
	 *
	 * Omitted on default lookups so single-hit queries perform zero `detail.db` reads.
	 */
	record?: AddressPointRecord
}

/**
 * Street-level exact-point lookup.
 *
 * A reader over a local file may answer synchronously, and a reader over HTTP
 * range reads answers with a promise.
 * Callers await the answer either way.
 *
 * Implementations own their normalization.
 * Both the extract build and this lookup must apply the same normalizer
 * (see `resolver-wof-sqlite/street-normalize.ts`).
 * Core depends only on this interface.
 */
export interface AddressPointLookup {
	find(query: {
		street: string
		number: string
		unit?: string | null
		postcode?: string | null
		locality?: string | null
		/**
		 * Additional locality and dependent-locality forms the parse states, tried in order after `locality`.
		 */
		localities?: readonly string[]
		/**
		 * Resolved Who's On First place IDs for the parse's locality or dependent locality,
		 * tried against `key_place` when present.
		 */
		placeIDs?: readonly number[]
		/**
		 * Resolved place coordinate used to break ranking ties by distance when multiple rows share a key.
		 */
		near?: { lat: number; lon: number } | null
		/**
		 * The parse's `region` and `subregion` spans, for a register whose rows
		 * contain neither postcode nor locality.
		 *
		 * The Taiwanese register scopes a point by 縣市 and 鄉鎮市區 (`臺北市` / `中正區`),
		 * which the parse tags `region` and `subregion`.
		 * A reader built on that register composes its locality key from the pair.
		 *
		 * Every other reader ignores both, so the Latin path is byte-stable.
		 */
		region?: string | null
		subregion?: string | null
		/**
		 * Optional bbox scope (`minLat`/`maxLat`/`minLon`/`maxLon`), tried after postcode and locality.
		 *
		 * For extracts whose points contain no postcode or locality of their own
		 * (some OSM addr nodes do not) but include a coordinate, the resolved locality's
		 * bounding box scopes the `(street, number)` probe instead.
		 * US situs never passes it, so the Latin path stays byte-stable.
		 */
		bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		/**
		 * The resolved locality's own bounding box, distinct from a postcode-widened `bbox`.
		 *
		 * A bbox-fallback row stating neither postcode nor locality may answer
		 * only inside `extent` when supplied.
		 * Postcode-radius widening therefore never admits a blank-scope row from another place.
		 */
		extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		/**
		 * Optional placement class preferred when multiple candidate rows share one key.
		 */
		positionPreference?: AddressPositionPreference | null
		/**
		 * Requests per-candidate detail (`placement`, `unit`, `authority`) on single-hit keys.
		 */
		includePositions?: boolean
		/**
		 * Reads canonical `detail.db` columns in one query and populates {@link AddressPointHit.record}.
		 *
		 * Omitted or `false` keeps default single-hit lookups at zero `detail.db` reads.
		 */
		includeRecord?: boolean
		/**
		 * Optional deterministic per-request work budget metering queries, scanned rows, and fallback passes.
		 */
		budget?: WorkBudgetTracker
		/**
		 * When true, probes only the exact written street key and full house number in scope.
		 *
		 * Skips respelled variants, number variants, fuzzy recovery, and coarse region scans.
		 */
		exactOnly?: boolean
		/**
		 * When true, an enclosing logical retry already admitted a fallback pass on `budget`,
		 * so nested lookup recovery shares that pass while keeping query, row, and range limits enforced.
		 */
		fallbackPassOwned?: boolean
	}): AddressPointHit | null | Promise<AddressPointHit | null>

	/**
	 * Reports whether any address point for `street` sits within `radiusM` meters of `(lat, lon)`.
	 *
	 * Implementations backed by an H3-indexed address-point extract supply this check so a
	 * venue-and-street probe can verify a venue's street when the POI row has no street column.
	 */
	hasStreetNear?(query: { street: string; lat: number; lon: number; radiusM?: number }): boolean

	/**
	 * Returns the street centroid aggregated from points on `street` inside a scope,
	 * or `null` when no rows match or the matched points span an implausible distance.
	 *
	 * Used as a street-tier fallback when exact address-point lookup and interpolation both miss.
	 */
	findStreetCentroid?(query: {
		street: string
		postcode?: string
		locality?: string
		region?: string | null
		subregion?: string | null
		placeIDs?: readonly number[]
		budget?: WorkBudgetTracker
	}): StreetCentroidHit | null | Promise<StreetCentroidHit | null>

	/**
	 * Lists distinct street names recorded inside a narrowed `postcode` or `locality` scope,
	 * used by narrowed query-time transcription when a foreign-script street misses exact lookup.
	 */
	listStreets?(scope: { postcode?: string; locality?: string }): string[] | Promise<string[]>
}

/**
 * One interpolated coordinate estimate, never an exact situs point.
 * `uncertaintyM` states the estimate's radius in meters.
 *
 * A structural mirror of `InterpolatedHit` in `resolver-wof-sqlite/labels/street/interpolation.ts`.
 * Keep this a subset of that shape so `StreetInterpolator` satisfies {@link InterpolationLookup}
 * with no adapter, following {@link AddressPointHit}.
 */
export interface InterpolatedPointHit {
	lat: number
	lon: number
	interpolated: true
	/**
	 * `address_point` is bracketed between real neighbor points.
	 *
	 * `range_interpolation` (and legacy `tiger_range`) is linear within a segment range.
	 * `osm_interpolation` is interpolated along an OpenStreetMap `addr:interpolation` way.
	 */
	method: "address_point" | "range_interpolation" | "tiger_range" | "osm_interpolation"
	/**
	 * False when only the opposite side's range contained the number (right block, wrong side).
	 */
	parityMatched: boolean | null
	/**
	 * `both` means neighbors bracketed it.
	 *
	 * `single` means one-sided extrapolation with larger uncertainty.
	 */
	bracket: "both" | "single" | null
	/**
	 * Uncertainty radius in meters, measured as half the matched segment length.
	 */
	uncertaintyM: number
	source: string
	release: string
	/**
	 * Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`,
	 * omitted when the manifest records none.
	 */
	sourceSnapshotDate?: string | null
	/**
	 * The stored street key that answered, when the lookup reports key-match provenance.
	 */
	matchedStreet?: string
	/**
	 * How {@link matchedStreet} relates to the query's primary normalized street key.
	 */
	streetMatch?: StreetMatchKind
}

/**
 * House-number interpolation lookup.
 *
 * Like {@link AddressPointLookup}, implementations own their normalization
 * (the shared `resolver-wof-sqlite/street-normalize.ts`).
 * Core depends only on this interface.
 *
 * Postcode-scoped.
 * Without a postcode the tier answers only when the covering ranges agree on one postcode.
 *
 * `near`, the resolved locality's coordinate, lets an implementation break a
 * multi-postcode tie by segment proximity instead of abstaining.
 *
 * Optional and advisory, so implementations may ignore it.
 */
export interface InterpolationLookup {
	find(query: {
		street: string
		number: string
		postcode?: string
		near?: { lat: number; lon: number }
	}): InterpolatedPointHit | null
	/**
	 * The artifact's own conformal radius multiplier for `uncertaintyM`, read from the
	 * extract's `interp_calibration` metadata table at open time.
	 *
	 * The multiplier is a property of the calibration set the artifact was built against,
	 * so it ships in the artifact.
	 * The resolver applies it as the default whenever `ResolveOpts.interpolationRadiusCalibration` is absent.
	 *
	 * `null` means the artifact defines no multiplier.
	 *
	 * Extracts built before the metadata table existed use that behavior.
	 * The ladder then uses the caller-supplied factor or raw value, as before.
	 *
	 * Implementations must read this at open time (constructor/factory), never per-lookup.
	 * `find()` is synchronous by design.
	 */
	readonly radiusCalibration: number | null
}

/**
 * One street-centroid hit, the street-level tier below the exact address-point tier
 * and above admin-centroid resolution.
 *
 * A street's centroid and a radius derived from the street's extent,
 * for a street-only query with no house number.
 * An address-point tier cannot serve that query.
 *
 * Derived from a national register's rooftop points in `street-centroids-<cc>.db`,
 * a `group BY street` roll-up.
 *
 * `uncertaintyM` states the coarseness in meters as half the street's bbox diagonal,
 * so a consumer never mistakes it for a rooftop.
 */
export interface StreetCentroidHit {
	lat: number
	lon: number
	/**
	 * Coarse radius in meters, measured as half the street's bounding-box diagonal.
	 */
	uncertaintyM: number
	source: string
	release: string
	/**
	 * Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`,
	 * omitted when the manifest records none.
	 */
	sourceSnapshotDate?: string | null
	/**
	 * Whether the lookup matched an explicit place/postcode/locality key (`"place"`)
	 * or fell back to a proximity radius search around `query.near` (`"near"`).
	 */
	matchScope?: "place" | "near"
	/**
	 * The stored street key that answered, when the lookup reports key-match provenance.
	 */
	matchedStreet?: string
	/**
	 * How {@link matchedStreet} relates to the query's primary normalized street key.
	 */
	streetMatch?: StreetMatchKind
	/**
	 * True when a stated postcode missed `street_postcode` and fell back to locality or place.
	 */
	postcodeUnfollowed?: boolean
}

/**
 * One location where two streets cross, read from a street table's crossing index.
 */
export interface StreetCrossingHit {
	lat: number
	lon: number
	/**
	 * Shared road-network nodes merged into this crossing point.
	 */
	nodes: number
	/**
	 * Uncertainty radius in meters for the crossing coordinate.
	 */
	uncertaintyM: number
	source: string
	release: string
	/**
	 * Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`,
	 * omitted when the manifest records none.
	 */
	sourceSnapshotDate?: string | null
	/**
	 * Whether the lookup matched an explicit place key (`"place"`) or fell back to `query.near` (`"near"`).
	 */
	matchScope?: "place" | "near"
}

/**
 * Street-centroid lookup.
 *
 * Like {@link AddressPointLookup}, implementations own their normalization
 * (the shared `resolver-wof-sqlite/street-normalize.ts`).
 * Core depends only on this interface.
 *
 * Scoped by `postcode` (preferred) or `locality`, the base commune.
 * This is the street-only tier, so it takes no house number.
 */
export interface StreetCentroidLookup {
	find(query: {
		street: string
		postcode?: string
		locality?: string
		places?: readonly number[]
		near?: { lat: number; lon: number }
		/**
		 * Extent of the finest resolved place when the gazetteer stores an area for it.
		 *
		 * A near-coordinate fallback ignores points outside `extent`.
		 */
		extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
	}): StreetCentroidHit | null

	/**
	 * Finds crossing points where two streets meet inside resolved place IDs or near an anchor.
	 */
	findCrossings?(query: {
		first: string
		second: string
		places?: readonly number[]
		near?: { lat: number; lon: number }
	}): StreetCrossingHit[]

	/**
	 * Lists distinct street names recorded inside a narrowed `postcode` or `locality` scope,
	 * used by narrowed query-time transcription when a foreign-script street misses exact lookup.
	 */
	listStreets?(scope: { postcode?: string; locality?: string }): string[]
}

/**
 * One Who's On First place in an administrative ancestry.
 *
 * A PFX1 node lists them coarsest first.
 * A POI result lists them deepest first.
 */
export interface WOFAncestor {
	/**
	 * The WOF placetype, such as `"country"`, `"macroregion"` or `"region"`.
	 */
	placetype: string
	/**
	 * The Who's On First ID that consumers join against the gazetteer.
	 */
	wofID: number
	/**
	 * The display name.
	 * It keeps a trace readable without a gazetteer lookup.
	 */
	name: string
}

/**
 * One POI found near a search center, with its distance from that center in meters.
 */
export interface POIDistanceHit {
	name: string
	lat: number
	lon: number
	distanceM: number
	country: string
	confidence: number
}

/**
 * One gazetteer hit for a postcode.
 *
 * A `lat` and `lon` of 0 mean the postcode is known but has no centroid.
 */
export interface PostcodePlace {
	country: string
	lat: number
	lon: number
}

/**
 * One admin-ancestry entry a PFX1 node asserts (coarsest-first: country → constituent country → district).
 */
export type PostcodePrefixAncestor = WOFAncestor

/**
 * A PFX1 postcode-prefix node.
 *
 * The coordinate is optional and its absence is meaningful.
 * An ancestry-only tier such as Northern Ireland's BT districts includes `ancestors` and no `lat`/`lon`.
 *
 * The type represents that omission as `null`.
 * `radiusP95Km` is mandatory whenever a coordinate is present, because a 1-digit US band
 * and a GB outward code are both a prefix with a centroid and differ by 200×.
 */
export interface PostcodePrefixNode {
	prefix: string
	ancestors: readonly PostcodePrefixAncestor[]
	lat: number | null
	lon: number | null
	radiusP95Km: number | null
	unitCount: number
}
