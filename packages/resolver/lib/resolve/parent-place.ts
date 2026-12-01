// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The caller's parent place: reading it from the backend, and the lineage test a hard parent applies.
 */

import { PLACETYPE_FILTER_GROUPS } from "@mailwoman/codex/labels/placetype-map"
import type { AddressNode } from "@mailwoman/core/decoder"
import {
	type ParentPlaceScope,
	type ResolvedPlace,
	type ResolverBackend,
	ScopeStrength,
} from "@mailwoman/core/resolver"

import { adminContainmentVerdict } from "#admin/containment"
import type { CoordinateOptionalPlace } from "#postcode/prefix"
import type { ResolutionState, ResolvedParentPlace } from "#resolve/passes"

const SUBREGION_QUALIFIER_PLACETYPES: ReadonlySet<string> = new Set([
	...(PLACETYPE_FILTER_GROUPS["county"] ?? ["county", "macrocounty"]),
	...(PLACETYPE_FILTER_GROUPS["locality"] ?? ["locality", "borough", "localadmin"]),
])

/**
 * Applies the country of the caller's parent place: a hard parent's as a caller default
 * country, a soft parent's as the soft scope when no hard scope is set.
 *
 * It throws when a hard parent lies outside the caller's default country.
 */
export function applyParentPlaceCountry(state: ResolutionState): void {
	const parent = state.parentPlace

	if (!parent) return

	const country = parent.place.country!.toUpperCase()

	if (parent.scope.strength === ScopeStrength.Hard) {
		const stated = state.defaultCountry

		if (stated?.source === "caller" && stated.country.toUpperCase() !== country) {
			throw new Error(
				`parent place ${parent.scope.id} (${parent.place.name}) lies in ${country}, outside the default country ${stated.country}`
			)
		}

		state.defaultCountry = { country, source: parent.scope.source }
		state.softCountry = null

		return
	}

	if (!state.defaultCountry) {
		state.softCountry = { country, source: parent.scope.source, strength: ScopeStrength.Soft }
	}
}

/**
 * Passes the caller's parent place as the containment qualifier of a lookup the
 * walk's own parent doesn't qualify, and reports whether it did.
 */
export function applyCallerParentQualifier(
	query: Parameters<ResolverBackend["findPlace"]>[0],
	state: Pick<ResolutionState, "parentPlace">
): boolean {
	if (!state.parentPlace || query.parentQualifierID != null) return false

	query.parentQualifierID = state.parentPlace.scope.id

	return true
}

/**
 * Reads the parent place's record and its ancestors' ids.
 *
 * It throws when the backend can't look a place up by id or read lineage,
 * when the gazetteer holds no place with the id, or when the place has no country,
 * because a scope it can't apply would answer as if the caller had set none.
 */
export function readParentPlace(backend: ResolverBackend, scope: ParentPlaceScope): ResolvedParentPlace {
	if (!backend.place || !backend.ancestors) {
		throw new Error(`parent place ${scope.id}: the resolver backend can't look up a place by id and its lineage`)
	}

	const place = backend.place(scope.id)

	if (!place) throw new Error(`parent place ${scope.id}: the gazetteer holds no place with this id`)

	if (!place.country) throw new Error(`parent place ${scope.id} (${place.name}): the gazetteer records no country`)

	const ancestorIDs = new Set(backend.ancestors(scope.id).map((ancestor) => Number(ancestor.id)))

	return { scope, place, ancestorIDs }
}

/**
 * Whether a candidate agrees with the parent's lineage: it is the parent,
 * lies inside it, or is one of its ancestors.
 *
 * When the lookup's containment qualifier was the parent, a candidate the backend
 * marked contained needs no lineage read.
 */
export function agreesWithParent(
	candidate: Pick<ResolvedPlace, "id" | "containedByQualifier">,
	parent: ResolvedParentPlace,
	ancestors: NonNullable<ResolverBackend["ancestors"]>,
	qualifierIsParent: boolean
): boolean {
	const id = Number(candidate.id)
	const parentID = parent.scope.id

	if (qualifierIsParent && candidate.containedByQualifier === true) return true

	if (id === parentID || parent.ancestorIDs.has(id)) return true

	return ancestors(candidate.id).some((ancestor) => Number(ancestor.id) === parentID)
}

/**
 * Scopes a lookup to its resolved parent and reports whether the parent is a containment qualifier.
 *
 * A parent is a `parentID` region scope.
 * A `dependent_locality` node under the `dependentLocalityContainment` switch passes
 * its parent as `parentQualifierID` instead (#2804).
 *
 * The candidate table's region scope holds region ids, so a locality parent never satisfies it.
 * The containment partition admits the sub-locality rows the locality band excludes.
 */
export function applyParentScope(
	query: Parameters<ResolverBackend["findPlace"]>[0],
	node: AddressNode,
	parentResolved: CoordinateOptionalPlace | null,
	state: ResolutionState
): boolean {
	if (!parentResolved || typeof parentResolved.id !== "number") return false

	if (state.dependentLocalityContainment && node.tag === "dependent_locality") {
		query.parentQualifierID = parentResolved.id

		return true
	}

	query.parentID = parentResolved.id

	return false
}

/**
 * Sets `parentQualifierID` to the resolved subregion parent on a locality lookup.
 *
 * Returns false when a dependent-locality or caller parent already qualifies the query.
 *
 * The candidate table's `region_id` column stores region ids only.
 * A county or localadmin parent misses that scope and needs ancestor containment.
 */
export function applySubregionQualifier(
	query: Parameters<ResolverBackend["findPlace"]>[0],
	node: AddressNode,
	placetype: string,
	parentResolved: CoordinateOptionalPlace | null,
	state: Pick<ResolutionState, "adminContainmentRerank" | "parentPlace">
): boolean {
	if (
		!state.adminContainmentRerank ||
		placetype !== "locality" ||
		node.tag === "dependent_locality" ||
		query.parentQualifierID != null ||
		state.parentPlace != null ||
		!parentResolved ||
		typeof parentResolved.id !== "number" ||
		!SUBREGION_QUALIFIER_PLACETYPES.has(parentResolved.placetype)
	) {
		return false
	}

	query.parentQualifierID = parentResolved.id

	return true
}

/**
 * The pick metadata a containment partition writes: the tri-state verdict when a qualifier was
 * read, and `contained_by_parent` when a dependent locality's pick sits inside its parent.
 *
 * The geocode result's admin ladder reads the second stamp to let the pick answer ahead of the locality.
 */
export function containmentStamps(
	qualifierPartition: boolean,
	parentContainment: boolean,
	ranked: readonly ResolvedPlace[],
	top: ResolvedPlace
): Record<string, unknown> {
	if (!qualifierPartition) return {}

	return {
		admin_containment: adminContainmentVerdict(ranked),
		...(parentContainment && top.containedByQualifier === true ? { contained_by_parent: true } : {}),
	}
}
