// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The on/off settings of a geocode and their defaults.
 *
 *   The module imports only the resolver's own switch defaults, so the geocode command
 *   reads a flag's default from here without loading the geocode pipeline.
 */

import { isODbLPlaceID, RESOLVE_SWITCH_DEFAULTS, type Resolver } from "@mailwoman/core/resolver"
import { assertOSMStandardizationAccepted, ObligationRefusal, parseDataPolicy } from "@mailwoman/license/refusals"

import { $public } from "#env"
import {
	isOSMFirstOrder,
	resolveDefaultSourceOrder,
	SOURCE_ORDER,
	type SourceOrder,
} from "#geocode/options/source-order"

/**
 * The on/off settings of a geocode.
 *
 * Every setting has an explicit default in {@link GEOCODE_SWITCH_DEFAULTS}.
 */
export interface GeocodeSwitches {
	/**
	 * Re-probes unresolved values across admin bands.
	 * It needs a trace sink.
	 */
	diagnoseUnreachable: boolean
	/**
	 * Resolves a `locality` span written with its country's county designator as its
	 * region's county when no locality of that name is in the region.
	 */
	countyDesignatorFallback: boolean
	/**
	 * Accepts a `subregion` or `region` value that no current division answers
	 * when the value is the name of a former division linked to the resolved locality.
	 * It needs `GeocodeDeps.formerDivisionLookup`.
	 */
	formerDivisions: boolean
	/**
	 * Lets a soft country scope act inside retrieval, and stands the locale head's
	 * country in as a soft scope when it contradicts the inferred scope.
	 */
	scopeCountryRetrieval: boolean
	/**
	 * Picks the smallest-extent coherent `street`, `postcode`, or `locality` candidate
	 * inside a coarser resolved place's bounding box when rooftop and interpolation miss.
	 */
	extentAdminWinner: boolean
	/**
	 * Leaves the separator pieces after a placetype-pair window unbiased, such as the `,` after a child name.
	 */
	pairPriorWordPieces: boolean
	/**
	 * Keeps a segment child's placetype-pair bias off the same-field postcode,
	 * as in `Sutton Coldfield B72 1PU`.
	 */
	pairPriorChildPostcodeStrip: boolean
	/**
	 * Orders a bare name's candidates by the outcome head's readings when the request sets no hint.
	 *
	 * It is default-on decoder and resolver behavior, so it stays off until a `pass` release verdict.
	 * It needs a model with an outcome head, and without one every candidate keeps today's order.
	 */
	outcomeHeadOrdering: boolean
	/**
	 * Allows the whole-input POI exact-name probe to answer a query with a street-type token
	 * when one POI entity holds the entire normalized input as its name key.
	 */
	venueWholeNameWithStreetGeneric: boolean
	/**
	 * Retrieval source order across resolver tiers.
	 *
	 * `"registers-first"` keeps national and regional permissive registers ahead of OpenStreetMap.
	 * `"osm-first"` probes OpenStreetMap alongside registers with register precedence and corroboration.
	 *
	 * `"osm-first-strict"` lets OpenStreetMap answer whenever it holds the key and records any register row.
	 */
	sourceOrder: SourceOrder
	/**
	 * Probes OpenStreetMap alongside registers under `"registers-first"` and attaches `corroboration`.
	 *
	 * Automatically active under `"osm-first"` and `"osm-first-strict"`.
	 * When `false` under `"registers-first"`, zero extra database reads run.
	 */
	corroborateSources: boolean
	/**
	 * Opt-in switch allowing OpenStreetMap-assisted field standardization.
	 *
	 * Defaults to `false` and is excluded from default `POST /batch`.
	 * Refused under `MAILWOMAN_DATA_POLICY=no-share-alike` and `strict`.
	 */
	allowOSMStandardization: boolean
	/**
	 * Enables the calibrated GBDT candidate ranker with explicit `no_match` abstention.
	 *
	 * Defaults to `true` for promoted Latin correction after Checkpoint 3 confirmation (`v3.1/confirm.jsonl`).
	 * Degrades to deterministic resolution when no ranker artifact is loaded.
	 */
	learnedRanker: boolean
	/**
	 * Enables multi-handle `span-embed.mwn1` + `RBQ1` RaBitQ fallback retrieval on non-exact misses.
	 *
	 * Defaults to `true` for promoted Latin correction after Checkpoint 3 confirmation (`v3.1/confirm.jsonl`).
	 * Degrades to deterministic resolution when no span retriever is loaded.
	 */
	neuralSpanRetrieval: boolean
	/**
	 * Opt-in switch enabling `CORRUPTION` head routing for fallback retrieval.
	 *
	 * A `CORRUPTION` flag selects fallback retrieval without authorizing rewrites.
	 * Remains `false` by default (Decision 3A).
	 */
	corruptionHeadRouting: boolean
}

