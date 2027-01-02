// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Street-crossing tier for intersection queries (`intersection_a` + `intersection_b`,
 *   paired street nodes, or an ampersand-joined street span).
 *
 *   Reads `StreetCentroidLookup.findCrossings` scoped to resolved place IDs and the
 *   nearest settlement coordinate so unscoped intersections never jump elsewhere.
 */

import { collectNodes, walkNodes } from "@mailwoman/core/decoder"
import { sprIDFromPlaceID, type StreetCentroidLookup, type StreetCrossingHit } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

const STREET_NAME_TAGS = new Set(["street", "street_prefix", "street_prefix_particle", "street_suffix"])

const LOCAL_PLACE_TAGS = ["dependent_locality", "locality"] as const
const LOCAL_NEAR_TAGS = ["dependent_locality", "locality", "postcode", "subregion"] as const
const BROADER_PLACE_TAGS = ["subregion", "region", "postcode"] as const
const ANCHOR_TAG_PRIORITY = ["dependent_locality", "locality", "postcode", "subregion", "region"] as const

/**
 * Two street names extracted from a parsed address tree for crossing lookup,
 * paired with the node that receives the resolved crossing metadata.
 */
export interface ExtractedCrossingPair {
	first: string
	second: string
	target: AddressNode
}

function assembleRoadName(node: AddressNode): string {
	const parts = collectNodes(
		[node],
		(child) => (child === node || STREET_NAME_TAGS.has(child.tag)) && child.value.trim().length > 0
	)

	parts.sort((a, b) => a.start - b.start)

	return parts.map((part) => part.value.trim()).join(" ")
}

function isSubstantiveRoadHalf(value: string): boolean {
	return value.length >= 2 && /\p{L}/u.test(value)
}

function splitAmpersandStreet(value: string): [string, string] | null {
	const parts = value
		.split(/\s*&\s*/u)
		.map((part) => part.trim())
		.filter((part) => part.length > 0)

	if (parts.length !== 2) return null

	const [first, second] = parts as [string, string]

	if (!isSubstantiveRoadHalf(first) || !isSubstantiveRoadHalf(second)) return null

	if (first.toLowerCase() === second.toLowerCase()) return null

	return [first, second]
}

/**
 * Extracts a pair of crossing street names and the node to stamp from a parsed tree.
 *
 * Checks `intersection_a` + `intersection_b` first, then a mixed intersection/street pair,
 * then two distinct `street` nodes, and finally a single ampersand-joined `street` span
 * when the tree has no `house_number` node.
 */
export function extractCrossingPair(roots: readonly AddressNode[]): ExtractedCrossingPair | null {
	let intersectionA: AddressNode | null = null
	let intersectionB: AddressNode | null = null
	let hasHouseNumber = false
	const streetNodes: AddressNode[] = []

	for (const node of walkNodes(roots)) {
		if (node.tag === "intersection_a" && !intersectionA && node.value.trim()) {
			intersectionA = node
		} else if (node.tag === "intersection_b" && !intersectionB && node.value.trim()) {
			intersectionB = node
		} else if (node.tag === "street" && node.value.trim()) {
			streetNodes.push(node)
		} else if (node.tag === "house_number" && node.value.trim()) {
			hasHouseNumber = true
		}
	}

	if (intersectionA && intersectionB) {
		const first = assembleRoadName(intersectionA)
		const second = assembleRoadName(intersectionB)

		if (first && second && first.toLowerCase() !== second.toLowerCase()) {
			return { first, second, target: intersectionA }
		}
	}

	if (hasHouseNumber) return null

	const loneIntersection = intersectionA ?? intersectionB

	if (loneIntersection && streetNodes.length) {
		const first = assembleRoadName(streetNodes[0]!)
		const second = assembleRoadName(loneIntersection)

		if (first && second && first.toLowerCase() !== second.toLowerCase()) {
			return { first, second, target: loneIntersection }
		}
	}

	if (streetNodes.length >= 2) {
		const names = streetNodes.map((node) => ({ node, name: assembleRoadName(node) })).filter((entry) => entry.name)

		if (names.length >= 2) {
			const first = names[0]!
			const second = names.find((entry) => entry.name.toLowerCase() !== first.name.toLowerCase())

			if (second) {
				return { first: first.name, second: second.name, target: first.node }
			}
		}
	}

	if (streetNodes.length === 1) {
		const assembled = assembleRoadName(streetNodes[0]!)
		const split = splitAmpersandStreet(assembled)

		if (split) {
			return { first: split[0], second: split[1], target: streetNodes[0]! }
		}
	}

	return null
}

