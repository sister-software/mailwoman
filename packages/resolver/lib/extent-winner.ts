// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Selects the resolved candidate with the smallest geographic extent among spatially
 * coherent `street`, `postcode`, and `locality` nodes when rooftop and interpolation miss.
 */

import { isShapeExcludedPostcode, walkNodes } from "@mailwoman/core/decoder"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import type { LatLonBounds } from "@mailwoman/spatial"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

import { isResolvedWithCoord } from "#decorate-node"

/**
 * Mean kilometers per degree of latitude on a sphere of radius 6,371.0088 km.
 */
const KM_PER_DEGREE_LATITUDE = 111.195

/**
 * Floor on `cos(lat)` so a near-polar bounding box keeps a positive area.
 */
const MIN_COS_LATITUDE = 1e-6

/**
 * Degrees-to-radians multiplier.
 */
const DEG_TO_RAD = Math.PI / 180

/**
 * The tiers that participate in extent-based selection when rooftop and interpolation miss.
 */
export type ExtentWinnerTier = "street" | "postcode" | "locality"

/**
 * Metadata stamped on the winning node's `extent_winner` field.
 *
 * Records which candidate won by extent and which coarser candidate contained it.
 */
export interface ExtentWinnerMetadata {
	chosenTier: ExtentWinnerTier
	chosenAreaKm2: number | null
	overTier: ExtentWinnerTier
	overAreaKm2: number | null
	containment: "point_in_bbox"
}

interface BboxCandidate {
	tier: "postcode" | "locality"
	node: AddressNode
	lat: number
	lon: number
	bbox: LatLonBounds | null
	areaKm2: number | null
	country: string | null
}

interface PlacedBboxCandidate extends BboxCandidate {
	bbox: LatLonBounds
	areaKm2: number
}

interface StreetCentroidCandidate {
	node: AddressNode
	lat: number
	lon: number
	areaKm2: number | null
}

/**
 * Reads a node's stored bounding box when all four bounds are finite and span positive area.
 *
 * A degenerate or missing box returns `null` so it never masquerades as zero area.
 */
export function resolvedNodeExtent(node: AddressNode | null | undefined): LatLonBounds | null {
	const box = node?.metadata?.["resolver_bbox"]

	if (!isLatLonBounds(box)) return null

	const { minLat, maxLat, minLon, maxLon } = box

	if (
		!Number.isFinite(minLat) ||
		!Number.isFinite(maxLat) ||
		!Number.isFinite(minLon) ||
		!Number.isFinite(maxLon) ||
		maxLat <= minLat ||
		maxLon <= minLon
	) {
		return null
	}

	return box
}

/**
 * Approximate area of a bounding box in square kilometers, scaled by `cos(midLat)`.
 *
 * Returns `null` when the bounds are non-finite or non-positive in either axis.
 */
function bboxAreaKm2(bounds: LatLonBounds): number | null {
	const dLat = bounds.maxLat - bounds.minLat
	const dLon = bounds.maxLon - bounds.minLon

	if (!Number.isFinite(dLat) || !Number.isFinite(dLon) || dLat <= 0 || dLon <= 0) return null

	const midLatRad = ((bounds.minLat + bounds.maxLat) / 2) * DEG_TO_RAD
	const cosLat = Math.max(Math.cos(midLatRad), MIN_COS_LATITUDE)

	return dLat * KM_PER_DEGREE_LATITUDE * (dLon * KM_PER_DEGREE_LATITUDE * cosLat)
}

function normalizedCountry(node: AddressNode): string | null {
	const raw = node.metadata?.["resolver_country"]

	if (typeof raw !== "string") return null

	const trimmed = raw.trim().toUpperCase()

	return trimmed.length ? trimmed : null
}

function countriesCompatible(a: string | null, b: string | null): boolean {
	if (!a || !b) return true

	return a === b
}

function readStreetCentroid(node: AddressNode): StreetCentroidCandidate | null {
	if (node.tag !== "street" || node.metadata?.["resolution_tier"] !== "street") return null

	const raw = node.metadata["street_centroid"] as { lat?: unknown; lon?: unknown } | undefined

	if (
		!raw ||
		typeof raw.lat !== "number" ||
		typeof raw.lon !== "number" ||
		!Number.isFinite(raw.lat) ||
		!Number.isFinite(raw.lon) ||
		(raw.lat === 0 && raw.lon === 0)
	) {
		return null
	}

	const uncertaintyM = node.metadata["uncertainty_m"]

	const areaKm2 =
		typeof uncertaintyM === "number" && Number.isFinite(uncertaintyM) && uncertaintyM > 0
			? Math.PI * (uncertaintyM / 1000) ** 2
			: null

	return { node, lat: raw.lat, lon: raw.lon, areaKm2 }
}

function isPlacedBboxCandidate(candidate: BboxCandidate | null): candidate is PlacedBboxCandidate {
	return candidate != null && candidate.bbox != null && candidate.areaKm2 != null
}

function buildBboxCandidate(tier: "postcode" | "locality", node: AddressNode): BboxCandidate {
	const bbox = resolvedNodeExtent(node)

	return {
		tier,
		node,
		lat: node.lat!,
		lon: node.lon!,
		bbox,
		areaKm2: bbox ? bboxAreaKm2(bbox) : null,
		country: normalizedCountry(node),
	}
}

function isExtentWinnerTier(value: unknown): value is ExtentWinnerTier {
	return value === "street" || value === "postcode" || value === "locality"
}

