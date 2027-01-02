// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { collectNodes, walkNodes } from "@mailwoman/core/decoder"
import { type AddressPointLookup, type Ancestor, sprIDFromPlaceID } from "@mailwoman/core/resolver"
import { WOFPrefix } from "@mailwoman/gazetteer/whosonfirst/placetypes/definition"
import { SETTLEMENT_PLACETYPES } from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import type { LatLonBounds } from "@mailwoman/spatial"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { foldName } from "#fold-name"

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
 * Original locality coordinates and extent preserved when `applyPostcodeConsistency`
 * moved a locality onto a conflicting postcode coordinate.
 */
export interface PostcodeMovedFrom {
	lat: number
	lon: number
	bbox?: LatLonBounds
	gap_km: number
}

/**
 * Reads the pre-move locality snapshot written by `applyPostcodeConsistency`, or `null` when absent.
 */
export function postcodeMovedFromOf(node: AddressNode | null | undefined): PostcodeMovedFrom | null {
	const raw = node?.metadata?.["postcode_moved_from"]

	if (!raw || typeof raw !== "object") return null

	const rec = raw as Record<string, unknown>

	if (typeof rec["lat"] !== "number" || typeof rec["lon"] !== "number" || typeof rec["gap_km"] !== "number") {
		return null
	}

	return {
		lat: rec["lat"],
		lon: rec["lon"],
		...(isLatLonBounds(rec["bbox"]) ? { bbox: rec["bbox"] } : {}),
		gap_km: rec["gap_km"],
	}
}

/**
 * Builds the address-point bounding box around a locality coordinate and optional extent,
 * widening with a radius when a postcode is stated.
 */
export function bboxForLocality(
	lat: number,
	lon: number,
	extent: LatLonBounds | null,
	postcode: string | null | undefined
): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
	const radius = {
		minLat: lat - LOCALITY_BBOX_RADIUS_DEG,
		maxLat: lat + LOCALITY_BBOX_RADIUS_DEG,
		minLon: lon - LOCALITY_BBOX_RADIUS_DEG,
		maxLon: lon + LOCALITY_BBOX_RADIUS_DEG,
	}

	return extent && postcode
		? {
				minLat: Math.min(extent.minLat, radius.minLat),
				maxLat: Math.max(extent.maxLat, radius.maxLat),
				minLon: Math.min(extent.minLon, radius.minLon),
				maxLon: Math.max(extent.maxLon, radius.maxLon),
			}
		: (extent ?? radius)
}

/**
 * Returns the resolved locality's WOF `county` ancestor name, or `null` when unavailable.
 *
 * Passed as a fallback `subregion` so bounded adjacent-suburb recovery can probe `key_subregion`.
 */
export function countyAncestorName(
	node: AddressNode | null,
	ancestorsOf: ((id: number | string) => Ancestor[]) | undefined
): string | null {
	if (!node || !ancestorsOf || typeof node.placeID !== "string" || !node.placeID.startsWith(WOFPrefix)) return null

	for (const ancestor of ancestorsOf(node.placeID.slice(WOFPrefix.length))) {
		if (ancestor.placetype === "county" && ancestor.name.trim()) {
			return ancestor.name.trim()
		}
	}

	return null
}

const POSTCODE_REVERT_CONFIRM_KM = 50

function confirmsOriginalLocality(
	point: { lat: number; lon: number },
	movedFrom: PostcodeMovedFrom,
	localityNode: AddressNode | null
): boolean {
	const distToOriginalKm = haversine(point.lat, point.lon, movedFrom.lat, movedFrom.lon)

	const distToAnchorKm =
		localityNode?.lat != null && localityNode?.lon != null
			? haversine(point.lat, point.lon, localityNode.lat, localityNode.lon)
			: Number.POSITIVE_INFINITY

	const insideOriginal = movedFrom.bbox ? latLonBoundsContain(movedFrom.bbox, point.lat, point.lon) : false

	return (insideOriginal || distToOriginalKm <= POSTCODE_REVERT_CONFIRM_KM) && distToOriginalKm < distToAnchorKm
}

/**
 * Retries address-point lookup at the preserved original locality coordinates and extent
 * after `applyPostcodeConsistency` moved the locality onto a conflicting postcode.
 */
export async function retryMovedLocalityAddressPoint<Pair extends { surface: string; numberSurface: string }>(
	lookup: AddressPointLookup,
	pairs: readonly Pair[],
	baseScope: Omit<Parameters<AddressPointLookup["find"]>[0], "street" | "number">,
	movedFrom: PostcodeMovedFrom,
	localityNode: AddressNode | null,
	postcode: string | undefined,
	extent: LatLonBounds | null
): Promise<{
	pair: Pair
	hit: NonNullable<Awaited<ReturnType<AddressPointLookup["find"]>>>
} | null> {
	if (!pairs.length) return null

	if (baseScope.budget && !baseScope.budget.allowFallbackPass()) return null

	const originalExtent = movedFrom.bbox ?? extent ?? null
	const originalNear = { lat: movedFrom.lat, lon: movedFrom.lon }
	const originalBbox = bboxForLocality(movedFrom.lat, movedFrom.lon, originalExtent, null)

	const originalScope: Omit<Parameters<AddressPointLookup["find"]>[0], "street" | "number"> = {
		...baseScope,
		near: originalNear,
		bbox: originalBbox,
		...(originalExtent ? { extent: originalExtent } : {}),
		fallbackPassOwned: true,
	}

	for (const retryScope of [originalScope, { ...originalScope, postcode: null }]) {
		for (const pair of pairs) {
			if (baseScope.budget?.isSpent()) {
				baseScope.budget.markTruncated()

				return null
			}

			const candidate = await lookup.find({
				...retryScope,
				street: pair.surface,
				number: pair.numberSurface,
			})

			if (candidate && confirmsOriginalLocality(candidate, movedFrom, localityNode)) {
				const hit =
					retryScope.postcode == null && postcode
						? { ...candidate, postcodeMatch: candidate.postcodeMatch ?? ("unfollowed" as const) }
						: candidate

				return { pair, hit }
			}
		}
	}

	return null
}

