// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file A forward geocode result as Nominatim's address block: the parse's component slots first, then the
 *   resolved ancestry labeled by tag, so a Japanese municipality is `city` and a prefecture `state`.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"

import type { NominatimAddressDetails, ResolvedAddress } from "#index"

/**
 * Resolved tag → Nominatim address key, for a forward result's `hierarchy`.
 */
export const TAG_TO_KEY: Record<string, keyof NominatimAddressDetails> = {
	locality: "city",
	municipality: "city",
	dependent_locality: "suburb",
	district: "suburb",
	subregion: "county",
	region: "state",
	prefecture: "state",
	country: "country",
}

function joinNonEmpty(...parts: Array<string | null | undefined>): string {
	return parts.filter((part) => part != null && part.length).join(", ")
}

/**
 * Map a forward geocode result (admin + coordinate) into the formatter's neutral shape.
 */
export function forwardToResolved(r: GeocodeResult): ResolvedAddress {
	const address: NominatimAddressDetails = {}

	if (r.locality) {
		address.city = r.locality
	}

	if (r.region) {
		address.state = r.region
	}

	if (r.postcode) {
		address.postcode = r.postcode
	}

	// The resolved ancestry fills what the slots didn't, most specific first, so the first name per key wins.
	for (const h of r.hierarchy) {
		const key = TAG_TO_KEY[h.tag]

		if (key && !address[key]) {
			address[key] = h.name || h.value
		}
	}

	return {
		lat: r.lat,
		lon: r.lon,
		address,
		displayName: joinNonEmpty(address.city, address.state, address.postcode, address.country) || r.input,
		coordinateSource: r.coordinate_source,
	}
}

/**
 * Runs forward geocoding across every requested ISO 3166-1 alpha-2 country code.
 *
 * Returns resolved hits up to `limit`, or an empty array immediately when `limit <= 0`.
 * Runs one unscoped lookup when `countrycodes` is absent or empty.
 */
export async function searchWithCountryCodes<T extends { lat: number | null; lon: number | null }>(
	query: string,
	countrycodes: readonly string[] | null | undefined,
	limit: number,
	geocode: (query: string, country?: string) => Promise<T>
): Promise<T[]> {
	if (limit <= 0) return []

	const normalized: string[] = []
	const seen = new Set<string>()

	for (const raw of countrycodes ?? []) {
		const code = raw.trim().toUpperCase()

		if (code && !seen.has(code)) {
			seen.add(code)
			normalized.push(code)
		}
	}

	if (!normalized.length) {
		const hit = await geocode(query, undefined)

		return hit.lat != null && hit.lon != null ? [hit] : []
	}

	const hits: T[] = []

	for (const code of normalized) {
		if (hits.length >= limit) break
		const hit = await geocode(query, code)

		if (hit.lat != null && hit.lon != null) {
			hits.push(hit)
		}
	}

	return hits
}
