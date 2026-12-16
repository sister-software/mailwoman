// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	CarmenFeatureCollection,
	CarmenGeoJSONFeature,
	CustomGeocoderProvider,
	MapLibreGeocoderAPIConfig,
} from "@mailwoman/maplibre-geocoder/api"

/**
 * Curated Carmen GeoJSON fixtures used by the offline-safe interactive demo on
 * `/guides/maplibre-geocoder`, carrying realistic `properties.mailwoman` provenance.
 */
export const DEMO_FEATURES: readonly CarmenGeoJSONFeature[] = [
	{
		id: "wof:85977539",
		type: "Feature",
		place_type: ["address_point"],
		relevance: 1,
		text: "350 5th Ave",
		place_name: "350 5th Ave, New York, NY 10118, US",
		center: [-73.98566, 40.74844],
		geometry: { type: "Point", coordinates: [-73.98566, 40.74844] },
		properties: {
			country_code: "US",
			locality: "New York",
			region: "NY",
			postcode: "10118",
			street: "5th Ave",
			house_number: "350",
			placetype: "address_point",
			subtitle: "New York, NY 10118, US",
			mailwoman: {
				resolution_tier: "address_point",
				epistemic_status: "designated",
				placement: "rooftop",
				coordinate_source: { source: "nyc:pad", release: "2026-08" },
				uncertainty_m: 12,
				components: {
					house_number: "350",
					street: "5th Ave",
					locality: "New York",
					region: "NY",
					postcode: "10118",
				},
			},
		},
	},
	{
		id: "wof:101750367",
		type: "Feature",
		place_type: ["address_point"],
		relevance: 0.98,
		text: "10 Downing Street",
		place_name: "10 Downing Street, London, SW1A 2AA, GB",
		center: [-0.12776, 51.5034],
		geometry: { type: "Point", coordinates: [-0.12776, 51.5034] },
		properties: {
			country_code: "GB",
			locality: "London",
			postcode: "SW1A 2AA",
			street: "Downing Street",
			house_number: "10",
			placetype: "address_point",
			subtitle: "London, SW1A 2AA, GB",
			mailwoman: {
				resolution_tier: "address_point",
				epistemic_status: "designated",
				placement: "entrance",
				coordinate_source: { source: "os:open-uprn", release: "2026-07" },
				uncertainty_m: 8,
				components: {
					house_number: "10",
					street: "Downing Street",
					locality: "London",
					postcode: "SW1A 2AA",
				},
			},
		},
	},
	{
		id: "wof:101751119",
		type: "Feature",
		place_type: ["address_point"],
		relevance: 0.96,
		text: "55 Rue du Faubourg Saint-Honoré",
		place_name: "55 Rue du Faubourg Saint-Honoré, 75008 Paris, FR",
		center: [2.3167, 48.8704],
		geometry: { type: "Point", coordinates: [2.3167, 48.8704] },
		properties: {
			country_code: "FR",
			locality: "Paris",
			postcode: "75008",
			street: "Rue du Faubourg Saint-Honoré",
			house_number: "55",
			placetype: "address_point",
			subtitle: "75008 Paris, FR",
			mailwoman: {
				resolution_tier: "address_point",
				epistemic_status: "designated",
				placement: "entrance",
				coordinate_source: { source: "ban:fr", release: "2026-08" },
				uncertainty_m: 6,
				components: {
					house_number: "55",
					street: "Rue du Faubourg Saint-Honoré",
					postcode: "75008",
					locality: "Paris",
				},
			},
		},
	},
	{
		id: "wof:102030871",
		type: "Feature",
		place_type: ["venue"],
		relevance: 0.94,
		text: "Tokyo Tower",
		place_name: "Tokyo Tower, 4-2-8 Shibakoen, Minato-ku, Tokyo 105-0011, JP",
		center: [139.74543, 35.65858],
		geometry: { type: "Point", coordinates: [139.74543, 35.65858] },
		properties: {
			country_code: "JP",
			locality: "Tokyo",
			postcode: "105-0011",
			placetype: "venue",
			subtitle: "Minato-ku, Tokyo 105-0011, JP",
			mailwoman: {
				resolution_tier: "venue",
				epistemic_status: "observed",
				placement: "rooftop",
				coordinate_source: { source: "wikidata", release: null },
				uncertainty_m: 25,
				components: {
					venue: "Tokyo Tower",
					locality: "Tokyo",
					postcode: "105-0011",
				},
			},
		},
	},
	{
		id: "wof:101933001",
		type: "Feature",
		place_type: ["venue"],
		relevance: 0.92,
		text: "Sydney Opera House",
		place_name: "Sydney Opera House, Bennelong Point, Sydney NSW 2000, AU",
		center: [151.2153, -33.8568],
		geometry: { type: "Point", coordinates: [151.2153, -33.8568] },
		properties: {
			country_code: "AU",
			locality: "Sydney",
			region: "NSW",
			postcode: "2000",
			placetype: "venue",
			subtitle: "Sydney NSW 2000, AU",
			mailwoman: {
				resolution_tier: "venue",
				epistemic_status: "designated",
				placement: "rooftop",
				coordinate_source: { source: "gnaf:au", release: "2026-08" },
				uncertainty_m: 15,
				components: {
					venue: "Sydney Opera House",
					locality: "Sydney",
					region: "NSW",
					postcode: "2000",
				},
			},
		},
	},
	{
		id: "wof:101748799",
		type: "Feature",
		place_type: ["address_point"],
		relevance: 0.9,
		text: "Platz der Republik 1",
		place_name: "Platz der Republik 1, 11011 Berlin, DE",
		center: [13.37619, 52.51862],
		geometry: { type: "Point", coordinates: [13.37619, 52.51862] },
		properties: {
			country_code: "DE",
			locality: "Berlin",
			postcode: "11011",
			street: "Platz der Republik",
			house_number: "1",
			placetype: "address_point",
			subtitle: "11011 Berlin, DE",
			mailwoman: {
				resolution_tier: "address_point",
				epistemic_status: "designated",
				placement: "rooftop",
				coordinate_source: { source: "alkis:de-be", release: "2026-07" },
				uncertainty_m: 10,
				components: {
					street: "Platz der Republik",
					house_number: "1",
					postcode: "11011",
					locality: "Berlin",
				},
			},
		},
	},
]