/**
 * Returns the names of the resolved locality's settlement ancestors, nearest first.
 *
 * A register keyed to a city stores an address in one of its boroughs or neighborhoods
 * under the city's name, so a register could store any of these as the address's locality.
 */
export function ancestorLocalityNames(
	node: AddressNode | null,
	ancestorsOf: ((id: number | string) => Ancestor[]) | undefined
): string[] {
	if (!node || !ancestorsOf || typeof node.placeID !== "string" || !node.placeID.startsWith(WOFPrefix)) return []

	const seen = new Set([foldName(node.value)])
	const names: string[] = []

	for (const ancestor of ancestorsOf(node.placeID.slice(WOFPrefix.length))) {
		const key = foldName(ancestor.name)

		if (!SETTLEMENT_PLACETYPES.has(ancestor.placetype) || !key || seen.has(key)) continue

		seen.add(key)
		names.push(ancestor.name.trim())
	}

	return names
}

/**
 * Retries address-point lookup with settlement ancestor localities inside the resolved extent.
 */
export async function retryAncestorLocalityAddressPoint<Pair extends { surface: string; numberSurface: string }>(
	lookup: AddressPointLookup,
	pairs: readonly Pair[],
	localityNode: AddressNode | null,
	ancestorsOf: ((id: number | string) => Ancestor[]) | undefined,
	scope: Omit<Parameters<AddressPointLookup["find"]>[0], "street" | "number" | "locality" | "localities" | "placeIDs">,
	extent: LatLonBounds
): Promise<{
	pair: Pair
	hit: NonNullable<Awaited<ReturnType<AddressPointLookup["find"]>>>
	ancestorLocality: string
} | null> {
	const names = ancestorLocalityNames(localityNode, ancestorsOf)

	if (!names.length || !pairs.length) return null

	if (scope.budget && !scope.budget.allowFallbackPass()) return null

	for (const name of names) {
		for (const pair of pairs) {
			if (scope.budget?.isSpent()) {
				scope.budget.markTruncated()

				return null
			}

			const candidate = await lookup.find({
				...scope,
				street: pair.surface,
				number: pair.numberSurface,
				locality: name,
				extent,
				fallbackPassOwned: true,
			})

			if (candidate && latLonBoundsContain(extent, candidate.lat, candidate.lon)) {
				return { pair, hit: candidate, ancestorLocality: name }
			}
		}
	}

	return null
}

/**
 * Reverts a postcode consistency move on `localityNode` when `point` confirms the original locality.
 */
export function revertPostcodeMoveIfConfirmed(
	point: { lat: number; lon: number },
	movedFrom: PostcodeMovedFrom | null,
	localityNode: AddressNode | null
): void {
	if (!movedFrom || !localityNode || !confirmsOriginalLocality(point, movedFrom, localityNode)) return

	localityNode.lat = movedFrom.lat
	localityNode.lon = movedFrom.lon

	const nextMeta = { ...localityNode.metadata }
	delete nextMeta["coordinate_source"]
	delete nextMeta["postcode_moved_from"]
	nextMeta["postcode_move_reverted_km"] = movedFrom.gap_km
	localityNode.metadata = nextMeta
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
		bbox = bboxForLocality(spatialLocalityNode.lat, spatialLocalityNode.lon, extent, postcode)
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
	includePositions = false,
	includeRecord = false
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
		...(hit.disputed ? { disputed: true } : {}),
		...(hit.sourceRecordID ? { source_record_id: hit.sourceRecordID } : {}),
		...(hit.externalIDs && Object.keys(hit.externalIDs).length ? { external_ids: hit.externalIDs } : {}),
		...(hit.unitMatched != null ? { unit_matched: hit.unitMatched } : {}),
		...(hit.certified != null ? { certified: hit.certified } : {}),
		...(hit.matchedStatus != null ? { matched_status: hit.matchedStatus } : {}),
		...(hit.currentStreet != null ? { current_street: hit.currentStreet } : {}),
		...(hit.postcodeMatch != null ? { postcode_match: hit.postcodeMatch } : {}),
		...(hit.neighborSuburb ? { neighbor_suburb: true } : {}),
		...(typeof hit.neighborSuburbDistanceKm === "number"
			? { neighbor_suburb_distance_km: hit.neighborSuburbDistanceKm }
			: {}),
		...(includeRecord && hit.record ? { record: hit.record } : {}),
		...(positions ? { positions } : {}),
	}
}
