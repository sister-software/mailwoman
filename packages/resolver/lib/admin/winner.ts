// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Which resolved admin place answers the query: the one ordering whose postcode rung isn't a constant.
 *
 *   `postalcode` is the only placetype whose specificity depends on the resolved hit.
 *   `PLACETYPE_SPECIFICITY` cannot express that split.
 */

import { isShapeExcludedPostcode, walkNodes } from "@mailwoman/core/decoder"
import { PLACETYPE_SPECIFICITY } from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import { areaPostcodeLeadsLocality, isUnitGradePostcodeHit } from "@mailwoman/postcode/systems"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

import { readExtentWinner } from "#extent-winner"

/**
 * The admin fallback order when the postcode leads, with the JP rungs beside their
 * Latin counterparts and `municipality` above `district`.
 */
export const ADMIN_LADDER_POSTCODE_FIRST: ReadonlyArray<string> = [
	"postcode",
	"locality",
	"municipality",
	"dependent_locality",
	"district",
	"subregion",
	"region",
	"prefecture",
	"country",
]

/**
 * The admin fallback order everywhere else: the locality tiers lead
 * and the postcode sits between them and `region`.
 */
export const ADMIN_LADDER_LOCALITY_FIRST: ReadonlyArray<string> = [
	"locality",
	"municipality",
	"dependent_locality",
	"district",
	"postcode",
	"subregion",
	"region",
	"prefecture",
	"country",
]

/**
 * The ladder with `dependent_locality` moved ahead of `locality`, for a tree whose
 * dependent locality the resolver placed inside its parent (#2804).
 *
 * The postcode rung keeps its place, so a unit-grade postcode still answers first.
 * A ladder without both rungs is returned as it is.
 */
export function ladderWithContainedDependentLocality(ladder: ReadonlyArray<string>): ReadonlyArray<string> {
	const dependent = ladder.indexOf("dependent_locality")
	const locality = ladder.indexOf("locality")

	if (dependent === -1 || locality === -1 || dependent < locality) return ladder

	const moved = ladder.filter((rung) => rung !== "dependent_locality")

	moved.splice(moved.indexOf("locality"), 0, "dependent_locality")

	return moved
}

/**
 * The resolved postcode a ladder decision reads.
 *
 * It contains the parsed span and the resolver hit.
 * It also contains the country where the resolver placed the postcode.
 */
export interface ResolvedPostcodeHit {
	value: string
	resolverName: string | null
	/**
	 * ISO-3166 alpha-2 code where the resolver placed the postcode.
	 *
	 * The code is independent of the caller's requested scope.
	 * It is absent when the postcode didn't resolve to a country.
	 * The ladder then defaults to locality-first.
	 */
	country?: string | null
}

/**
 * Pick the admin fallback order for one resolved tree: postcode-first when the code is
 * unit-grade or the address system's area-grade codes are finer than its localities.
 */
export function adminLadderFor(postcode: ResolvedPostcodeHit | null): ReadonlyArray<string> {
	if (!postcode) return ADMIN_LADDER_LOCALITY_FIRST

	const leads =
		isUnitGradePostcodeHit(postcode.value, postcode.resolverName, postcode.country ?? null) ||
		areaPostcodeLeadsLocality(postcode.country ?? null)

	return leads ? ADMIN_LADDER_POSTCODE_FIRST : ADMIN_LADDER_LOCALITY_FIRST
}

/**
 * Returns the first resolved postcode node in `roots` whose hit is an exact unit-grade
 * postcode with a non-zero coordinate, or `null` when none is present.
 *
 * A unit-grade postcode (GB unit, NL PC6, CA urban LDU, IE Eircode, or SG six-digit building code)
 * locates a building or delivery walk more tightly than a street midpoint.
 */
