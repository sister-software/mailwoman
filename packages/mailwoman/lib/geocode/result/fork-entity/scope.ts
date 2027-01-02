// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Country-scope and country-centroid anchor helpers for the fork-entity and venue probes.
 */

import { collectNodes } from "@mailwoman/core/decoder"
import type { DefaultCountry } from "@mailwoman/core/resolver"
import {
	normalizeLocalityForKey,
	streetKeyVariants,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

/**
 * Normalizes an optional ISO 3166-1 alpha-2 country code for POI query pushdown.
 */
export function normalizeCountryScope(country: string | null | undefined): string | null {
	const trimmed = country?.trim()

	return trimmed ? trimmed.toUpperCase() : null
}

/**
 * Extracts the country code from an explicit country or admin division node in the resolved tree.
 */
export function explicitTreeCountry(roots: readonly AddressNode[]): string | null {
	const countryNode = collectNodes(
		roots,
		(node) => node.tag === "country" && typeof node.metadata?.["resolver_country"] === "string"
	)[0]

	if (countryNode) {
		return normalizeCountryScope(countryNode.metadata!["resolver_country"] as string)
	}

	const divisionNode = collectNodes(
		roots,
		(node) =>
			(node.tag === "region" || node.tag === "subregion") && typeof node.metadata?.["resolver_country"] === "string"
	)[0]

	return divisionNode ? normalizeCountryScope(divisionNode.metadata!["resolver_country"] as string) : null
}

/**
 * Returns the caller-specified country code when the caller explicitly scoped the request.
 */
export function callerScopeCountry(defaultCountry?: DefaultCountry): string | null {
	return defaultCountry?.source === "caller" ? normalizeCountryScope(defaultCountry.country) : null
}

/**
 * Returns the country code when the resolved anchor coordinate belongs solely to a country centroid.
 *
 * A query such as `Castle Geyser, United States` resolves its country node to the national centroid.
 * That centroid can sit thousands of kilometers from the venue.
 *
 * When any finer placed node holds a coordinate, the anchor is local and this returns `null`.
 */
export function countryCentroidAnchor(
	anchor: { lat: number; lon: number },
	roots: readonly AddressNode[],
	fallbackCountry: string | null
): string | null {
	const placedNodes = collectNodes(roots, (node) => node.lat != null && node.lon != null)

	if (!placedNodes.length) return null

	const isCountryNode = (node: AddressNode) =>
		node.tag === "country" || node.metadata?.["resolver_placetype"] === "country"

	if (placedNodes.some((node) => !isCountryNode(node))) return null

	const matchedCountry = placedNodes.find((node) => node.lat === anchor.lat && node.lon === anchor.lon)

	if (!matchedCountry) return null

	const resolvedCode = matchedCountry.metadata?.["resolver_country"]

	return normalizeCountryScope(typeof resolvedCode === "string" ? resolvedCode : fallbackCountry)
}

/**
 * Returns the country code of the resolved anchor node when present, falling back to tree or result country.
 */
export function anchorCountryOf(
	anchor: { lat: number; lon: number },
	roots: readonly AddressNode[],
	fallbackCountry: string | null
): string | null {
	const atAnchor = collectNodes(
		roots,
		(node) =>
			node.lat === anchor.lat && node.lon === anchor.lon && typeof node.metadata?.["resolver_country"] === "string"
	)[0]

	if (atAnchor) {
		return normalizeCountryScope(atAnchor.metadata!["resolver_country"] as string)
	}

	return explicitTreeCountry(roots) ?? normalizeCountryScope(fallbackCountry)
}

/**
 * Runs a bare entity probe scoped to an explicit tree country or caller scope.
 *
 * Explicit tree countries act as a hard filter.
 * Caller scopes prefer an in-country match and fall back to worldwide uniqueness when none exists.
 */
export function probeWithCountryScope<T>(
	explicitCountry: string | null,
	callerCountry: string | null,
	run: (country: string | null) => T | null
): T | null {
	if (explicitCountry) return run(explicitCountry)

	if (callerCountry) {
		const scoped = run(callerCountry)

		if (scoped) return scoped
	}

	return run(null)
}

const LEADING_HOUSE_NUMBER_PATTERN = /^\d+[A-Za-z]?(?:-\d+[A-Za-z]?)?\s+/u

function stripLeadingHouseNumber(value: string): string {
	const trimmed = value.trim()
	const stripped = trimmed.replace(LEADING_HOUSE_NUMBER_PATTERN, "").trim()

	return stripped || trimmed
}

/**
 * Reports whether a POI row's stored `street` string matches a query street.
 *
 * Checks direct normalized equality first, then compares locale-aware `streetKeyVariants`
 * after stripping any leading house number so abbreviated queries (`Little Crk Xing`)
 * match Overture freeform street strings (`1320 Little Creek Crossing`).
 */
export function storedStreetMatchesQuery(
	rowStreet: string,
	queryStreet: string,
	queryStreetKey: string,
	country: string
): boolean {
	if (normalizeLocalityForKey(rowStreet) === queryStreetKey) return true

	const countryLocale = streetLocaleForCountry(country)
	const cleanRow = stripLeadingHouseNumber(rowStreet)
	const cleanQuery = stripLeadingHouseNumber(queryStreet)
	const rowVariants = new Set(streetKeyVariants(cleanRow, streetLocaleForSurface(cleanRow, countryLocale)))
	const queryVariants = streetKeyVariants(cleanQuery, streetLocaleForSurface(cleanQuery, countryLocale))

	return queryVariants.some((variant) => rowVariants.has(variant))
}

/**
 * Reports whether the parsed tree states a country or a resolved admin parent that anchors the country.
 */
export function hasExplicitCountryAnchor(roots: readonly AddressNode[]): boolean {
	return (
		collectNodes(
			roots,
			(node) =>
				(node.tag === "country" && !!node.value.trim()) ||
				((node.tag === "region" || node.tag === "subregion") && typeof node.metadata?.["resolver_country"] === "string")
		).length > 0
	)
}
