// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { DefaultCountry, ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

import { filterQuery } from "#outcome/fetch"
import { applyCallerParentQualifier, applyParentScope, applySubregionQualifier } from "#resolve/parent-place"
import { lookupLimitFor, type ResolutionState } from "#resolve/passes"

/**
 * The default country a lookup filters by, or undefined when none applies.
 *
 * `country` lookups ignore an inferred scope.
 */
function scopedCountryFor(placetype: string, scope: DefaultCountry | null): string | undefined {
	if (!scope || (placetype === "country" && scope.source === "inferred")) return undefined

	return scope.country
}

/**
 * Reports whether the caller chose the default country scope.
 */
export function isCallerScope(scope: DefaultCountry | null): boolean {
	return scope?.source === "caller"
}

/**
 * Builds the backend `findPlace` query and scoping flags for one tree node.
 */
export function buildLookupQuery(
	node: AddressNode,
	placetype: string,
	parentResolved: ResolvedPlace | null,
	state: ResolutionState
): {
	query: Parameters<ResolverBackend["findPlace"]>[0]
	parentContainment: boolean
	callerParentQualifies: boolean
	subregionQualifies: boolean
	containmentEligible: boolean
	defaultCountryForLookup: string | undefined
	outcomeSpan: NonNullable<ResolutionState["outcome"]> | null
} {
	const query: Parameters<ResolverBackend["findPlace"]>[0] = {
		text: node.value,
		placetype,
		limit: lookupLimitFor(node, placetype, state),
	}

	// Optional proximity bias reorders candidates without changing the candidate set.
	if (state.bias && state.bias.length) {
		query.bias = state.bias
	}

	const parentContainment = applyParentScope(query, node, parentResolved)
	const callerParentQualifies = applyCallerParentQualifier(query, state)

	// Country scope precedence: parent -> default -> node hint -> hard country.
	const countryHint = node.metadata?.["country_hint"]

	// Do not apply inferred default-country filtering to country lookups.
	const defaultCountryForLookup =
		placetype === "country" && state.overseasTerritoryScope != null
			? state.overseasTerritoryScope.sovereign
			: scopedCountryFor(placetype, state.defaultCountry)

	const country =
		parentResolved?.country ??
		defaultCountryForLookup ??
		(typeof countryHint === "string" ? countryHint : null) ??
		state.hardCountry

	if (country) {
		query.country = country
	}

	// Optional fuzzy-country hint for typo-fuzzy backend logic.
	if (state.fuzzyCountryScope) {
		query.fuzzyCountry = state.fuzzyCountryScope
	}

	// Optional containment rerank for locality using a resolved subregion or region qualifier.
	const subregionQualifies = applySubregionQualifier(query, node, placetype, parentResolved, state)

	const containmentEligible =
		placetype === "locality" &&
		state.regionQualifier != null &&
		!isCallerScope(state.defaultCountry) &&
		// The caller's parent outranks the parsed region.
		!state.parentPlace

	if (containmentEligible) {
		query.regionQualifier = state.regionQualifier!
	}

	// Optional locality postcode hint.
	if (placetype === "locality" && state.postcode) {
		query.postcode = state.postcode
	}

	// The filter is a predicate of each fetch of the span outcome ordering applies to.
	const outcomeSpan = state.outcome?.target === node ? state.outcome : null

	if (outcomeSpan) {
		query.outcome = filterQuery(outcomeSpan.request)
	}

	return {
		query,
		parentContainment,
		callerParentQualifies,
		subregionQualifies,
		containmentEligible,
		defaultCountryForLookup,
		outcomeSpan,
	}
}
