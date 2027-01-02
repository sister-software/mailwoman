// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Missing-postcode `(street, locality)` co-occurrence corroboration.
 *
 * Probes alternative localities sharing the stated locality name across address-point
 * and street-centroid layers when a street address without a postcode fell back to the admin tier.
 * Repicks only when a single physical place holds the queried street.
 */

import { collectNodes, walkNodes } from "@mailwoman/core/decoder"
import {
	type AddressPointHit,
	type AddressPointLookup,
	type ResolvedPlace,
	type ResolveOpts,
	type Resolver,
	ScopeStrength,
	sprIDFromPlaceID,
	type StreetCentroidHit,
	type WorkBudgetTracker,
} from "@mailwoman/core/resolver"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { decorateNode } from "@mailwoman/resolver/decorate-node"
import { streetNumberPairs } from "@mailwoman/resolver/street/tier"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { treePostcodeValue } from "#geocode/tree-reads"

const STREET_COMPONENT_TAGS: ReadonlySet<string> = new Set([
	"street",
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
])

/**
 * Half-width in degrees for candidate locality bounding boxes when WOF supplies no extent (~16 km).
 */
const CANDIDATE_BBOX_DEG = 0.15

/**
 * Half-width in degrees for neighborhood bbox fallback (~5.5 km).
 *
 * Covers national registers that key neighborhood rows under the parent city.
 */
const NEIGHBORHOOD_BBOX_DEG = 0.05

/**
 * Candidate locality count below which neighborhood and county gazetteer lookups also run.
 */
const SPARSE_LOCALITY_CANDIDATE_COUNT = 5

/**
 * Maximum distance in kilometers between a corroborated street hit and its candidate locality
 * when the gazetteer supplies no polygon extent for that candidate.
 */
const MAX_CORROBORATION_DISTANCE_KM = 15

/**
 * Maximum distance in kilometers for an explicit locality-keyed `findStreetCentroid` match
 * inside a large rural shire or municipality whose centroid sits far from the town center.
 */
const MAX_LOCALITY_KEYED_CENTROID_KM = 100

/**
 * Reports whether a hit falls inside a candidate place's extent or within `maxKm` of its centroid.
 */
function hitWithinCandidate(
	place: ResolvedPlace,
	lat: number,
	lon: number,
	maxKm = MAX_CORROBORATION_DISTANCE_KM
): boolean {
	if (place.bbox && latLonBoundsContain(place.bbox, lat, lon)) return true

	return haversine(place.lat, place.lon, lat, lon) <= maxKm
}

/**
 * Maximum distance in kilometers between two corroborated candidates treated as one physical place.
 */
const SAME_PLACE_CLUSTER_KM = 15

/**
 * Maximum distinct candidate localities probed per missing-postcode miss.
 */
const MAX_CANDIDATE_PROBES = 10

function assembledStreetSurface(streetNode: AddressNode): string {
	const parts = collectNodes([streetNode], (node) => STREET_COMPONENT_TAGS.has(node.tag) && node.value.trim().length)

	parts.sort((a, b) => a.start - b.start)

	return parts.map((node) => node.value.trim()).join(" ")
}

type LocatedPlace = ResolvedPlace & { country: string }

function isLocatedPlace(value: unknown): value is LocatedPlace {
	if (typeof value !== "object" || value === null) return false
	const place = value as Partial<ResolvedPlace>

	return (
		typeof place.name === "string" &&
		typeof place.country === "string" &&
		typeof place.lat === "number" &&
		typeof place.lon === "number" &&
		(place.lat !== 0 || place.lon !== 0)
	)
}

function hasResolvedFineTier(tree: AddressTree): boolean {
	for (const node of walkNodes(tree.roots)) {
		const tier = node.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection" || tier === "street") {
			return true
		}
	}

	return false
}

function firstNodeOfTag(roots: readonly AddressNode[], tag: AddressNode["tag"]): AddressNode | null {
	for (const node of walkNodes(roots)) {
		if (node.tag === tag && node.value.trim()) return node
	}

	return null
}

function explicitPinnedCountry(resolved: AddressTree, opts: ResolveOpts): string | null {
	if (
		opts.defaultCountry &&
		(opts.defaultCountry.source === "caller" || opts.defaultCountry.strength !== ScopeStrength.Soft)
	) {
		return opts.defaultCountry.country.toUpperCase()
	}

	const countryNode = firstNodeOfTag(resolved.roots, "country")

	if (countryNode) {
		const resolvedCC = countryNode.metadata?.["resolver_country"]

		if (typeof resolvedCC === "string" && resolvedCC.trim()) {
			return resolvedCC.trim().toUpperCase()
		}
	}

	return null
}

