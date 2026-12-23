// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The resolver type interface.
 *
 *   This module holds the lookup interfaces, the placetype map and small helpers.
 *
 *   The implementation stays outside `core` to keep it a dependency-free leaf,
 *   so `core/pipeline` can compose the resolver structurally without a cycle.
 *   The implementation (`createWOFResolver`, `RemoteResolver`, span-rescore) lives in
 *   `@mailwoman/resolver`, which depends on this module plus `@mailwoman/spatial` and `@mailwoman/codex`.
 */

export {
	compareReferential,
	REFERENTIAL_LOG2_SCALE,
	REFERENTIAL_POPULATION_DIVISOR,
	REFERENTIAL_SATURATION_POPULATION,
	referentialFromPopulation,
} from "#resolver/referential"

export type { ReferentiallyRankable } from "#resolver/referential"

export { AuthoritativeMatchStatus, AuthoritativeResponseStatus } from "#resolver/authoritative-provider"

export type {
	AuthoritativeMatch,
	AuthoritativeProvider,
	AuthoritativeQuery,
	AuthoritativeQueryComponent,
	AuthoritativeResponse,
} from "#resolver/authoritative-provider"

export type {
	RegionDatabaseProvider,
	RegionDatabases,
	RegionLayerDatabase,
	SourceLocation,
} from "#resolver/region-database-provider"

export {
	formatPlaceID,
	isODbLPlaceID,
	isODbLSyntheticPlaceID,
	isSyntheticPostcodeID,
	ODBL_SYNTHETIC_ID_RANGES,
	parsePlaceID,
	placeIDSource,
	sprIDFromPlaceID,
} from "#resolver/synthetic-id-ranges"

export {
	EMPTY_PLACE_FIELDS,
	GEONAMES_LANDMARK_PREFIX,
	hardCountryOf,
	landmarkPlaceID,
	OSM_LANDMARK_PREFIX,
	populationScoreUnmeasured,
	RESOLVE_SWITCH_DEFAULTS,
	resolveSwitches,
	ScopeStrength,
	ScoreUnmeasuredReason,
	wofIDFromPlaceID,
} from "#resolver/types"

export {
	clearResolverBackendCache,
	DEFAULT_RESOLVER_CACHE_MAX_ENTRIES,
	DEFAULT_RESOLVER_CACHE_MAX_HISTORY,
	isMemoizedResolverBackend,
	memoizeResolverBackend,
	ResolverLookupCache,
	serializeFindPlaceQuery,
} from "#resolver/memoize"

export type { MemoizedResolverBackend, ResolverLookupCacheOptions, ResolverLookupCacheStats } from "#resolver/memoize"

export { hardCountrySafelistFromCoverage } from "#resolver/coverage-facts"

export type {
	Ancestor,
	ResolveCandidateTrace,
	ResolveNodeTrace,
	ResolveOpts,
	ResolveSwitches,
	DefaultCountry,
	DefaultCountrySource,
	ParentPlaceScope,
	ResolvedPlace,
	Resolver,
	ResolverBackend,
	LandmarkHit,
	LandmarkKind,
	LandmarkLookup,
	FormerDivisionLookup,
	FormerDivisionMatch,
} from "#resolver/types"

export {
	ADDRESS_LIFECYCLE_STATUSES,
	ADDRESS_PLACEMENTS,
	ADDRESS_POSITION_PREFERENCES,
	AddressLifecycleStatus,
	AddressPlacement,
	NUMBER_MATCH_KINDS,
	POSTCODE_MATCH_KINDS,
	STREET_MATCH_KINDS,
} from "#resolver/lookup-types"

export type {
	AddressPointCandidate,
	AddressPointHit,
	AddressPointLookup,
	AddressPointRecord,
	AddressPointRecordName,
	AddressPositionPreference,
	InterpolatedPointHit,
	InterpolationLookup,
	NumberMatchKind,
	POIDistanceHit,
	PostcodeMatchKind,
	PostcodePlace,
	PostcodePrefixAncestor,
	PostcodePrefixNode,
	StreetCentroidHit,
	StreetCentroidLookup,
	StreetCrossingHit,
	StreetMatchKind,
	WOFAncestor,
} from "#resolver/lookup-types"

export type { CountryBBoxFact, CountryCoverageFact, GazetteerArtifactCoverage } from "#resolver/coverage-facts"

export {
	resolveWorkBudgetTracker,
	WORK_BUDGET_NODE_DEFAULT,
	WORK_BUDGET_OPERATIONS,
	WORK_BUDGET_UNLIMITED,
	WORK_BUDGET_WORKER_DEFAULT,
	WorkBudgetTracker,
} from "#resolver/work-budget"

export type { WorkBudget, WorkBudgetOperation, WorkBudgetUsage } from "#resolver/work-budget"
