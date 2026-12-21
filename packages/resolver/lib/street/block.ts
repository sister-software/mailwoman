// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { collectNodes, walkNodes, type AddressNode } from "@mailwoman/core/decoder"
import { type AddressPointLookup, sprIDFromPlaceID } from "@mailwoman/core/resolver"
import type { LatLonBounds } from "@mailwoman/spatial"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

const CJK_SCRIPT_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const LOCALITY_BBOX_RADIUS_DEG = 0.25

/**
 * Reads the resolved place's own extent from `resolver_bbox`, which `decorateNode`
 * writes only for an extent with area.
 */
export function resolvedExtent(node: AddressNode | null | undefined): LatLonBounds | null {
	const box = node?.metadata?.["resolver_bbox"]

	return isLatLonBounds(box) ? box : null
}

/**
 * Geographic scope fields extracted from an address tree for an address-point lookup.
 */
export interface AddressPointScope {
	localityNode: AddressNode | null
	locality: string | undefined
	postcode: string | undefined
	region: string | undefined
	subregion: string | undefined
	localities: string[]
	placeIDs: number[]
	near: { lat: number; lon: number } | null
	extent: LatLonBounds | null
	bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
}

/**
 * Returns the first node with `tag` whose trimmed value is non-empty, or `null`.
 */
export function firstNonEmptyOfTag(roots: readonly AddressNode[], tag: AddressNode["tag"]): AddressNode | null {
	for (const node of walkNodes(roots)) {
		if (node.tag === tag && node.value.trim()) return node
	}

	return null
}

/**
 * Returns the first node with `tag` whose trimmed value is non-empty
 * and that resolved to coordinates, or `null`.
 */
function firstResolvedOfTag(roots: readonly AddressNode[], tag: AddressNode["tag"]): AddressNode | null {
	for (const node of walkNodes(roots)) {
		if (node.tag === tag && node.value.trim() && node.lat != null && node.lon != null) return node
	}

	return null
}

/**
 * Collects locality, postcode, administrative hierarchy, and bounding-box scope
 * from a parsed tree for {@link applyAddressPoint}.
 */