function placeIDsForTags(roots: readonly AddressNode[], tags: readonly AddressNode["tag"][]): number[] {
	const ids: number[] = []

	for (const tag of tags) {
		for (const node of walkNodes(roots)) {
			if (node.tag !== tag) continue

			const sprID = sprIDFromPlaceID(node.placeID ?? null)

			if (sprID != null && !ids.includes(sprID)) {
				ids.push(sprID)
			}
		}
	}

	return ids
}

function deepestCoordForTags(
	roots: readonly AddressNode[],
	tags: readonly AddressNode["tag"][]
): { lat: number; lon: number } | null {
	for (const tag of tags) {
		for (const node of walkNodes(roots)) {
			if (node.tag === tag && node.lat != null && node.lon != null) {
				return { lat: node.lat, lon: node.lon }
			}
		}
	}

	return null
}

function pickNearestCrossing(
	hits: readonly StreetCrossingHit[],
	anchor: { lat: number; lon: number } | null
): StreetCrossingHit {
	if (!anchor || hits.length <= 1) return hits[0]!

	let best = hits[0]!
	let bestDist = haversine(anchor.lat, anchor.lon, best.lat, best.lon, "meters")

	for (let i = 1; i < hits.length; i++) {
		const candidate = hits[i]!
		const dist = haversine(anchor.lat, anchor.lon, candidate.lat, candidate.lon, "meters")

		if (dist < bestDist) {
			bestDist = dist
			best = candidate
		}
	}

	return best
}

/**
 * Stamps the intersection target node with a crossing coordinate when two streets cross.
 *
 * Bare intersections without a resolved place ID or local anchor stay unplaced.
 */
export function applyStreetCrossing(
	roots: readonly AddressNode[],
	provider: (country: string) => StreetCentroidLookup | null | undefined,
	hints: readonly string[]
): void {
	const resolvedCountries: string[] = []
	const scopedCountries: string[] = []

	for (const node of walkNodes(roots)) {
		const tier = node.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection") {
			return
		}

		const rc = (node.metadata?.["resolver_country"] as string | undefined)?.trim().toLowerCase()

		if (rc && !resolvedCountries.includes(rc)) {
			resolvedCountries.push(rc)
		}

		const scope = (
			(node.metadata?.["postcode_country_scope"] ?? node.metadata?.["explicit_country_scope"]) as string | undefined
		)
			?.trim()
			.toLowerCase()

		if (scope && !scopedCountries.includes(scope)) {
			scopedCountries.push(scope)
		}
	}

	const pair = extractCrossingPair(roots)

	if (!pair) return

	const localPlaceIDs = placeIDsForTags(roots, LOCAL_PLACE_TAGS)
	const broaderPlaceIDs = placeIDsForTags(roots, BROADER_PLACE_TAGS).filter((id) => !localPlaceIDs.includes(id))
	const localNear = deepestCoordForTags(roots, LOCAL_NEAR_TAGS)
	const anchorNear = localNear ?? deepestCoordForTags(roots, ANCHOR_TAG_PRIORITY)

	if (!localPlaceIDs.length && !broaderPlaceIDs.length && !localNear) return

	const countries: string[] = []

	for (const candidate of [...resolvedCountries, ...scopedCountries, ...hints]) {
		const cc = candidate?.trim().toLowerCase()

		if (cc && !countries.includes(cc)) {
			countries.push(cc)
		}
	}

	const lookups = countries
		.map((country) => provider(country))
		.filter((lookup): lookup is StreetCentroidLookup => lookup != null && typeof lookup.findCrossings === "function")

	if (!lookups.length) return

	for (const lookup of lookups) {
		let hits: StreetCrossingHit[] = []

		if (localPlaceIDs.length || localNear) {
			hits = lookup.findCrossings!({
				first: pair.first,
				second: pair.second,
				...(localPlaceIDs.length ? { places: localPlaceIDs } : {}),
				...(localNear ? { near: localNear } : {}),
			})
		}

		if (!hits.length && broaderPlaceIDs.length) {
			hits = lookup.findCrossings!({
				first: pair.first,
				second: pair.second,
				places: broaderPlaceIDs,
			})
		}

		if (!hits.length) continue

		const best = pickNearestCrossing(hits, anchorNear)

		pair.target.metadata = {
			...pair.target.metadata,
			street_crossing: {
				lat: best.lat,
				lon: best.lon,
				source: best.source,
				release: best.release,
				...(best.sourceSnapshotDate ? { source_snapshot_date: best.sourceSnapshotDate } : {}),
				nodes: best.nodes,
			},
			resolution_tier: "intersection",
			uncertainty_m: best.uncertaintyM,
			...(best.matchScope === "near" ? { street_crossing_from_near: true } : {}),
		}

		return
	}
}