function bboxForCandidate(place: ResolvedPlace): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
	if (place.bbox) {
		return {
			minLat: Math.min(place.bbox.minLat, place.lat - CANDIDATE_BBOX_DEG),
			maxLat: Math.max(place.bbox.maxLat, place.lat + CANDIDATE_BBOX_DEG),
			minLon: Math.min(place.bbox.minLon, place.lon - CANDIDATE_BBOX_DEG),
			maxLon: Math.max(place.bbox.maxLon, place.lon + CANDIDATE_BBOX_DEG),
		}
	}

	return {
		minLat: place.lat - CANDIDATE_BBOX_DEG,
		maxLat: place.lat + CANDIDATE_BBOX_DEG,
		minLon: place.lon - CANDIDATE_BBOX_DEG,
		maxLon: place.lon + CANDIDATE_BBOX_DEG,
	}
}

function stampAddressPointHit(
	streetNode: AddressNode,
	houseNumberNode: AddressNode,
	hit: AddressPointHit,
	streetValue: string
): void {
	streetNode.metadata = {
		...streetNode.metadata,
		address_point: {
			lat: hit.lat,
			lon: hit.lon,
			source: hit.source,
			release: hit.release,
			...(hit.localityNorm != null ? { locality_norm: hit.localityNorm } : {}),
			...(hit.postcode != null ? { postcode: hit.postcode } : {}),
			...(hit.disputed ? { disputed: true } : {}),
		},
		resolution_tier: "address_point",
		uncertainty_m: 15,
		matched_street: streetValue,
		matched_number: hit.matchedNumber ?? houseNumberNode.value,
	}
}

function stampStreetCentroidHit(
	streetNode: AddressNode,
	hit: StreetCentroidHit,
	fromAddressPoints: boolean,
	localityName: string
): void {
	streetNode.metadata = {
		...streetNode.metadata,
		street_centroid: {
			lat: hit.lat,
			lon: hit.lon,
			source: hit.source,
			release: hit.release,
		},
		resolution_tier: "street",
		uncertainty_m: hit.uncertaintyM,
		street_locality: localityName,
		...(fromAddressPoints ? { street_centroid_from_address_points: true } : {}),
	}
}

/**
 * Inputs for {@link corroborateLocalityByStreet}.
 */
export interface StreetLocalityCorroborationInputs {
	tree: AddressTree
	resolved: AddressTree
	opts: ResolveOpts
	resolver: Resolver
	rooftopFor: (
		country: string | null,
		homeRegionLookup?: AddressPointLookup | null
	) => { lookup: AddressPointLookup; source: string } | null
	regionAddressPoints: AddressPointLookup | null
	regionCountry: string | null
	budget?: WorkBudgetTracker
}

/**
 * Result when missing-postcode `(street, locality)` co-occurrence unambiguously identifies
 * a different physical locality or recovers a displaced regional address point.
 */
export interface StreetLocalityCorroborationResult {
	country: string
	tier: "address_point" | "street"
	source: string | null
}

interface CorroboratedCandidate {
	place: LocatedPlace
	tier: "address_point" | "street"
	addressHit?: AddressPointHit
	streetHit?: StreetCentroidHit
	fromAddressPoints?: boolean
	source: string | null
	pair?: { street: AddressNode; houseNumber: AddressNode }
	streetSurface: string
}

function uniqueClusterWinner(matches: readonly CorroboratedCandidate[]): CorroboratedCandidate | null {
	if (!matches.length) return null

	const first = matches[0]!
	const firstLat = first.addressHit?.lat ?? first.streetHit?.lat ?? first.place.lat
	const firstLon = first.addressHit?.lon ?? first.streetHit?.lon ?? first.place.lon

	for (let i = 1; i < matches.length; i++) {
		const m = matches[i]!
		const lat = m.addressHit?.lat ?? m.streetHit?.lat ?? m.place.lat
		const lon = m.addressHit?.lon ?? m.streetHit?.lon ?? m.place.lon

		if (haversine(firstLat, firstLon, lat, lon) > SAME_PLACE_CLUSTER_KM) {
			return null
		}
	}

	return first
}

