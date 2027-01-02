// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isFrenchStreetWord } from "@mailwoman/codex/fr"
import { isStreetDirectionalToken } from "@mailwoman/codex/us"
import { walkNodes } from "@mailwoman/core/decoder"
import { type ResolvedPlace, sprIDFromPlaceID } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import type { LatLonBounds } from "@mailwoman/spatial"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { TextSpliterator } from "spliterator"

import { resolvedExtent } from "#street/block"

const FR_GENEROUS_VOIE_TOKENS: ReadonlySet<string> = new Set(["quartier", "rond"])

/**
 * Unambiguous road designators safe to extract from comma segments or trim trailing locality words against.
 *
 * Dual-use settlement and venue nouns (`park`, `hill`, `cross`, `grove`, `green`,
 * `court`, `square`, `place`, `circle`, `way`, `bridge`, `creek`, `valley`, `heights`,
 * `gardens`, `point`, `plaza`, `mall`, `center`, `centre`) are excluded.
 * City and neighborhood names such as `Overland Park` and `Notting Hill` therefore
 * cannot trigger street-tier recovery.
 */
const UNAMBIGUOUS_ROAD_SUFFIXES: ReadonlySet<string> = new Set([
	"rd",
	"road",
	"st",
	"street",
	"ave",
	"avenue",
	"blvd",
	"boulevard",
	"dr",
	"drive",
	"ln",
	"lane",
	"hwy",
	"highway",
	"pkwy",
	"parkway",
	"fwy",
	"freeway",
	"expy",
	"expressway",
	"marg",
])

/**
 * Minimum token count for trimming a trailing locality after a road suffix:
 * at least one street-name token, one road designator, and one trailing token.
 */
const MIN_TRIMMED_STREET_TOKENS = 3

/**
 * Minimum token count for a standalone thoroughfare segment: at least one
 * street-name token and one road designator.
 */
const MIN_ROAD_SEGMENT_TOKENS = 2