export function collectAddressPointScope(roots: readonly AddressNode[], isBlockAddress: boolean): AddressPointScope {
	const localityNode = firstNonEmptyOfTag(roots, "locality")
	const baseSpatialNode = localityNode ?? (isBlockAddress ? firstNonEmptyOfTag(roots, "municipality") : null)

	const spatialLocalityNode =
		baseSpatialNode?.lat != null && baseSpatialNode.lon != null
			? baseSpatialNode
			: (firstResolvedOfTag(roots, "dependent_locality") ?? baseSpatialNode)

	const locality = localityNode?.value.trim()
	const postcode = firstNonEmptyOfTag(roots, "postcode")?.value.trim()

	const region =
		firstNonEmptyOfTag(roots, "region")?.value.trim() ?? firstNonEmptyOfTag(roots, "prefecture")?.value.trim()

	const subregion =
		firstNonEmptyOfTag(roots, "subregion")?.value.trim() ?? firstNonEmptyOfTag(roots, "municipality")?.value.trim()

	const localities: string[] = []
	const seenLocalities = new Set<string>()
	const dependentLocalities: string[] = []
	const placeIDs: number[] = []
	const seenPlaceIDs = new Set<number>()
	let near: { lat: number; lon: number } | null = null

	const scopeTags = isBlockAddress
		? (["dependent_locality", "locality", "municipality"] as const)
		: (["dependent_locality", "locality"] as const)

	for (const tag of scopeTags) {
		for (const node of walkNodes(roots)) {
			if (node.tag !== tag) continue

			const value = node.value.trim()

			if (tag !== "municipality" && value) {
				const valueKey = value.toLowerCase()

				if (!seenLocalities.has(valueKey)) {
					seenLocalities.add(valueKey)
					localities.push(value)

					if (tag === "dependent_locality") {
						dependentLocalities.push(value)
					}
				}

				const resolvedName =
					typeof node.metadata?.["resolver_name"] === "string" ? node.metadata["resolver_name"].trim() : ""

				if (resolvedName) {
					const resolvedKey = resolvedName.toLowerCase()

					if (!seenLocalities.has(resolvedKey)) {
						seenLocalities.add(resolvedKey)
						localities.push(resolvedName)
					}
				}
			}

			const placeID = sprIDFromPlaceID(node.placeID ?? null)

			if (placeID != null && !seenPlaceIDs.has(placeID)) {
				seenPlaceIDs.add(placeID)
				placeIDs.push(placeID)
			}

			if (!near && node.lat != null && node.lon != null) {
				near = { lat: node.lat, lon: node.lon }
			}
		}
	}

	// Registers built from `addr:city` can join sub-locality and city (`Bhara Kahu, Islamabad`).
	// Append the joined form after individual names.
	if (locality && dependentLocalities.length) {
		for (const dependent of dependentLocalities) {
			if (dependent.toLowerCase() === locality.toLowerCase()) continue

			const combined = `${dependent} ${locality}`

			if (!seenLocalities.has(combined)) {
				seenLocalities.add(combined)
				localities.push(combined)
			}
		}
	}

	if (spatialLocalityNode?.lat != null && spatialLocalityNode.lon != null) {
		near = { lat: spatialLocalityNode.lat, lon: spatialLocalityNode.lon }
	}

	const extent = resolvedExtent(spatialLocalityNode)
	let bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null = null

	// A row stating no locality or postcode matches on its street and number,
	// and the box keeps it in the stated place.
	// The box is the town's own extent where the gazetteer holds one, because `W 1st St`
	// repeats in the next town inside any fixed radius.
	// A stated postcode adds the radius to it, because a rural ZIP Code's mailing town covers
	// addresses far outside that town's own extent, and a row stating another postcode stays refused.
	// The separate `extent` field keeps blank-scope rows inside the locality's own bounds.
	if (spatialLocalityNode?.lat != null && spatialLocalityNode.lon != null) {
		const radius = {
			minLat: spatialLocalityNode.lat - LOCALITY_BBOX_RADIUS_DEG,
			maxLat: spatialLocalityNode.lat + LOCALITY_BBOX_RADIUS_DEG,
			minLon: spatialLocalityNode.lon - LOCALITY_BBOX_RADIUS_DEG,
			maxLon: spatialLocalityNode.lon + LOCALITY_BBOX_RADIUS_DEG,
		}

		bbox =
			extent && postcode
				? {
						minLat: Math.min(extent.minLat, radius.minLat),
						maxLat: Math.max(extent.maxLat, radius.maxLat),
						minLon: Math.min(extent.minLon, radius.minLon),
						maxLon: Math.max(extent.maxLon, radius.maxLon),
					}
				: (extent ?? radius)
	}

	return { localityNode, locality, postcode, region, subregion, localities, placeIDs, near, extent, bbox }
}

function pairGap(anchor: AddressNode, houseNumber: AddressNode): number {
	if (houseNumber.end <= anchor.start) return anchor.start - houseNumber.end

	return houseNumber.start - anchor.end + 1
}

/**
 * Joins a block-addressed `district` node with its associated `block` nodes in document order.
 *
 * Han and kana spans concatenate without spaces (`鴉根町` + `二丁目` → `鴉根町二丁目`),
 * matching how Japanese registers key `oaza + chōme` in `street_norm`.
 * Latin spans stay space-joined.
 */
function assembleBlockAddressSurface(anchor: AddressNode, blocks: readonly AddressNode[]): string {
	const parts = [anchor, ...blocks].filter((node) => node.value.trim().length > 0)

	parts.sort((a, b) => a.start - b.start)

	const values = parts.map((node) => node.value.trim())

	if (values.length <= 1) return values[0] ?? ""

	return values.some((value) => CJK_SCRIPT_CHAR.test(value)) ? values.join("") : values.join(" ")
}