export function resolvedUnitPostcodeNode(roots: readonly AddressNode[]): AddressNode | null {
	for (const node of walkNodes(roots)) {
		if (
			node.tag !== "postcode" ||
			isShapeExcludedPostcode(node) ||
			typeof node.lat !== "number" ||
			typeof node.lon !== "number" ||
			(node.lat === 0 && node.lon === 0)
		) {
			continue
		}

		const resolverName = typeof node.metadata?.["resolver_name"] === "string" ? node.metadata["resolver_name"] : null
		const country = typeof node.metadata?.["resolver_country"] === "string" ? node.metadata["resolver_country"] : null

		if (isUnitGradePostcodeHit(node.value, resolverName, country)) {
			return node
		}
	}

	return null
}

/**
 * The ladder for a flat list of resolved nodes.
 *
 * It reads `country` from the resolver's placement rather than a caller's requested scope.
 * An `extent_winner` stamp on a resolved `postcode` or `locality` overrides the ladder.
 */
export function adminLadderForNodes(nodes: readonly AddressNode[]): ReadonlyArray<string> {
	for (const node of nodes) {
		if (node.lat == null || node.lon == null) continue

		const extentWinner = readExtentWinner(node)

		if (extentWinner?.chosenTier === "postcode" && node.tag === "postcode") {
			return ADMIN_LADDER_POSTCODE_FIRST
		}

		if (extentWinner?.chosenTier === "locality" && node.tag === "locality") {
			return ADMIN_LADDER_LOCALITY_FIRST
		}
	}

	const node = nodes.find((n) => n.tag === "postcode" && n.lat != null && n.lon != null)

	if (!node) return ADMIN_LADDER_LOCALITY_FIRST

	const country = node.metadata?.["resolver_country"]

	return adminLadderFor({
		value: node.value,
		resolverName: (node.metadata?.["resolver_name"] as string | undefined) ?? null,
		...(typeof country === "string" ? { country } : {}),
	})
}

/**
 * Deliberately non-integer position for an area-grade postcode on `PLACETYPE_SPECIFICITY`:
 * below the whole locality tier and above `county` (2).
 */
export const AREA_GRADE_POSTALCODE_SPECIFICITY = 2.5

/**
 * A resolved place, as much of it as an ordering decision reads.
 */
export interface ResolvedSpecificityInput {
	placetype: string
	/**
	 * ISO-3166 alpha-2 the resolver placed this candidate in, read only for a `postalcode`.
	 */
	country?: string | null
	/**
	 * The parsed span.
	 * Absent for a non-postcode candidate.
	 */
	value?: string
	/**
	 * The resolver's own hit name, as recorded in `resolver_name` metadata.
	 */
	resolverName?: string
}

/**
 * Rank a resolved place for "whose coordinate answers the query": `PLACETYPE_SPECIFICITY`,
 * except that a `postalcode` is ranked by its hit and an unranked placetype returns `-Infinity`.
 */
export function resolvedSpecificity(candidate: ResolvedSpecificityInput): number {
	if (candidate.placetype !== "postalcode") {
		return PLACETYPE_SPECIFICITY[candidate.placetype] ?? Number.NEGATIVE_INFINITY
	}

	const leads =
		isUnitGradePostcodeHit(candidate.value ?? "", candidate.resolverName ?? null, candidate.country ?? null) ||
		areaPostcodeLeadsLocality(candidate.country ?? null)

	return leads ? (PLACETYPE_SPECIFICITY["postalcode"] ?? Number.NEGATIVE_INFINITY) : AREA_GRADE_POSTALCODE_SPECIFICITY
}

/**
 * The best of a resolved set under {@link resolvedSpecificity}, or `null` when the set is empty.
 *
 * Ties keep the first.
 * `toInput` is explicit because each consumer formats the resolver's hit differently.
 */
export function mostSpecificResolved<T>(
	candidates: readonly T[],
	toInput: (candidate: T) => ResolvedSpecificityInput
): T | null {
	let best: T | null = null
	let bestRank = Number.NEGATIVE_INFINITY

	for (const candidate of candidates) {
		const rank = resolvedSpecificity(toInput(candidate))

		if (best === null || rank > bestRank) {
			best = candidate
			bestRank = rank
		}
	}

	return best
}