function foldVoieTokens(s: string): string[] {
	return s
		.normalize("NFKD")
		.replaceAll(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replaceAll(/[.,'’]/g, "")
		.replaceAll("-", " ")
		.split(/\s+/)
		.filter((token) => token.length)
}

/**
 * Returns whether `s` starts with a French thoroughfare token.
 */
export function isVoieShaped(s: string): boolean {
	const first = foldVoieTokens(s)[0]

	if (!first) return false

	return isFrenchStreetWord(first) || FR_GENEROUS_VOIE_TOKENS.has(first)
}

/**
 * Returns whether `s` has at least two tokens and ends in an unambiguous road designator.
 */
export function isRoadSuffixShaped(s: string): boolean {
	const tokens = foldVoieTokens(s)

	if (tokens.length < MIN_ROAD_SEGMENT_TOKENS) return false

	return UNAMBIGUOUS_ROAD_SUFFIXES.has(tokens.at(-1)!)
}

/**
 * Matches a comma-separated secondary-unit clause at the end of a street
 * or house-number span (for example `Piso 3B`, `Depto 4`, `Apto 204`, `Bât B App 4`,
 * `Étage 3`, `2º Esq`, `Piano 2`, `Int. 4`, `Wohnung 4`, `m. 12`, or `3 hoog`).
 */
const TRAILING_COMMA_SECONDARY_UNIT_RE =
	/^(?:(?:bâtiment|batiment|bât|bat|app(?:t|artement)?|étage|etage|esc(?:alier|alera)?|porte|piso|depto|departamento|apto|apartamento|piano|int(?:erno|erior)?|scala|wohnung|whg|zimmer|apt|apartment|suite|ste|unit|floor|fl|flat|room|rm|bldg|building)\b\.?(?:\s+[\p{L}\p{N}#./-]+){1,5}|\d+[ºª°]\s*(?:esq|izq|dcha|der|drcha|ext|int)\b\.?(?:\s+[\p{L}\p{N}#./-]+){0,3}|m\.?\s*\d[\p{L}\p{N}-]*|\d+\s+hoog)$/iu

/**
 * Splits a trailing comma-separated secondary-unit clause off a street or house-number span.
 *
 * Returns `null` when the span holds no comma or its trailing segment doesn't
 * match a secondary-unit designator.
 */
export function stripCommaSecondaryUnit(value: string): { base: string; unit: string } | null {
	const comma = value.lastIndexOf(",")

	if (comma <= 0) return null

	const base = value.slice(0, comma).trim()
	const tail = value.slice(comma + 1).trim()

	if (!base || !tail || !TRAILING_COMMA_SECONDARY_UNIT_RE.test(tail)) return null

	return { base, unit: tail }
}

const CO_LOCATED_TWIN_MAX_KM = 5
const POINT_EXTENT_DEGREES = 0.0001

const SETTLEMENT_ANCESTOR_PLACETYPES: ReadonlySet<string> = new Set(["locality", "borough", "municipality"])

const TWIN_PLACE_PLACETYPES: ReadonlySet<string> = new Set([
	"locality",
	"borough",
	"municipality",
	"neighbourhood",
	"macrohood",
	"localadmin",
])

function collectCoLocatedPolygonTwins(node: AddressNode, finePlaceIDs: number[]): LatLonBounds | null {
	if (node.lat == null || node.lon == null || nonZeroExtent(node) !== null) return null

	const alternatives = node.alternatives as readonly ResolvedPlace[] | undefined

	if (!alternatives?.length) return null

	const nodeCountry = (node.metadata?.["resolver_country"] as string | undefined)?.trim().toLowerCase() ?? null
	let inheritedExtent: LatLonBounds | null = null

	for (const alt of alternatives) {
		if (!alt || typeof alt !== "object") continue

		if (!TWIN_PLACE_PLACETYPES.has(alt.placetype)) continue

		if (nodeCountry && alt.country && alt.country.toLowerCase() !== nodeCountry) continue

		const box = alt.bbox

		if (!box || (box.maxLat - box.minLat <= POINT_EXTENT_DEGREES && box.maxLon - box.minLon <= POINT_EXTENT_DEGREES)) {
			continue
		}

		const nearTwin =
			latLonBoundsContain(box, node.lat, node.lon) ||
			haversine(node.lat, node.lon, alt.lat, alt.lon) <= CO_LOCATED_TWIN_MAX_KM

		if (!nearTwin) continue

		const altID = typeof alt.id === "number" ? alt.id : sprIDFromPlaceID(String(alt.id))

		if (altID != null && !finePlaceIDs.includes(altID)) {
			finePlaceIDs.push(altID)
		}

		inheritedExtent ??= box
	}

	return inheritedExtent
}

function collectSettlementAncestorIDs(node: AddressNode, finePlaceIDs: number[]): void {
	const ancestors = node.metadata?.["ancestors"]

	if (!Array.isArray(ancestors)) return

	for (const ancestor of ancestors as Array<{ id?: unknown; placetype?: unknown }>) {
		if (typeof ancestor?.placetype !== "string" || !SETTLEMENT_ANCESTOR_PLACETYPES.has(ancestor.placetype)) continue

		if (typeof ancestor.id === "number" && Number.isSafeInteger(ancestor.id) && !finePlaceIDs.includes(ancestor.id)) {
			finePlaceIDs.push(ancestor.id)
		}
	}
}

/**
 * Splits a comma-merged street span and returns sub-segments of two or more
 * tokens ending in an unambiguous road designator.
 * Single-token fragments such as `Dr` or `W` are skipped.
 */
export function extractCommaRoadSubsegments(street: string): string[] {
	if (!street.includes(",")) return []

	const out: string[] = []

	for (const segment of TextSpliterator.from(street, { delimiter: "," })) {
		const trimmed = segment.trim()

		if (isRoadSuffixShaped(trimmed)) {
			out.push(trimmed)
		}
	}

	return out
}

/**
 * Trims non-directional tokens glued after the last unambiguous road designator in a street span.
 *
 * Directional tails (`Main St NW`) and multi-word street names (`1st Cross Road`) stay intact.
 */
export function trimTrailingLocalityAfterRoadSuffix(street: string): string | null {
	if (street.includes(",")) return null

	const rawTokens = street.trim().split(/\s+/)

	if (rawTokens.length < MIN_TRIMMED_STREET_TOKENS) return null

	for (let i = rawTokens.length - 2; i >= 1; i--) {
		const folded = foldVoieTokens(rawTokens[i]!)[0]

		if (!folded || !UNAMBIGUOUS_ROAD_SUFFIXES.has(folded)) continue

		const trailing = rawTokens.slice(i + 1)

		if (trailing.every((token) => isStreetDirectionalToken(token.replaceAll(".", "")))) {
			return null
		}

		return rawTokens.slice(0, i + 1).join(" ")
	}

	return null
}

function nonZeroExtent(node: AddressNode | null | undefined): LatLonBounds | null {
	const box = resolvedExtent(node)

	if (!box) return null

	return box.maxLat > box.minLat || box.maxLon > box.minLon ? box : null
}

function dependentLocalityAnchorRank(node: AddressNode): number {
	const contained = node.metadata?.["contained_by_parent"] === true
	const hasExtent = nonZeroExtent(node) !== null

	if (contained && hasExtent) return 3

	if (contained) return 2

	if (hasExtent) return 1

	return 0
}

/**
 * A street-name candidate paired with the parsed street node it belongs to, or `null` when injected.
 */
export interface ThoroughfareCandidate {
	street: string
	target: AddressNode | null
}

/**
 * Appends a unique non-empty thoroughfare candidate up to `cap`.
 */
export function pushThoroughfare(
	list: ThoroughfareCandidate[],
	street: string | null,
	target: AddressNode | null,
	cap: number
): void {
	const trimmed = street?.trim()

	if (trimmed && list.length < cap && !list.some((entry) => entry.street === trimmed)) {
		list.push({ street: trimmed, target })
	}
}

/**
 * Appends a unique non-empty string candidate up to `cap`.
 */
export function pushCandidate(list: string[], v: string | null, cap: number): void {
	const t = v?.trim()

	if (t && list.length < cap && !list.includes(t)) {
		list.push(t)
	}
}

/**
 * Appends unresolved subregion values as fallback thoroughfare candidates up to `cap`.
 */
export function collectUnresolvedSubregions(
	roots: readonly AddressNode[],
	thoroughfares: ThoroughfareCandidate[],
	cap: number
): void {
	for (const n of walkNodes(roots)) {
		if (n.tag === "subregion" && n.lat == null && n.value.trim()) {
			pushThoroughfare(thoroughfares, n.value.trim(), null, cap)
		}
	}
}

/**
 * Spatial and administrative scope collected from an address tree for street-centroid lookup.
 */
export interface StreetCentroidTreeScope {
	alreadyResolved: boolean
	streetNodes: AddressNode[]
	postcode: string | null
	adminValues: string[]
	dependentLocalityValues: string[]
	hasNonRoadAdminScope: boolean
	resolvedCountries: string[]
	scopedCountries: string[]
	resolvedPlaceIDs: number[]
	anchorNear: { lat: number; lon: number } | undefined
	anchorExtent: LatLonBounds | null
}

/**
 * Walks an address tree to collect street nodes, place IDs, and the finest spatial anchor for street lookup.
 */
export function collectStreetCentroidScope(roots: readonly AddressNode[]): StreetCentroidTreeScope {
	const streetNodes: AddressNode[] = []
	let postcode: string | null = null
	const adminValues: string[] = []
	const dependentLocalityValues: string[] = []
	let hasNonRoadAdminScope = false
	const resolvedCountries: string[] = []
	const scopedCountries: string[] = []
	const finePlaceIDs: number[] = []
	const regionPlaceIDs: number[] = []
	let postcodeAnchor: AddressNode | null = null
	let dependentLocalityAnchor: AddressNode | null = null
	let localityAnchor: AddressNode | null = null
	let localityTwinExtent: LatLonBounds | null = null
	let regionAnchor: AddressNode | null = null

	for (const n of walkNodes(roots)) {
		if (n.tag === "street") {
			streetNodes.push(n)
		}

		const tier = n.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection" || tier === "street") {
			return {
				alreadyResolved: true,
				streetNodes,
				postcode,
				adminValues,
				dependentLocalityValues,
				hasNonRoadAdminScope,
				resolvedCountries,
				scopedCountries,
				resolvedPlaceIDs: [],
				anchorNear: undefined,
				anchorExtent: null,
			}
		}

		if (!postcode && n.tag === "postcode" && n.value.trim()) {
			postcode = n.value.trim()
			hasNonRoadAdminScope = true
		}

		if ((n.tag === "region" || n.tag === "locality" || n.tag === "dependent_locality") && n.value.trim()) {
			const trimmed = n.value.trim()

			adminValues.push(trimmed)

			if (n.tag === "dependent_locality") {
				dependentLocalityValues.push(trimmed)
			}

			if ((n.lat != null || n.placeID != null) && !isRoadSuffixShaped(trimmed)) {
				hasNonRoadAdminScope = true
			}
		}

		if (n.tag === "dependent_locality" || n.tag === "locality" || n.tag === "region" || n.tag === "postcode") {
			const sprID = sprIDFromPlaceID(n.placeID ?? null)

			if (sprID != null) {
				const targetIDs = n.tag === "region" ? regionPlaceIDs : finePlaceIDs

				if (!targetIDs.includes(sprID)) {
					targetIDs.push(sprID)
				}
			}

			if (n.tag === "dependent_locality" || n.tag === "locality") {
				const twinExtent = collectCoLocatedPolygonTwins(n, finePlaceIDs)

				if (twinExtent && n.tag === "locality") {
					localityTwinExtent ??= twinExtent
				}

				collectSettlementAncestorIDs(n, finePlaceIDs)
			}

			if (n.lat != null && n.lon != null) {
				if (n.tag === "postcode" && !postcodeAnchor) {
					postcodeAnchor = n
				} else if (n.tag === "dependent_locality") {
					if (
						!dependentLocalityAnchor ||
						dependentLocalityAnchorRank(n) > dependentLocalityAnchorRank(dependentLocalityAnchor)
					) {
						dependentLocalityAnchor = n
					}
				} else if (n.tag === "locality" && !localityAnchor) {
					localityAnchor = n
				} else if (n.tag === "region" && !regionAnchor) {
					regionAnchor = n
				}
			}
		}

		const rc = (n.metadata?.["resolver_country"] as string | undefined)?.trim().toLowerCase()

		if (rc && !resolvedCountries.includes(rc)) {
			resolvedCountries.push(rc)
		}

		const scope = (
			(n.metadata?.["postcode_country_scope"] ?? n.metadata?.["explicit_country_scope"]) as string | undefined
		)
			?.trim()
			.toLowerCase()

		if (scope && !scopedCountries.includes(scope)) {
			scopedCountries.push(scope)
		}
	}

	// Exclude state/region IDs when a finer settlement or postcode resolved.
	// A missing street in a small town then cannot match a namesake elsewhere in the state.
	const resolvedPlaceIDs = finePlaceIDs.length ? finePlaceIDs : regionPlaceIDs

	// A point-only postcode centroid can represent a coarse district point outside
	// a resolved neighborhood's extent.
	// When the dependent locality stores a non-zero bounding box that excludes
	// the point-only postcode, anchor on it.
	const postcodeExtent = postcodeAnchor ? nonZeroExtent(postcodeAnchor) : null
	const dependentExtent = dependentLocalityAnchor ? nonZeroExtent(dependentLocalityAnchor) : null

	const postcodeOutsideDependentExtent =
		postcodeAnchor != null &&
		postcodeExtent === null &&
		dependentLocalityAnchor != null &&
		dependentExtent !== null &&
		!latLonBoundsContain(dependentExtent, postcodeAnchor.lat!, postcodeAnchor.lon!)

	// Center disambiguation and polyline snapping on the finest resolved anchor coordinate.
	const finestAnchor = postcodeOutsideDependentExtent
		? dependentLocalityAnchor
		: (postcodeAnchor ?? dependentLocalityAnchor ?? localityAnchor ?? regionAnchor)

	const anchorNear = finestAnchor ? { lat: finestAnchor.lat!, lon: finestAnchor.lon! } : undefined

	// Scope near-fallback searches to the postcode bounding box when a postcode resolved,
	// or to the locality bounding box when no postcode was stated.
	// A point-only postcode leaves `extent` unset so rural postcodes aren't
	// over-constrained to their mailing town's polygon.
	const anchorExtent = postcodeOutsideDependentExtent
		? dependentExtent
		: postcodeAnchor
			? postcodeExtent
			: (dependentExtent ?? resolvedExtent(localityAnchor) ?? localityTwinExtent)

	return {
		alreadyResolved: false,
		streetNodes,
		postcode,
		adminValues,
		dependentLocalityValues,
		hasNonRoadAdminScope,
		resolvedCountries,
		scopedCountries,
		resolvedPlaceIDs,
		anchorNear,
		anchorExtent,
	}
}