/**
 * Reads the validated `extent_winner` metadata stamped by {@linkcode applyExtentAdminWinner}.
 *
 * Returns `null` when absent or malformed.
 */
export function readExtentWinner(node: AddressNode): ExtentWinnerMetadata | null {
	const raw = node.metadata?.["extent_winner"]

	if (!raw || typeof raw !== "object") return null

	const record = raw as Record<string, unknown>

	if (!isExtentWinnerTier(record["chosenTier"]) || !isExtentWinnerTier(record["overTier"])) return null

	if (record["containment"] !== "point_in_bbox") return null

	const chosenArea = record["chosenAreaKm2"]
	const overArea = record["overAreaKm2"]

	if (
		(chosenArea != null && (typeof chosenArea !== "number" || !Number.isFinite(chosenArea))) ||
		(overArea != null && (typeof overArea !== "number" || !Number.isFinite(overArea)))
	) {
		return null
	}

	return {
		chosenTier: record["chosenTier"],
		chosenAreaKm2: chosenArea ?? null,
		overTier: record["overTier"],
		overAreaKm2: overArea ?? null,
		containment: "point_in_bbox",
	}
}

/**
 * Evaluates resolved `street`, `postcode`, and `locality` candidates by extent.
 *
 * Stamps `extent_winner` on the smallest-extent candidate contained in a coarser bbox.
 * Returns `null` when rooftop, interpolation, or landmark answers already exist.
 *
 * Also returns `null` when a needed bounding box is missing or containment fails.
 */
export function applyExtentAdminWinner(roots: readonly AddressNode[]): ExtentWinnerMetadata | null {
	let street: StreetCentroidCandidate | null = null
	let postcodeNode: AddressNode | null = null
	let localityNode: AddressNode | null = null

	for (const node of walkNodes(roots)) {
		const tier = node.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection") return null

		if (typeof node.metadata?.["landmark_sitelinks"] === "number") return null

		if (!street) {
			street = readStreetCentroid(node)
		}

		if (!postcodeNode && node.tag === "postcode" && !isShapeExcludedPostcode(node) && isResolvedWithCoord(node)) {
			postcodeNode = node
		}

		if (!localityNode && node.tag === "locality" && isResolvedWithCoord(node)) {
			localityNode = node
		}
	}

	const postcodeCandidate = postcodeNode ? buildBboxCandidate("postcode", postcodeNode) : null

	// A locality whose coordinate was replaced by `postcode_fallback` or flagged mismatched
	// is already known incoherent with the postcode and doesn't enter extent comparison.
	const localityCandidate =
		localityNode != null &&
		localityNode.metadata?.["postcode_city_mismatch"] !== true &&
		localityNode.metadata?.["coordinate_source"] !== "postcode_fallback"
			? buildBboxCandidate("locality", localityNode)
			: null

	let adminPairWinner: { winner: PlacedBboxCandidate; loser: PlacedBboxCandidate } | null = null

	if (
		isPlacedBboxCandidate(postcodeCandidate) &&
		isPlacedBboxCandidate(localityCandidate) &&
		countriesCompatible(postcodeCandidate.country, localityCandidate.country)
	) {
		if (
			postcodeCandidate.areaKm2 < localityCandidate.areaKm2 &&
			latLonBoundsContain(localityCandidate.bbox, postcodeCandidate.lat, postcodeCandidate.lon)
		) {
			adminPairWinner = { winner: postcodeCandidate, loser: localityCandidate }
		} else if (
			localityCandidate.areaKm2 < postcodeCandidate.areaKm2 &&
			latLonBoundsContain(postcodeCandidate.bbox, localityCandidate.lat, localityCandidate.lon)
		) {
			adminPairWinner = { winner: localityCandidate, loser: postcodeCandidate }
		}
	}

	if (street) {
		const coarserWithBbox = [postcodeCandidate, localityCandidate].filter(isPlacedBboxCandidate)

		if (coarserWithBbox.length) {
			const containing = coarserWithBbox
				.filter((c) => latLonBoundsContain(c.bbox, street.lat, street.lon))
				.toSorted((a, b) => a.areaKm2 - b.areaKm2)

			const over = containing[0]

			if (over) {
				const winnerMeta: ExtentWinnerMetadata = {
					chosenTier: "street",
					chosenAreaKm2: street.areaKm2,
					overTier: over.tier,
					overAreaKm2: over.areaKm2,
					containment: "point_in_bbox",
				}

				street.node.metadata = { ...street.node.metadata, extent_winner: winnerMeta }

				return winnerMeta
			}

			// The street centroid lies outside every resolved coarser place's bounding box.
			// Demote it so the coherent admin place answers instead.
			const updated = { ...street.node.metadata }
			delete updated["resolution_tier"]
			updated["extent_street_rejected"] = true
			street.node.metadata = updated
		} else {
			return null
		}
	}

	if (!adminPairWinner) return null

	const winnerMeta: ExtentWinnerMetadata = {
		chosenTier: adminPairWinner.winner.tier,
		chosenAreaKm2: adminPairWinner.winner.areaKm2,
		overTier: adminPairWinner.loser.tier,
		overAreaKm2: adminPairWinner.loser.areaKm2,
		containment: "point_in_bbox",
	}

	adminPairWinner.winner.node.metadata = {
		...adminPairWinner.winner.node.metadata,
		extent_winner: winnerMeta,
	}

	return winnerMeta
}