async function gatherCandidateLocalities(args: {
	localityNode: AddressNode
	localityText: string
	localityKey: string
	regionNode: AddressNode | null
	pinnedCountry: string | null
	resolver: Resolver
}): Promise<LocatedPlace[]> {
	const { localityNode, localityText, localityKey, regionNode, pinnedCountry, resolver } = args
	const candidates: LocatedPlace[] = []
	const seenBuckets = new Set<string>()

	const pushCandidate = (place: LocatedPlace) => {
		if (place.exactMatch === false) return

		const cc = place.country.toUpperCase()

		if (pinnedCountry && cc !== pinnedCountry) return

		// Skip the already-resolved coordinate that missed on pass 1.
		if (
			localityNode.lat != null &&
			localityNode.lon != null &&
			haversine(localityNode.lat, localityNode.lon, place.lat, place.lon) < 2
		) {
			return
		}

		const bucket = `${cc}:${Math.round(place.lat * 20)}:${Math.round(place.lon * 20)}`

		if (seenBuckets.has(bucket)) return
		seenBuckets.add(bucket)
		candidates.push(place)
	}

	for (const alt of localityNode.alternatives ?? []) {
		if (isLocatedPlace(alt) && normalizeLocalityForKey(alt.name) === localityKey) {
			pushCandidate(alt)
		}
	}

	if (!resolver.findPlace) return candidates.slice(0, MAX_CANDIDATE_PROBES)

	const localityHits = await resolver
		.findPlace({
			text: localityText,
			placetype: "locality",
			limit: 10,
			exactOnly: true,
			...(pinnedCountry ? { country: pinnedCountry } : {}),
		})
		.catch(() => [])

	for (const hit of localityHits) {
		if (isLocatedPlace(hit)) {
			pushCandidate(hit)
		}
	}

	// Probe each alternative region's country when a region code is ambiguous across countries.
	if (regionNode && !pinnedCountry) {
		const altCountries = new Set<string>()

		for (const altReg of regionNode.alternatives ?? []) {
			if (isLocatedPlace(altReg)) {
				const cc = altReg.country.toUpperCase()

				if (cc !== (regionNode.metadata?.["resolver_country"] as string | undefined)?.toUpperCase()) {
					altCountries.add(cc)
				}
			}
		}

		for (const cc of altCountries) {
			const scopedHits = await resolver
				.findPlace({
					text: localityText,
					placetype: "locality",
					country: cc,
					limit: 5,
					exactOnly: true,
				})
				.catch(() => [])

			for (const hit of scopedHits) {
				if (isLocatedPlace(hit)) {
					pushCandidate(hit)
				}
			}
		}
	}

	// Also check neighborhoods and counties when locality candidates are sparse.
	if (candidates.length < SPARSE_LOCALITY_CANDIDATE_COUNT) {
		for (const pt of ["neighbourhood", "county"] as const) {
			const extraHits = await resolver
				.findPlace({
					text: localityText,
					placetype: pt,
					limit: 6,
					exactOnly: true,
					...(pinnedCountry ? { country: pinnedCountry } : {}),
				})
				.catch(() => [])

			for (const hit of extraHits) {
				if (isLocatedPlace(hit)) {
					pushCandidate(hit)
				}
			}
		}
	}

	return candidates.slice(0, MAX_CANDIDATE_PROBES)
}

async function rescueRegionalAddressPoint(args: {
	regionAddressPoints: AddressPointLookup
	regionCountry: string
	pairs: readonly { street: AddressNode; houseNumber: AddressNode }[]
	localityText: string
	localityKey: string
	regionValue: string | null
	budget: WorkBudgetTracker | undefined
	deniedBefore: number
	admitPass: () => boolean
}): Promise<"incomplete" | StreetLocalityCorroborationResult | null> {
	const {
		regionAddressPoints,
		regionCountry,
		pairs,
		localityText,
		localityKey,
		regionValue,
		budget,
		deniedBefore,
		admitPass,
	} = args

	if (!admitPass()) return "incomplete"

	for (const pair of pairs) {
		if (budget?.stopIfReadIncomplete(deniedBefore)) return "incomplete"

		const pairStreet = assembledStreetSurface(pair.street)

		const hit = await regionAddressPoints.find({
			street: pairStreet,
			number: pair.houseNumber.value,
			postcode: null,
			locality: localityText,
			localities: [localityText],
			region: regionValue,
			bbox: null,
			fallbackPassOwned: true,
			...(budget ? { budget } : {}),
		})

		if (budget && budget.deniedReads > deniedBefore) return "incomplete"

		// Split address layers refuse `key_region` when `bbox` and `extent` are absent, so a hit
		// with `localityNorm == null` came from an explicit `key_locality` match on `localityText`.
		if (hit && (hit.localityNorm == null || normalizeLocalityForKey(hit.localityNorm) === localityKey)) {
			stampAddressPointHit(pair.street, pair.houseNumber, hit, pairStreet)

			return { country: regionCountry.toUpperCase(), tier: "address_point", source: "region" }
		}
	}

	return null
}

