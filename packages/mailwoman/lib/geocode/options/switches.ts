// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The on/off settings of a geocode and their defaults.
 *
 *   The module imports only the resolver's own switch defaults, so the geocode command
 *   reads a flag's default from here without loading the geocode pipeline.
 */

import { RESOLVE_SWITCH_DEFAULTS } from "@mailwoman/core/resolver"

import { SOURCE_ORDER, type SourceOrder } from "#geocode/options/source-order"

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
	pairPriorWordPieces: false,
	pairPriorChildPostcodeStrip: false,
	outcomeHeadOrdering: false,
	venueWholeNameWithStreetGeneric: false,
	sourceOrder: SOURCE_ORDER.RegistersFirst,
	corroborateSources: false,
}

/**
 * Fills each unset switch from {@link GEOCODE_SWITCH_DEFAULTS}.
 */
export function geocodeSwitches(deps: Partial<GeocodeSwitches>): GeocodeSwitches {
	return {
		diagnoseUnreachable: deps.diagnoseUnreachable ?? GEOCODE_SWITCH_DEFAULTS.diagnoseUnreachable,
		countyDesignatorFallback: deps.countyDesignatorFallback ?? GEOCODE_SWITCH_DEFAULTS.countyDesignatorFallback,
		formerDivisions: deps.formerDivisions ?? GEOCODE_SWITCH_DEFAULTS.formerDivisions,
		scopeCountryRetrieval: deps.scopeCountryRetrieval ?? GEOCODE_SWITCH_DEFAULTS.scopeCountryRetrieval,
		pairPriorWordPieces: deps.pairPriorWordPieces ?? GEOCODE_SWITCH_DEFAULTS.pairPriorWordPieces,
		pairPriorChildPostcodeStrip:
			deps.pairPriorChildPostcodeStrip ?? GEOCODE_SWITCH_DEFAULTS.pairPriorChildPostcodeStrip,
		outcomeHeadOrdering: deps.outcomeHeadOrdering ?? GEOCODE_SWITCH_DEFAULTS.outcomeHeadOrdering,
		venueWholeNameWithStreetGeneric:
			deps.venueWholeNameWithStreetGeneric ?? GEOCODE_SWITCH_DEFAULTS.venueWholeNameWithStreetGeneric,
		sourceOrder: deps.sourceOrder ?? GEOCODE_SWITCH_DEFAULTS.sourceOrder,
		corroborateSources: deps.corroborateSources ?? GEOCODE_SWITCH_DEFAULTS.corroborateSources,
	}
}
