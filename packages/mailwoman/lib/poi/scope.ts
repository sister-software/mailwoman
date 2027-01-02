// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Declarative POI search-scope derivation.
 *
 * Exports the single spatial scope resolver that both executes and reports POI searches so
 * reported scope matches executed scope by construction (#1987).
 */

import type {
	POIIntent,
	POIScopeConstraintSet,
	POISearchScope,
	POISearchScopeDescriptor,
	ScopeMobility,
} from "@mailwoman/core/pipeline"
import { RegionGeometryRole } from "@mailwoman/evidence"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { isLatLonBounds, type LatLonBounds } from "@mailwoman/spatial/bbox"

/**
 * Normalizes a declarative POI scope constraint set so equivalent modifier orderings
 * produce identical constraint objects (scope-modifier permutation invariance).
 *
 * @public
 */
export function normalizeScopeConstraints(input: {
	anchor?: { latitude: number; longitude: number } | null
	containment?: { name?: string | null; country?: string | null; bbox?: LatLonBounds | null } | null
	mobility?: ScopeMobility | null
	categoryIDs?: readonly string[]
}): POIScopeConstraintSet {
	const categoryIDs = [...new Set(input.categoryIDs)].toSorted((left, right) => left.localeCompare(right))

	return {
		anchor: input.anchor ? { latitude: input.anchor.latitude, longitude: input.anchor.longitude } : null,
		containment: input.containment
			? {
					name: input.containment.name ?? null,
					country: input.containment.country ? input.containment.country.toUpperCase() : null,
					bbox: input.containment.bbox ? { ...input.containment.bbox } : null,
				}
			: null,
		mobility: input.mobility ?? null,
		categoryIDs,
	}
}

/**
 * Resolves the exact spatial scope the POI executor probes for `intent`.
 *
 * Exported as the one scope resolver so reported scope matches executed scope by construction.
 *
 * @public
 */
export function resolvePOISearchScope(
	intent: POIIntent,
	options: { mobility?: ScopeMobility | null } = {}
): POISearchScopeDescriptor {
	const center = resolvePOISearchCenter(intent)
	const radiusM = typeof intent.anchor?.radiusM === "number" ? intent.anchor.radiusM : null
	const areaBBox = intent.relation === "in" && radiusM == null ? resolvePOISearchBBox(intent) : null
	const country = areaBBox ? resolvePOIAnchorCountry(intent) : null

	let mode: POISearchScope

	if (intent.subject.kind === "name") {
		mode = "name"
	} else if (intent.subject.kind === "brand") {
		mode = areaBBox ? "bbox" : "brand"
	} else {
		mode = areaBBox ? "bbox" : "radius"
	}

	const containment =
		intent.anchor?.text || areaBBox || country
			? {
					name: intent.anchor?.text ?? null,
					country: country ?? resolvePOIAnchorCountry(intent),
					bbox: areaBBox,
				}
			: null

	return {
		role: RegionGeometryRole.SearchScope,
		mode,
		center,
		bbox: areaBBox,
		radiusM,
		country,
		constraints: normalizeScopeConstraints({
			anchor: center,
			containment,
			mobility: options.mobility ?? null,
			categoryIDs: intent.subject.kind === "category" ? intent.subject.categoryIDs : [],
		}),
	}
}

/**
 * Returns the center of a POI search: the first child of an anchor root with a coordinate,
 * else the first root with one, else the caller's `biasPoint`.
 */
export function resolvePOISearchCenter(intent: POIIntent): { latitude: number; longitude: number } | null {
	const tree = intent.anchor?.tree

	if (tree) {
		const node = deepestGeoNode(tree.roots)

		if (node) return { latitude: node.lat!, longitude: node.lon! }
	}

	return intent.anchor?.biasPoint ?? null
}

/**
 * Returns the uppercase country code of the POI search center, or `null`
 * when neither that node nor the roots contain one.
 */
export function resolvePOIAnchorCountry(intent: POIIntent): string | null {
	const tree = intent.anchor?.tree

	if (!tree) return null

	const node = deepestGeoNode(tree.roots)

	const stamped = [node, ...tree.roots].find(
		(candidate) => typeof candidate?.metadata?.["resolver_country"] === "string"
	)

	const country = stamped?.metadata?.["resolver_country"]

	return typeof country === "string" && country ? country.toUpperCase() : null
}

/**
 * Returns the bounding box of the resolved POI anchor when `resolver_bbox` metadata is attached.
 */
export function resolvePOISearchBBox(intent: POIIntent): LatLonBounds | null {
	const tree = intent.anchor?.tree

	if (!tree) return null

	const node = deepestGeoNode(tree.roots)

	for (const candidate of [node, ...tree.roots]) {
		const bbox = candidate?.metadata?.["resolver_bbox"]

		if (isLatLonBounds(bbox)) return bbox
	}

	return null
}

function deepestGeoNode(roots: AddressNode[]): AddressNode | null {
	for (const root of roots) {
		for (const child of root.children) {
			if (typeof child.lat === "number" && typeof child.lon === "number") return child
		}
	}

	return roots.find((root) => typeof root.lat === "number" && typeof root.lon === "number") ?? null
}