function blocksForDistrict(
	district: AddressNode,
	allBlocks: readonly AddressNode[],
	districtCount: number
): AddressNode[] {
	const nested = collectNodes([district], (node) => node.tag === "block" && node.value.trim().length > 0)

	if (nested.length) return nested

	return districtCount === 1 ? [...allBlocks] : []
}

/**
 * Returns `(anchor, surface, houseNumber)` pairs for block-addressed trees that have no `street` node.
 *
 * Pairs `district` (with optional `block`), lone `block`, or `dependent_locality` under a block
 * hierarchy (`prefecture`, `municipality`, or `block`) with `house_number`, ordered by span proximity.
 */
export function blockAddressNumberPairs(
	roots: readonly AddressNode[]
): Array<{ anchor: AddressNode; surface: string; houseNumber: AddressNode }> {
	const districts: AddressNode[] = []
	const blocks: AddressNode[] = []
	const numbers: AddressNode[] = []
	const dependentLocalities: AddressNode[] = []
	let hasBlockHierarchy = false

	for (const node of walkNodes(roots)) {
		if (node.tag === "street") return []

		if (node.tag === "prefecture" || node.tag === "municipality" || node.tag === "sub_block") {
			hasBlockHierarchy = true
		}

		if (!node.value.trim()) continue

		if (node.tag === "district") {
			hasBlockHierarchy = true
			districts.push(node)
		} else if (node.tag === "block") {
			hasBlockHierarchy = true
			blocks.push(node)
		} else if (node.tag === "house_number") {
			numbers.push(node)
		} else if (node.tag === "dependent_locality") {
			dependentLocalities.push(node)
		}
	}

	if (!numbers.length) return []

	const anchors: Array<{ anchor: AddressNode; surface: string }> = districts.length
		? districts.map((district) => ({
				anchor: district,
				surface: assembleBlockAddressSurface(district, blocksForDistrict(district, blocks, districts.length)),
			}))
		: blocks.length
			? blocks.map((block) => ({ anchor: block, surface: block.value.trim() }))
			: hasBlockHierarchy
				? dependentLocalities.map((node) => ({ anchor: node, surface: node.value.trim() }))
				: []

	if (!anchors.length) return []

	const pairs = anchors.flatMap(({ anchor, surface }) =>
		numbers.map((houseNumber) => ({ anchor, surface, houseNumber }))
	)

	return pairs.toSorted((a, b) => pairGap(a.anchor, a.houseNumber) - pairGap(b.anchor, b.houseNumber))
}

/**
 * Returns the block-address node and surface for a streetless tree without a house number.
 *
 * Accepts a `district` with `block`, or an unresolved or uncontained `district`.
 * Also accepts an unresolved `locality` under `prefecture` and `municipality`,
 * or under `region` and `subregion` when `allowRegionSubregionLocality` is set.
 */
