// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

function extentHalfDiagonalM(bbox: unknown): number | null {
	if (!isLatLonBounds(bbox)) return null

	const { minLat, minLon, maxLat, maxLon } = bbox

	return Math.round((haversine(minLat, minLon, maxLat, maxLon) * 1000) / 2)
}

/**
 * Reports whether `child` sits inside `parent`'s resolved extent and has a smaller or absent extent.
 */
export function isContainedByLocality(child: AddressNode, parent: AddressNode): boolean {
	if (child === parent || child.lat == null || child.lon == null) return false

	const parentBox = parent.metadata?.["resolver_bbox"]

	if (!isLatLonBounds(parentBox) || !latLonBoundsContain(parentBox, child.lat, child.lon)) return false

	const childExtent = extentHalfDiagonalM(child.metadata?.["resolver_bbox"])
	const parentExtent = extentHalfDiagonalM(parentBox)

	return childExtent == null || (parentExtent != null && parentExtent > childExtent)
}

/**
 * Orders duplicate resolved `locality` nodes so postcode-consistent and containing parent
 * localities precede postcode-mismatched or geographically contained child localities.
 *
 * Each locality stays within the positions `locality` nodes already occupy.
 */
export function orderDuplicateLocalities(nodes: readonly AddressNode[]): AddressNode[] {
	const positions = nodes.flatMap((node, index) => (node.tag === "locality" && node.lat != null ? [index] : []))

	if (positions.length < 2) return [...nodes]

	const members = positions.map((index) => nodes[index]!)
	const hasConsistent = members.some((node) => node.metadata?.["postcode_city_mismatch"] !== true)

	const postcodeOrdered = hasConsistent
		? [
				...members.filter((node) => node.metadata?.["postcode_city_mismatch"] !== true),
				...members.filter((node) => node.metadata?.["postcode_city_mismatch"] === true),
			]
		: members

	const isContained = (node: AddressNode): boolean =>
		postcodeOrdered.some(
			(other) => other.metadata?.["postcode_city_mismatch"] !== true && isContainedByLocality(node, other)
		)

	const ordered = [
		...postcodeOrdered.filter((node) => !isContained(node)),
		...postcodeOrdered.filter((node) => isContained(node)),
	]

	const reordered = [...nodes]

	positions.forEach((index, i) => {
		reordered[index] = ordered[i]!
	})

	return reordered
}

/**
 * Drops a street-resolved locality string when it matches a child locality contained by the promoted parent.
 */
export function effectiveStreetLocalityOf(
	streetLocality: string | null,
	primaryLocalityNode: AddressNode | undefined,
	allNodes: readonly AddressNode[]
): string | null {
	if (!streetLocality || !primaryLocalityNode) return streetLocality

	const echoesContainedChild = allNodes.some(
		(node) =>
			node.tag === "locality" &&
			node !== primaryLocalityNode &&
			node.value.trim().toLowerCase() === streetLocality.toLowerCase() &&
			isContainedByLocality(node, primaryLocalityNode)
	)

	return echoesContainedChild ? null : streetLocality
}
