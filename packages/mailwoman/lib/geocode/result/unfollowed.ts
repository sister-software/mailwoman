// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ResolutionTier } from "@mailwoman/annotations/geo"
import { walkNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import type { MatchedKey, UnfollowedComponent } from "@mailwoman/core/geocode"
import { POSTCODE_MATCH_KINDS, type PostcodeMatchKind } from "@mailwoman/core/resolver"

function isPostcodeMatchKind(value: unknown): value is PostcodeMatchKind {
	return typeof value === "string" && (POSTCODE_MATCH_KINDS as readonly string[]).includes(value)
}

function unfollowedNodeComponents(
	allNodes: readonly AddressNode[],
	excludedPlaceIDs: ReadonlySet<string>
): UnfollowedComponent[] {
	const unfollowed: UnfollowedComponent[] = []
	const eligibleNodes = allNodes.filter((node) => node.placeID == null || !excludedPlaceIDs.has(node.placeID))

	const refusedKm = eligibleNodes
		.map((node) => node.metadata?.["postcode_move_refused_km"])
		.find((km) => typeof km === "number")

	const revertedKm = eligibleNodes
		.map((node) => node.metadata?.["postcode_move_reverted_km"])
		.find((km) => typeof km === "number")

	const postcode = allNodes.find((node) => node.tag === "postcode")

	if (typeof refusedKm === "number" && postcode) {
		unfollowed.push({ tag: "postcode", value: postcode.value, reason: "postcode_move_refused", distance_km: refusedKm })
	} else if (typeof revertedKm === "number" && postcode) {
		unfollowed.push({ tag: "postcode", value: postcode.value, reason: "postcode_unfollowed", distance_km: revertedKm })
	}

	for (const node of eligibleNodes) {
		const outsideKm = node.metadata?.["rooftop_outside_locality_km"]

		if (typeof outsideKm === "number") {
			unfollowed.push({ tag: node.tag, value: node.value, reason: "rooftop_outside_locality", distance_km: outsideKm })
		}
	}

	return unfollowed
}

function unfollowedKeyMatches(
	tier: ResolutionTier,
	matchedKey: MatchedKey | null,
	allNodes: readonly AddressNode[],
	street: string | null
): UnfollowedComponent[] {
	const items: UnfollowedComponent[] = []

	if (tier === "address_point" && matchedKey?.numberMatch === "base") {
		const matchedHouseNumber =
			allNodes.find((n) => n.tag === "house_number" && n.metadata?.["resolution_tier"] === "address_point") ??
			allNodes.find((n) => n.tag === "house_number")

		const value = matchedHouseNumber?.value.trim()

		if (value) {
			items.push({ tag: "house_number", value, reason: "house_number_base_fallback" })
		}
	}

	if ((tier === "address_point" || tier === "interpolated" || tier === "street") && street) {
		if (matchedKey?.streetMatch === "directional-relaxed") {
			items.push({ tag: "street", value: street, reason: "street_directional_relaxed" })
		} else if (matchedKey?.streetMatch === "bare-core") {
			items.push({ tag: "street", value: street, reason: "street_bare_core" })
		} else if (matchedKey?.streetMatch === "fuzzy-edit1") {
			items.push({ tag: "street", value: street, reason: "street_fuzzy_edit1" })
		}
	}

	return items
}

function unfollowedAddressTierScope(
	tier: ResolutionTier,
	addressTierNode: AddressNode | undefined,
	postcode: string | null,
	locality: string | null,
	existing: readonly UnfollowedComponent[]
): UnfollowedComponent[] {
	const items: UnfollowedComponent[] = []
	const hasPostcodeUnfollowed = existing.some((entry) => entry.tag === "postcode")
	const hasLocalityUnfollowed = existing.some((entry) => entry.tag === "locality")

	if (tier === "address_point") {
		const ap = addressTierNode?.metadata?.["address_point"] as
			| {
					postcode_match?: unknown
					neighbor_suburb?: unknown
					neighbor_suburb_distance_km?: unknown
			  }
			| undefined

		if (postcode && !hasPostcodeUnfollowed && isPostcodeMatchKind(ap?.postcode_match)) {
			if (ap.postcode_match === "edit1") {
				items.push({ tag: "postcode", value: postcode, reason: "postcode_edit1_recovered" })
			} else if (ap.postcode_match === "unfollowed") {
				items.push({ tag: "postcode", value: postcode, reason: "postcode_unfollowed" })
			}
		}

		if (locality && !hasLocalityUnfollowed && ap?.neighbor_suburb === true) {
			const distanceKm =
				typeof ap.neighbor_suburb_distance_km === "number"
					? Math.round(ap.neighbor_suburb_distance_km * 1000) / 1000
					: undefined

			items.push({
				tag: "locality",
				value: locality,
				reason: "locality_neighbor_suburb",
				...(distanceKm != null ? { distance_km: distanceKm } : {}),
			})
		}
	} else if (tier === "street") {
		const sc = addressTierNode?.metadata?.["street_centroid"] as { postcode_unfollowed?: unknown } | undefined

		if (postcode && !hasPostcodeUnfollowed && sc?.postcode_unfollowed === true) {
			items.push({ tag: "postcode", value: postcode, reason: "postcode_unfollowed" })
		}
	}

	return items
}

/**
 * Collects every parsed component ignored or relaxed by the geocoder's chosen coordinate.
 */
export function collectUnfollowedComponents(params: {
	tree: AddressTree
	allNodes: readonly AddressNode[]
	excludedPlaceIDs: ReadonlySet<string>
	tier: ResolutionTier
	matchedKey: MatchedKey | null
	addressTierNode: AddressNode | undefined
	street: string | null
	postcode: string | null
	locality: string | null
}): UnfollowedComponent[] {
	const statedPostcode =
		params.postcode ?? [...walkNodes(params.tree.roots)].find((n) => n.tag === "postcode")?.value?.trim() ?? null

	const baseUnfollowed = [
		...unfollowedNodeComponents(params.allNodes, params.excludedPlaceIDs),
		...unfollowedKeyMatches(params.tier, params.matchedKey, params.allNodes, params.street),
	]

	return [
		...baseUnfollowed,
		...unfollowedAddressTierScope(params.tier, params.addressTierNode, statedPostcode, params.locality, baseUnfollowed),
	]
}