/**
 * The boolean keys of {@link GeocodeSwitches}.
 */
export type BooleanGeocodeSwitch = {
	[K in keyof GeocodeSwitches]: GeocodeSwitches[K] extends boolean ? K : never
}[keyof GeocodeSwitches]

/**
 * The value of each {@link GeocodeSwitches} setting that a geocode leaves unset.
 *
 * A switch the geocode only forwards to the resolver takes the resolver's default.
 */
export const GEOCODE_SWITCH_DEFAULTS: Readonly<GeocodeSwitches> = {
	diagnoseUnreachable: RESOLVE_SWITCH_DEFAULTS.diagnoseUnreachable,
	countyDesignatorFallback: RESOLVE_SWITCH_DEFAULTS.countyDesignatorFallback,
	formerDivisions: RESOLVE_SWITCH_DEFAULTS.formerDivisions,
	scopeCountryRetrieval: RESOLVE_SWITCH_DEFAULTS.scopeCountryRetrieval,
	extentAdminWinner: RESOLVE_SWITCH_DEFAULTS.extentAdminWinner,
	pairPriorWordPieces: false,
	pairPriorChildPostcodeStrip: false,
	outcomeHeadOrdering: false,
	venueWholeNameWithStreetGeneric: false,
	sourceOrder: SOURCE_ORDER.RegistersFirst,
	corroborateSources: false,
	allowOSMStandardization: false,
	learnedRanker: true,
	neuralSpanRetrieval: true,
	corruptionHeadRouting: false,
}

/**
 * First-class v14 geocode switch preset enabling `outcomeHeadOrdering` alongside the
 * existing defaults. {@link GEOCODE_SWITCH_DEFAULTS} keeps `outcomeHeadOrdering: false`
 * until the v14 model clears its release verdict.
 *
 * @public
 */
export const V14_GEOCODE_SWITCH_DEFAULTS: Readonly<GeocodeSwitches> = Object.freeze({
	...GEOCODE_SWITCH_DEFAULTS,
	outcomeHeadOrdering: true,
})

/**
 * Refuses an OpenStreetMap-first `sourceOrder` when `MAILWOMAN_DATA_POLICY` declines `share-alike`.
 *
 * OpenStreetMap data is published under ODbL-1.0, a license with a share-alike obligation.
 * An `osm-first` or `osm-first-strict` setting conflicts with a `no-share-alike` or `strict` policy.
 *
 * This check therefore throws explicitly instead of serving ODbL data or falling back.
 */
export function assertSourceOrderObligationsAccepted(
	sourceOrder: SourceOrder,
	policyRaw: string | null | undefined = $public.MAILWOMAN_DATA_POLICY
): void {
	if (!isOSMFirstOrder(sourceOrder)) return

	const refused = parseDataPolicy(policyRaw)

	if (refused.includes(ObligationRefusal.ShareAlike)) {
		throw new Error(
			`MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0), which conflicts with sourceOrder "${sourceOrder}". ` +
				`Use "${SOURCE_ORDER.RegistersFirst}" or update MAILWOMAN_DATA_POLICY.`
		)
	}
}

/**
 * Refuses `allowOSMStandardization: true` when `MAILWOMAN_DATA_POLICY` declines `share-alike`.
 */
export function assertOSMStandardizationObligationsAccepted(
	allowOSMStandardization: boolean,
	policyRaw: string | null | undefined = $public.MAILWOMAN_DATA_POLICY
): void {
	assertOSMStandardizationAccepted(allowOSMStandardization, policyRaw)
}

const ODBL_EXCLUDED_RESOLVERS = new WeakMap<Resolver, Resolver>()
const ODBL_EXCLUDED_WRAPPERS = new WeakSet<Resolver>()

function wrapResolverExcludingOSMSources(resolver: Resolver): Resolver {
	if (ODBL_EXCLUDED_WRAPPERS.has(resolver)) return resolver

	const cached = ODBL_EXCLUDED_RESOLVERS.get(resolver)

	if (cached != null) return cached

	const wrapped: Resolver = {
		resolveTree(tree, opts) {
			return resolver.resolveTree(tree, { ...opts, excludeOSMSources: true })
		},
		...(resolver.findPlace
			? {
					async findPlace(query) {
						const hits = await resolver.findPlace!({ ...query, excludeOSMSources: true })

						return hits.filter((place) => !isODbLPlaceID(place.id))
					},
				}
			: {}),
		...(resolver.countriesForName ? { countriesForName: resolver.countriesForName.bind(resolver) } : {}),
		artifactCoverage: resolver.artifactCoverage,
	}

	ODBL_EXCLUDED_RESOLVERS.set(resolver, wrapped)
	ODBL_EXCLUDED_WRAPPERS.add(wrapped)

	return wrapped
}

