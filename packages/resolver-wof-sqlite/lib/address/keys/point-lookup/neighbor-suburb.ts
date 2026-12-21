// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Detail-row parsing, spatial spread checks, and bounded adjacent-suburb evaluation
 * helpers for {@link AddressKeyPointLookup}.
 */

import type { AddressPointLookup } from "@mailwoman/core/resolver"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import type { LatLonBounds } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { AddressKeyHit } from "#address/keys/lookup"
import type { AddressHitDetail } from "#address/keys/ranking"
import { streetLocaleForCountry } from "#labels/street/locale"
import { normalizeLocalityForKey, streetKeyRulesOf } from "#labels/street/normalize"

/**
 * Maximum distance in kilometers from the locality extent edge for adjacent-suburb recovery.
 *
 * Locked from dev data across 1,000 US metro pairs (p90 = 9.39 km) and 911 hard negatives.
 */
export const NEIGHBOR_SUBURB_MAX_DISTANCE_KM = 10

/**
 * Maximum pairwise coordinate spread in kilometers among candidates accepted by
 * adjacent-suburb recovery or postcode-locality conflict override.
 *
 * Locked from dev measurement across 279 multi-row same-building clusters (p95 = 0.46 km).
 */
export const NEIGHBOR_SUBURB_MAX_SPREAD_KM = 0.5

/**
 * Maximum rows fetched when expanding a saturated `key_subregion` or `key_region` key
 * so adjacent-suburb checks never treat a truncated list as unique.
 */
export const NEIGHBOR_SUBURB_EXPAND_CAP = 64

/**
 * Maximum distance in kilometers between a conflicting postcode hit and a unique
 * `key_locality` hit for `#resolvePostcodeLocalityConflict` to accept the locality hit.
 */
export const POSTCODE_CONFLICT_NEARBY_KM = 50

export interface RawDetailRow {
	address_id: number
	source_record_id?: string | null
	unit: string | null
	placement: string | null
	names: string
	postcode?: string | null
	external_ids?: string | null
	certified?: number | null
}

function parseExternalIDsJSON(raw: string | null | undefined): Record<string, string> | null {
	if (!raw) return null

	const parsed = tryParsingJSON<unknown>(raw)

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null

	const entries: Array<[string, string]> = []

	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (typeof value === "string" && value.trim()) {
			entries.push([key, value.trim()])
		}
	}

	return entries.length ? Object.fromEntries(entries) : null
}

function localityKeysFromNames(rawNames: string | null | undefined): string[] {
	if (!rawNames) return []

	const parsed = tryParsingJSON<Array<{ level?: string; value?: string }>>(rawNames)

	if (!Array.isArray(parsed)) return []

	const keys: string[] = []
	const seen = new Set<string>()

	for (const entry of parsed) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && typeof entry.value === "string") {
			const normalized = normalizeLocalityForKey(entry.value)

			if (normalized && !seen.has(normalized)) {
				seen.add(normalized)
				keys.push(normalized)
			}
		}
	}

	return keys
}

export function toAddressHitDetail(row: RawDetailRow): AddressHitDetail {
	const sourceRecordID =
		typeof row.source_record_id === "string" && row.source_record_id.trim() ? row.source_record_id.trim() : null

	const externalIDs = parseExternalIDsJSON(row.external_ids)
	const certified = row.certified === 1 || row.certified === 0 ? row.certified : null
	const localityKeys = localityKeysFromNames(row.names)
	const localityNorm = localityKeys[0] ?? null
	const postcode = typeof row.postcode === "string" && row.postcode.trim() ? row.postcode.trim() : null

	return {
		addressID: Number(row.address_id),
		unit: row.unit == null ? null : String(row.unit),
		placement: row.placement == null ? null : String(row.placement),
		...(sourceRecordID ? { sourceRecordID } : {}),
		...(externalIDs ? { externalIDs } : {}),
		...(certified != null ? { certified } : {}),
		...(localityNorm ? { localityNorm } : {}),
		...(postcode ? { postcode } : {}),
		...(localityKeys.length ? { localityKeys } : {}),
	}
}

export function distanceToBoundsKm(bounds: LatLonBounds, lat: number, lon: number): number {
	const clampedLat = Math.min(Math.max(lat, bounds.minLat), bounds.maxLat)
	const clampedLon = Math.min(Math.max(lon, bounds.minLon), bounds.maxLon)

	return haversine(lat, lon, clampedLat, clampedLon)
}

export function maxHitSpreadKm(hits: readonly AddressKeyHit[]): number {
	let maxSpread = 0

	for (let i = 0; i < hits.length; i++) {
		const left = hits[i]!

		for (let j = i + 1; j < hits.length; j++) {
			const right = hits[j]!
			const distance = haversine(left.lat, left.lon, right.lat, right.lon)

			if (distance > maxSpread) {
				maxSpread = distance
			}
		}
	}

	return maxSpread
}

export function minHitDistanceKm(hits: readonly AddressKeyHit[], near: { lat: number; lon: number }): number {
	let best = Number.POSITIVE_INFINITY

	for (const hit of hits) {
		const distance = haversine(near.lat, near.lon, hit.lat, hit.lon)

		if (distance < best) {
			best = distance
		}
	}

	return best
}