export function blockAddressCentroidTarget(
	roots: readonly AddressNode[],
	opts?: { allowRegionSubregionLocality?: boolean }
): { anchor: AddressNode; surface: string } | null {
	const districts: AddressNode[] = []
	const blocks: AddressNode[] = []
	let prefecture: AddressNode | null = null
	let municipality: AddressNode | null = null
	let region: AddressNode | null = null
	let subregion: AddressNode | null = null
	let locality: AddressNode | null = null

	for (const node of walkNodes(roots)) {
		if (node.tag === "street") return null

		if (!node.value.trim()) continue

		if (node.tag === "district") {
			districts.push(node)
		} else if (node.tag === "block") {
			blocks.push(node)
		} else if (node.tag === "prefecture" && !prefecture) {
			prefecture = node
		} else if (node.tag === "municipality" && !municipality) {
			municipality = node
		} else if (node.tag === "region" && !region) {
			region = node
		} else if (node.tag === "subregion" && !subregion) {
			subregion = node
		} else if (node.tag === "locality" && !locality) {
			locality = node
		}
	}

	const firstDistrict = districts[0]

	if (firstDistrict) {
		const matchingBlocks = blocksForDistrict(firstDistrict, blocks, districts.length)
		const hasBlock = matchingBlocks.length > 0
		const resolved = firstDistrict.placeID != null || firstDistrict.lat != null

		if (resolved && !hasBlock) {
			const muniBox = resolvedExtent(municipality)

			const containedInMunicipality =
				firstDistrict.metadata?.["contained_by_parent"] === true ||
				(muniBox != null &&
					firstDistrict.lat != null &&
					firstDistrict.lon != null &&
					latLonBoundsContain(muniBox, firstDistrict.lat, firstDistrict.lon))

			if (containedInMunicipality || municipality == null) return null
		}

		return {
			anchor: firstDistrict,
			surface: assembleBlockAddressSurface(firstDistrict, matchingBlocks),
		}
	}

	if (locality && locality.placeID == null && locality.lat == null) {
		const hasPrefectureMunicipality = prefecture != null && municipality != null
		const hasRegionSubregion = opts?.allowRegionSubregionLocality === true && region != null && subregion != null

		if (hasPrefectureMunicipality || hasRegionSubregion) {
			return { anchor: locality, surface: locality.value.trim() }
		}
	}

	return null
}

/**
 * Formats an address-point lookup hit into the metadata record stored on the resolved street node.
 */
export function addressPointMetadataOf(
	hit: NonNullable<Awaited<ReturnType<AddressPointLookup["find"]>>>,
	isBlockAddress: boolean,
	includePositions = false
) {
	const positions = includePositions
		? hit.candidates?.length
			? hit.candidates.map((candidate) => ({
					lat: candidate.lat,
					lon: candidate.lon,
					placement: candidate.placementClass ?? null,
					rawPlacement: candidate.placement ?? null,
					source: candidate.source,
					authority: candidate.authority ?? null,
					unit: candidate.unit ?? null,
					distanceM: candidate.distanceM,
					chosen: candidate.chosen,
				}))
			: [
					{
						lat: hit.lat,
						lon: hit.lon,
						placement: hit.placement ?? null,
						rawPlacement: hit.rawPlacement ?? null,
						source: hit.source,
						authority: null,
						unit: null,
						distanceM: null,
						chosen: true,
					},
				]
		: undefined

	return {
		lat: hit.lat,
		lon: hit.lon,
		source: hit.source,
		release: hit.release,
		...(hit.sourceSnapshotDate ? { source_snapshot_date: hit.sourceSnapshotDate } : {}),
		locality_norm: hit.localityNorm || null,
		postcode: hit.postcode || null,
		...(hit.placement ? { placement: hit.placement } : {}),
		...(isBlockAddress ? { granularity: "block" } : {}),
		...(hit.matchedNumber != null ? { matched_number: hit.matchedNumber } : {}),
		...(hit.numberMatch != null ? { number_match: hit.numberMatch } : {}),
		...(hit.matchedStreet != null ? { matched_street: hit.matchedStreet } : {}),
		...(hit.streetMatch != null ? { street_match: hit.streetMatch } : {}),
		...(hit.sourceDisagreementM != null ? { source_disagreement_m: hit.sourceDisagreementM } : {}),
		...(hit.sourceRecordID ? { source_record_id: hit.sourceRecordID } : {}),
		...(hit.externalIDs && Object.keys(hit.externalIDs).length ? { external_ids: hit.externalIDs } : {}),
		...(hit.unitMatched != null ? { unit_matched: hit.unitMatched } : {}),
		...(hit.certified != null ? { certified: hit.certified } : {}),
		...(hit.matchedStatus != null ? { matched_status: hit.matchedStatus } : {}),
		...(hit.currentStreet != null ? { current_street: hit.currentStreet } : {}),
		...(positions ? { positions } : {}),
	}
}