/**
 * Strips OpenStreetMap lookup providers and excludes ODbL gazetteer rows when `excludeOSMSources` is true.
 * Forces register-only, non-corroborated execution.
 */
export function applyOSMSourceSuppression<
	T extends {
		excludeOSMSources?: boolean
		resolver?: Resolver
		osmDatabases?: unknown
		osmStreetTable?: unknown
		osmInterpolation?: unknown
		osmPOILookup?: unknown
		osmPlaces?: unknown
		sourceOrder?: SourceOrder
		corroborateSources?: boolean
		allowOSMStandardization?: boolean
	},
>(deps: T): T {
	if (deps.excludeOSMSources !== true) return deps

	return {
		...deps,
		...(deps.resolver != null ? { resolver: wrapResolverExcludingOSMSources(deps.resolver) } : {}),
		osmDatabases: undefined,
		osmStreetTable: undefined,
		osmInterpolation: undefined,
		osmPOILookup: undefined,
		osmPlaces: undefined,
		sourceOrder: SOURCE_ORDER.RegistersFirst,
		corroborateSources: false,
		allowOSMStandardization: false,
	}
}

/**
 * Fills each unset switch from {@link GEOCODE_SWITCH_DEFAULTS}, reading `MAILWOMAN_SOURCE_ORDER`
 * and optional `config.sourceOrder` when `deps.sourceOrder` is omitted.
 */
export function geocodeSwitches(
	deps: Partial<GeocodeSwitches>,
	config?: Pick<Partial<GeocodeSwitches>, "sourceOrder">
): GeocodeSwitches {
	const sourceOrder = resolveDefaultSourceOrder({
		explicit: deps.sourceOrder,
		env: $public.MAILWOMAN_SOURCE_ORDER,
		config: config?.sourceOrder,
		fallback: GEOCODE_SWITCH_DEFAULTS.sourceOrder,
	})

	const allowOSMStandardization = deps.allowOSMStandardization ?? GEOCODE_SWITCH_DEFAULTS.allowOSMStandardization

	assertSourceOrderObligationsAccepted(sourceOrder)
	assertOSMStandardizationObligationsAccepted(allowOSMStandardization)

	return {
		diagnoseUnreachable: deps.diagnoseUnreachable ?? GEOCODE_SWITCH_DEFAULTS.diagnoseUnreachable,
		countyDesignatorFallback: deps.countyDesignatorFallback ?? GEOCODE_SWITCH_DEFAULTS.countyDesignatorFallback,
		formerDivisions: deps.formerDivisions ?? GEOCODE_SWITCH_DEFAULTS.formerDivisions,
		scopeCountryRetrieval: deps.scopeCountryRetrieval ?? GEOCODE_SWITCH_DEFAULTS.scopeCountryRetrieval,
		extentAdminWinner: deps.extentAdminWinner ?? GEOCODE_SWITCH_DEFAULTS.extentAdminWinner,
		pairPriorWordPieces: deps.pairPriorWordPieces ?? GEOCODE_SWITCH_DEFAULTS.pairPriorWordPieces,
		pairPriorChildPostcodeStrip:
			deps.pairPriorChildPostcodeStrip ?? GEOCODE_SWITCH_DEFAULTS.pairPriorChildPostcodeStrip,
		outcomeHeadOrdering: deps.outcomeHeadOrdering ?? GEOCODE_SWITCH_DEFAULTS.outcomeHeadOrdering,
		venueWholeNameWithStreetGeneric:
			deps.venueWholeNameWithStreetGeneric ?? GEOCODE_SWITCH_DEFAULTS.venueWholeNameWithStreetGeneric,
		sourceOrder,
		corroborateSources: deps.corroborateSources ?? GEOCODE_SWITCH_DEFAULTS.corroborateSources,
		allowOSMStandardization,
		learnedRanker: deps.learnedRanker ?? GEOCODE_SWITCH_DEFAULTS.learnedRanker,
		neuralSpanRetrieval: deps.neuralSpanRetrieval ?? GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval,
		corruptionHeadRouting: deps.corruptionHeadRouting ?? GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting,
	}
}