export function localityKeysAgree(queriedKeys: ReadonlySet<string>, candidateKey: string): boolean {
	if (queriedKeys.has(candidateKey)) return true

	for (const queried of queriedKeys) {
		if (queried.startsWith(`${candidateKey} `) || candidateKey.startsWith(`${queried} `)) {
			return true
		}
	}

	return false
}

/**
 * Reports whether two candidate rows declare completely disjoint locality sets,
 * indicating a multi-suburb collision rather than one building carrying both a
 * municipal city name and a USPS postal city name.
 */
function hasDisjointLocalityCollision(
	hits: readonly AddressKeyHit[],
	details: ReadonlyMap<number, AddressHitDetail>
): boolean {
	const sets: Array<ReadonlySet<string>> = []

	for (const hit of hits) {
		const keys = details.get(hit.addressID)?.localityKeys

		if (keys?.length) {
			sets.push(new Set(keys))
		}
	}

	if (sets.length <= 1) return false

	for (let i = 0; i < sets.length; i++) {
		const left = sets[i]!

		for (let j = i + 1; j < sets.length; j++) {
			const right = sets[j]!
			let shares = false

			for (const key of left) {
				if (right.has(key)) {
					shares = true

					break
				}
			}

			if (!shares) return true
		}
	}

	return false
}

/**
 * Evaluates `key_subregion` or `key_region` hits for bounded adjacent-suburb recovery
 * when the stated locality missed.
 *
 * Abstains on distances past {@link NEIGHBOR_SUBURB_MAX_DISTANCE_KM}, cluster spread past
 * {@link NEIGHBOR_SUBURB_MAX_SPREAD_KM}, or disjoint multi-suburb collisions.
 */
export function evaluateNeighborSuburbHits(
	hits: readonly AddressKeyHit[],
	details: ReadonlyMap<number, AddressHitDetail>,
	extent: LatLonBounds | null,
	near: { lat: number; lon: number } | null,
	requireStoredLocality: boolean
): { hits: AddressKeyHit[]; details: Map<number, AddressHitDetail>; distanceKm: number } | null {
	if (!extent && !near) return null

	const nearby: Array<{ hit: AddressKeyHit; distanceKm: number }> = []

	for (const hit of hits) {
		const distanceKm = extent
			? distanceToBoundsKm(extent, hit.lat, hit.lon)
			: haversine(near!.lat, near!.lon, hit.lat, hit.lon)

		if (distanceKm > NEIGHBOR_SUBURB_MAX_DISTANCE_KM) continue

		if (requireStoredLocality) {
			const detail = details.get(hit.addressID)

			if (!detail?.localityKeys?.length) continue
		}

		nearby.push({ hit, distanceKm })
	}

	if (!nearby.length) return null

	const nearbyHits = nearby.map((entry) => entry.hit)

	if (maxHitSpreadKm(nearbyHits) > NEIGHBOR_SUBURB_MAX_SPREAD_KM) return null

	if (hasDisjointLocalityCollision(nearbyHits, details)) return null

	const minDistanceKm = Math.min(...nearby.map((entry) => entry.distanceKm))
	const keptDetails = new Map<number, AddressHitDetail>()

	for (const hit of nearbyHits) {
		const detail = details.get(hit.addressID)

		if (detail) {
			keptDetails.set(hit.addressID, detail)
		}
	}

	return { hits: nearbyHits, details: keptDetails, distanceKm: minDistanceKm }
}

/**
 * Collects unique query locality forms, including composed `region + subregion` keys
 * where the country's street rules require them.
 */
export function collectQueryLocalities(
	query: {
		locality?: string | null
		localities?: readonly string[]
		region?: string | null
		subregion?: string | null
	},
	country: string
): string[] {
	const result: string[] = []
	const seen = new Set<string>()

	const push = (value: string | null | undefined) => {
		const trimmed = value?.trim()

		if (!trimmed || seen.has(trimmed)) return

		seen.add(trimmed)
		result.push(trimmed)
	}

	if (streetKeyRulesOf(streetLocaleForCountry(country)).localityFromRegionAndSubregion) {
		const loc = query.locality?.trim() || null
		const reg = query.region?.trim() || null
		const sub = query.subregion?.trim() || null

		if (loc && sub && !loc.endsWith(sub)) {
			push(`${loc}${sub}`)
		}

		if (reg && sub && !reg.endsWith(sub)) {
			push(`${reg}${sub}`)
		}

		if (reg && loc && !loc.startsWith(reg)) {
			push(`${reg}${loc}`)
		}
	}

	push(query.locality)

	for (const value of query.localities ?? []) {
		push(value)
	}

	return result
}

/**
 * Returns the explicit `near` point or the midpoint of `extent` or `bbox`.
 */
export function resolveNearPoint(
	query: Pick<Parameters<AddressPointLookup["find"]>[0], "near" | "bbox" | "extent">
): { lat: number; lon: number } | null {
	if (query.near) return query.near

	const box = query.extent ?? query.bbox

	if (!box) return null

	return {
		lat: (box.minLat + box.maxLat) / 2,
		lon: (box.minLon + box.maxLon) / 2,
	}
}
