// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Ranks candidate rows returned under one key of `lookup.db`.
 *
 *   When several rows share a `(scope, street, number)` key, the policy prefers:
 *   1. A base building record without a sub-unit over a sub-unit outbuilding.
 *   2. Higher publisher rank from the `source` table (authoritative register first,
 *      then municipal/county/state OpenAddresses, then Overture, then OpenStreetMap).
 *   3. More precise `placement` from `detail.db` (rooftop/structure, then parcel, then access/street).
 *   4. Shorter distance to the resolved place coordinate, when supplied.
 *   5. Lower `address_id` as a deterministic tie-break across Node, browser, and Worker runtimes.
 */

import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { AddressKeyHit } from "#address/keys/lookup"

/**
 * One row of the `source` table in `lookup.db`, as the ranking policy reads it.
 */
export interface AddressSourceInfo {
	sourceID: number
	name: string
	authority: string | null
}

/**
 * Per-record detail columns read from `detail.db` when ranking multiple hits under one key.
 */
export interface AddressHitDetail {
	addressID: number
	unit: string | null
	placement: string | null
}

/**
 * One key hit enriched with its source, placement, distance, and selection outcome.
 */
export interface RankedAddressCandidate {
	hit: AddressKeyHit
	source: string
	authority: string | null
	unit: string | null
	placement: string | null
	/**
	 * Distance in meters from the resolved place when supplied, or `null`.
	 */
	distanceM: number | null
	/**
	 * True for the single winning candidate selected by the ranking policy.
	 */
	chosen: boolean
}

/**
 * Ranked candidate list for one answering key level, with the chosen row and cross-source spread.
 */
export interface RankedAddressResult {
	chosen: RankedAddressCandidate
	candidates: RankedAddressCandidate[]
	/**
	 * Maximum distance in meters from the chosen candidate to any candidate from a
	 * different source, or `null` when fewer than two distinct sources answered.
	 */
	sourceDisagreementM: number | null
}

/**
 * Inputs for {@linkcode rankAddressKeyHits}.
 */
export interface RankAddressKeyHitsOptions {
	sources: ReadonlyMap<number, AddressSourceInfo>
	details?: ReadonlyMap<number, AddressHitDetail>
	near?: { lat: number; lon: number } | null
	/**
	 * Optional publisher-rank override (lower ranks first).
	 * Defaults to {@linkcode publisherRankOf}.
	 */
	sourceRank?: (source: AddressSourceInfo) => number
}

const MUNICIPAL_OA_PATTERN = /(?:^|\/)(?:city_of_|town_of_|village_of_|city|town|incorporated)/iu
const STATEWIDE_OA_PATTERN = /(?:^|\/)(?:statewide|countrywide)/iu

const ROOFTOP_PLACEMENT_PATTERN = /rooftop|structure|building|b[âa]timent|entr[ée]e|entrance|logement|cage d'escalier/iu

const PARCEL_PLACEMENT_PATTERN = /parcel|parcelle|property|site|\blot\b/iu
const ACCESS_PLACEMENT_PATTERN = /access|driveway|street|segment|interpolat|d[ée]livrance|service|geocod/iu

/**
 * Assigns a publisher rank from a `source` table row, lower numbers first.
 *
 * Authoritative registers (`usgov-nad`, `ban:*`, `gnaf:*`, etc.) rank 0,
 * ahead of OpenAddresses municipal (10), county/regional (20), and statewide (30) runs,
 * followed by Overture (40) and OpenStreetMap (50).
 */
export function publisherRankOf(source: Pick<AddressSourceInfo, "name">): number {
	const name = source.name.trim().toLowerCase()

	if (name.startsWith("openstreetmap:")) return 50

	if (name.startsWith("overture:")) return 40

	if (name.startsWith("openaddresses:")) {
		const member = name.slice("openaddresses:".length)

		if (MUNICIPAL_OA_PATTERN.test(member)) return 10

		if (STATEWIDE_OA_PATTERN.test(member)) return 30

		return 20
	}

	return 0
}

/**
 * Assigns a placement precision rank from `detail.db`'s `placement` text, lower numbers first.
 *
 * Rooftop/structure/entrance placements rank 0, parcel/property/site rank 1,
 * access/driveway/street/segment rank 2, and unknown or absent placements rank 3.
 */
export function placementRankOf(placement: string | null | undefined): number {
	const text = placement?.trim()

	if (!text) return 3

	if (ROOFTOP_PLACEMENT_PATTERN.test(text)) return 0

	if (ACCESS_PLACEMENT_PATTERN.test(text)) return 2

	if (PARCEL_PLACEMENT_PATTERN.test(text)) return 1

	return 3
}

/**
 * Ranks every candidate hit returned by one key level and marks the winning candidate.
 *
 * @throws When `hits` is empty or when a hit references a `sourceID` absent from `options.sources`.
 */
export function rankAddressKeyHits(
	hits: readonly AddressKeyHit[],
	options: RankAddressKeyHitsOptions
): RankedAddressResult {
	if (!hits.length) {
		throw new Error("rankAddressKeyHits requires at least one hit")
	}

	const rankSource = options.sourceRank ?? publisherRankOf

	const entries = hits.map((hit) => {
		const sourceInfo = options.sources.get(hit.sourceID)

		if (!sourceInfo) {
			throw new Error(`lookup.db holds a key row of source ${hit.sourceID}, which its source table lacks`)
		}

		const detail = options.details?.get(hit.addressID)
		const unit = detail?.unit?.trim() ? detail.unit.trim() : null
		const placement = detail?.placement?.trim() ? detail.placement.trim() : null

		const distanceM = options.near
			? Math.round(haversine(hit.lat, hit.lon, options.near.lat, options.near.lon, "meters") * 100) / 100
			: null

		return {
			hit,
			sourceInfo,
			hasUnit: unit !== null ? 1 : 0,
			sourceRank: rankSource(sourceInfo),
			hasAuthority: sourceInfo.authority?.trim() ? 0 : 1,
			placementRank: placementRankOf(placement),
			unit,
			placement,
			distanceM,
		}
	})

	entries.sort((left, right) => {
		return (
			left.hasUnit - right.hasUnit ||
			left.sourceRank - right.sourceRank ||
			left.hasAuthority - right.hasAuthority ||
			left.placementRank - right.placementRank ||
			(left.distanceM ?? 0) - (right.distanceM ?? 0) ||
			left.hit.sourceID - right.hit.sourceID ||
			left.hit.addressID - right.hit.addressID
		)
	})

	const candidates: RankedAddressCandidate[] = entries.map((entry, index) => ({
		hit: entry.hit,
		source: entry.sourceInfo.name,
		authority: entry.sourceInfo.authority,
		unit: entry.unit,
		placement: entry.placement,
		distanceM: entry.distanceM,
		chosen: index === 0,
	}))

	const chosen = candidates[0]!
	let sourceDisagreementM: number | null = null

	for (let i = 1; i < candidates.length; i++) {
		const other = candidates[i]!

		if (other.source === chosen.source) continue

		const gapM =
			Math.round(haversine(chosen.hit.lat, chosen.hit.lon, other.hit.lat, other.hit.lon, "meters") * 100) / 100

		sourceDisagreementM = sourceDisagreementM === null ? gapM : Math.max(sourceDisagreementM, gapM)
	}

	return { chosen, candidates, sourceDisagreementM }
}