/**
 * Probes alternative same-name localities when a missing-postcode street missed fine tiers.
 *
 * Mutates `resolved` in place only when a single physical place corroborates `(street, locality)`.
 */
export async function corroborateLocalityByStreet(
	inputs: StreetLocalityCorroborationInputs
): Promise<StreetLocalityCorroborationResult | null> {
	const { tree, resolved, opts, resolver, rooftopFor, regionAddressPoints, regionCountry } = inputs

	if (hasResolvedFineTier(resolved)) return null

	if (treePostcodeValue(tree)?.trim()) return null

	const streetNode = firstNodeOfTag(resolved.roots, "street")
	const localityNode = firstNodeOfTag(resolved.roots, "locality")

	if (!streetNode || !localityNode) return null

	const localityText = localityNode.value.trim()
	const localityKey = normalizeLocalityForKey(localityText)

	if (!localityKey) return null

	const streetSurface = assembledStreetSurface(streetNode)

	if (!streetSurface) return null

	const pairs = streetNumberPairs(resolved.roots)
	const regionNode = firstNodeOfTag(resolved.roots, "region")
	const pinnedCountry = explicitPinnedCountry(resolved, opts)
	const { budget } = inputs

	let fallbackAdmitted = false

	const admitPass = (): boolean => {
		if (fallbackAdmitted) return true

		if (budget && !budget.allowFallbackPass()) return false

		fallbackAdmitted = true

		return true
	}

	const deniedBefore = budget?.deniedReads ?? 0

	// Step 1: Direct regional `key_locality` rescue when a displaced locality coordinate
	// masked an exact township or locality rooftop hit.
	if (
		regionAddressPoints &&
		regionCountry &&
		pairs.length &&
		(!pinnedCountry || pinnedCountry === regionCountry.toUpperCase())
	) {
		const rescued = await rescueRegionalAddressPoint({
			regionAddressPoints,
			regionCountry,
			pairs,
			localityText,
			localityKey,
			regionValue: regionNode?.value.trim() ?? null,
			budget,
			deniedBefore,
			admitPass,
		})

		if (rescued === "incomplete") return null

		if (rescued) return rescued
	}

	// Step 2: Gather candidate same-name localities across countries (or within pinnedCountry).
	const toProbe = await gatherCandidateLocalities({
		localityNode,
		localityText,
		localityKey,
		regionNode,
		pinnedCountry,
		resolver,
	})

	if (!toProbe.length) return null

	const addressMatches: CorroboratedCandidate[] = []
	const streetMatches: CorroboratedCandidate[] = []
	const rooftopCache = new Map<string, { lookup: AddressPointLookup; source: string } | null>()

	const getRooftop = (cc: string, slug: string) => {
		if (!rooftopCache.has(cc)) {
			const homeRegion = regionAddressPoints && regionCountry === slug ? regionAddressPoints : null
			rooftopCache.set(cc, rooftopFor(cc, homeRegion))
		}

		return rooftopCache.get(cc) ?? null
	}

	const readWasDenied = () => Boolean(budget && budget.deniedReads > deniedBefore)

	for (const place of toProbe) {
		if (budget?.stopIfReadIncomplete(deniedBefore)) return null

		const cc = place.country.toUpperCase()
		const slug = cc.toLowerCase()
		const rooftop = getRooftop(cc, slug)
		const streetLookup = opts.streetCentroids?.(slug) ?? opts.fallbackStreetCentroids?.(slug) ?? null

		if (!rooftop && !streetLookup) continue

		if (!admitPass()) return null

		const candBbox = bboxForCandidate(place)
		const placeID = sprIDFromPlaceID(place.id ? `wof:${place.id}` : null)

		let foundAddress = false

		if (rooftop && pairs.length) {
			for (const pair of pairs) {
				if (budget?.stopIfReadIncomplete(deniedBefore)) return null

				const pairStreet = assembledStreetSurface(pair.street)

				let hit = await rooftop.lookup.find({
					street: pairStreet,
					number: pair.houseNumber.value,
					postcode: null,
					locality: place.name,
					localities: [place.name, localityText],
					...(placeID != null ? { placeIDs: [placeID] } : {}),
					near: { lat: place.lat, lon: place.lon },
					bbox: candBbox,
					...(place.bbox ? { extent: place.bbox } : {}),
					fallbackPassOwned: true,
					...(budget ? { budget } : {}),
				})

				if (readWasDenied()) return null

				// National registers such as Denmark's DAR key neighborhood rows under the parent city.
				if (!hit && place.placetype === "neighbourhood") {
					if (budget?.stopIfSpent()) return null

					const tightBox = {
						minLat: place.lat - NEIGHBORHOOD_BBOX_DEG,
						maxLat: place.lat + NEIGHBORHOOD_BBOX_DEG,
						minLon: place.lon - NEIGHBORHOOD_BBOX_DEG,
						maxLon: place.lon + NEIGHBORHOOD_BBOX_DEG,
					}

					hit = await rooftop.lookup.find({
						street: pairStreet,
						number: pair.houseNumber.value,
						postcode: null,
						locality: null,
						near: { lat: place.lat, lon: place.lon },
						bbox: tightBox,
						fallbackPassOwned: true,
						...(budget ? { budget } : {}),
					})

					if (readWasDenied()) return null
				}

				if (hit && hitWithinCandidate(place, hit.lat, hit.lon)) {
					addressMatches.push({
						place,
						tier: "address_point",
						addressHit: hit,
						source: rooftop.source,
						pair,
						streetSurface: pairStreet,
					})

					foundAddress = true

					break
				}
			}
		}

		if (foundAddress) continue

		// Street-centroid fallback when address point didn't hit.
		let streetHit: StreetCentroidHit | null = null
		let fromAddressPoints = false

		if (streetLookup) {
			const candidateHit = streetLookup.find({
				street: streetSurface,
				locality: place.name,
				...(placeID != null ? { places: [placeID] } : {}),
				near: { lat: place.lat, lon: place.lon },
			})

			if (candidateHit && hitWithinCandidate(place, candidateHit.lat, candidateHit.lon)) {
				streetHit = candidateHit
			}
		}

		if (!streetHit && rooftop?.lookup.findStreetCentroid) {
			if (budget?.stopIfReadIncomplete(deniedBefore)) return null

			const candidateHit = await rooftop.lookup.findStreetCentroid({
				street: streetSurface,
				locality: place.name,
				...(placeID != null ? { placeIDs: [placeID] } : {}),
				...(budget ? { budget } : {}),
			})

			if (readWasDenied()) return null

			if (
				candidateHit &&
				hitWithinCandidate(place, candidateHit.lat, candidateHit.lon, MAX_LOCALITY_KEYED_CENTROID_KM)
			) {
				streetHit = candidateHit
				fromAddressPoints = true
			}
		}

		if (streetHit) {
			streetMatches.push({
				place,
				tier: "street",
				streetHit,
				fromAddressPoints,
				source: rooftop?.source ?? null,
				streetSurface,
			})
		}
	}

	if (readWasDenied()) return null

	const winner = uniqueClusterWinner(addressMatches) ?? uniqueClusterWinner(streetMatches)

	if (!winner) return null

	const winCC = winner.place.country.toUpperCase()

	// Repick localityNode to the corroborated place.
	decorateNode(localityNode, winner.place, [])
	localityNode.metadata = { ...localityNode.metadata, street_locality_corroborated: true }

	// If regionNode resolved to a different country (e.g. `WA, US` while locality corroborated in `WA, AU`),
	// swap regionNode to its matching-country region so `countryCode` and hierarchy agree with the street hit.
	if (regionNode) {
		const regionCC = (regionNode.metadata?.["resolver_country"] as string | undefined)?.toUpperCase()

		if (regionCC && regionCC !== winCC) {
			let matchingRegion = (regionNode.alternatives ?? []).find(
				(alt): alt is LocatedPlace => isLocatedPlace(alt) && alt.country.toUpperCase() === winCC
			)

			if (!matchingRegion && resolver.findPlace) {
				const found = await resolver
					.findPlace({
						text: regionNode.value.trim(),
						placetype: "region",
						country: winCC,
						limit: 1,
					})
					.catch(() => [])

				if (found[0] && isLocatedPlace(found[0])) {
					matchingRegion = found[0]
				}
			}

			if (matchingRegion) {
				decorateNode(regionNode, matchingRegion, [])
			}
		}
	}

	if (winner.tier === "address_point" && winner.addressHit && winner.pair) {
		stampAddressPointHit(winner.pair.street, winner.pair.houseNumber, winner.addressHit, winner.streetSurface)
	} else if (winner.streetHit) {
		stampStreetCentroidHit(streetNode, winner.streetHit, Boolean(winner.fromAddressPoints), winner.place.name)
	}

	return {
		country: winCC,
		tier: winner.tier,
		source: winner.source,
	}
}