function matchFixtures(query: string, limit: number): CarmenGeoJSONFeature[] {
	const needle = query.trim().toLowerCase()

	if (!needle) return []

	const tokens = needle.split(/\s+/u).filter((token) => token.length > 0)

	const scored = DEMO_FEATURES.map((feature) => {
		const haystack = `${feature.text} ${feature.place_name} ${feature.properties.country_code ?? ""}`.toLowerCase()
		const matchedTokens = tokens.filter((token) => haystack.includes(token)).length

		if (matchedTokens === 0) return null

		const exactBonus = haystack.startsWith(needle) ? 2 : haystack.includes(needle) ? 1 : 0

		return { feature, score: matchedTokens + exactBonus }
	})
		.filter((entry): entry is { feature: CarmenGeoJSONFeature; score: number } => entry != null)
		.toSorted((a, b) => b.score - a.score)

	return scored.slice(0, limit).map((entry) => entry.feature)
}

/**
 * Create an instant, zero-network provider backed by {@link DEMO_FEATURES}.
 */
export function createDemoGeocoderProvider(): CustomGeocoderProvider {
	return {
		async forwardGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
			const query = typeof config.query === "string" ? config.query : ""

			return {
				type: "FeatureCollection",
				features: matchFixtures(query, config.limit ?? 5),
			}
		},

		async getSuggestions(config: MapLibreGeocoderAPIConfig) {
			const query = typeof config.query === "string" ? config.query : ""
			const features = matchFixtures(query, config.limit ?? 5)

			return {
				suggestions: features.map((feature) => ({
					text: feature.place_name,
					placeId: feature.id,
					...(feature.properties.subtitle ? { subtitle: feature.properties.subtitle } : {}),
					...(feature.properties.placetype ? { placetype: feature.properties.placetype } : {}),
					center: feature.center,
					...(feature.properties.country_code ? { countryCode: feature.properties.country_code } : {}),
				})),
			}
		},
	}
}
