// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

import type {
	GeocodeBiasPoint as CoreAPIGeocodeBiasPoint,
	GeocodeRequest as CoreAPIGeocodeRequest,
	GeocodeResponse as CoreAPIGeocodeResponse,
} from "@mailwoman/api/operations/geocode/address"
import type { ReverseResponse as CoreAPIReverseResponse } from "@mailwoman/api/operations/reverse/point"
import type { AddressTree as CoreAddressTree } from "@mailwoman/core/decoder"
import type { StandardizedAddressProjection as CoreStandardizedAddressProjection } from "@mailwoman/core/geocode"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import type {
	AddressTree,
	GeocodeBiasPoint,
	GeocodeRequest,
	GeocodeResponse,
	ReverseResponse,
	StandardizedAddressProjection,
} from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import {
	createMailwomanAPIClient,
	createMailwomanGeocoderAPI,
	geocodeResponseToCarmenFeatures,
	MailwomanAPIError,
	type StampedGeocodeResponse,
} from "#api"

// Compile-time structural parity checks between self-contained Apache-2.0 wire types
// and `@mailwoman/api` / `@mailwoman/core`.
type AssertBidirectional<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never

const WIRE_TYPE_PARITY: readonly [
	AssertBidirectional<GeocodeResponse, CoreAPIGeocodeResponse>,
	AssertBidirectional<ReverseResponse, CoreAPIReverseResponse>,
	AssertBidirectional<GeocodeRequest, CoreAPIGeocodeRequest>,
	AssertBidirectional<GeocodeBiasPoint, CoreAPIGeocodeBiasPoint>,
	AssertBidirectional<AddressTree, CoreAddressTree>,
	AssertBidirectional<StandardizedAddressProjection, CoreStandardizedAddressProjection>,
] = [true, true, true, true, true, true]

const SAMPLE_TREE: AddressTree = {
	raw: "350 5th Ave, New York, NY 10118",
	roots: [
		{ tag: "house_number", value: "350", start: 0, end: 3, confidence: 0.99, children: [] },
		{ tag: "street", value: "5th Ave", start: 4, end: 11, confidence: 0.98, children: [] },
		{ tag: "locality", value: "New York", start: 13, end: 21, confidence: 0.99, children: [] },
		{ tag: "region", value: "NY", start: 23, end: 25, confidence: 0.99, children: [] },
		{ tag: "postcode", value: "10118", start: 26, end: 31, confidence: 0.99, children: [] },
	],
}

function sampleGeocodeResponse(overrides: Partial<StampedGeocodeResponse> = {}): StampedGeocodeResponse {
	return {
		input: "350 5th Ave, New York, NY 10118",
		components: {
			house_number: "350",
			street: "5th Ave",
			locality: "New York",
			region: "NY",
			postcode: "10118",
		},
		dropped_components: null,
		unfollowed_components: null,
		lat: 40.74844,
		lon: -73.98566,
		resolution_tier: "address_point",
		epistemic_status: "designated",
		derivation: null,
		entity: null,
		placement: "rooftop",
		rooftop: {
			localityNorm: "new york",
			postcode: "10118",
			placement: "rooftop",
			sourceRecordID: "NYC-100001",
		},
		coordinate_source: {
			source: "nyc:pad",
			release: "2026-08",
			source_snapshot_date: "2026-08-01",
		},
		uncertainty_m: 12,
		locality: "New York",
		region: "NY",
		postcode: "10118",
		house_number: "350",
		street: "5th Ave",
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "US",
		hierarchy: [
			{
				tag: "locality",
				value: "New York",
				name: "New York",
				lat: 40.7128,
				lon: -74.006,
				placeID: "wof:85977539",
				in_winner_lineage: true,
			},
		],
		candidates: [
			{
				name: "New York",
				tag: "locality",
				value: "New York",
				placetype: "locality",
				lat: 40.7128,
				lon: -74.006,
				countryCode: "US",
				placeID: "wof:85977539",
				score: 9.4,
			},
		],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: { region: "confirmed", country: "confirmed" },
		authoritative: null,
		tree: SAMPLE_TREE,
		support: null,
		engine: {
			version: "12.6.0",
			model: "v9.4.0",
		},
		...overrides,
	} as StampedGeocodeResponse
}

function sampleReverseResponse(): ReverseResponse & { engine?: { version: string; model: string } } {
	return {
		lat: 40.74844,
		lon: -73.98566,
		containment: "polygon",
		hierarchy: [
			{
				id: 85_977_539,
				name: "New York",
				placetype: "locality",
				country: "US",
				lat: 40.7128,
				lon: -74.006,
				distanceKm: 4.1,
			},
			{
				id: 85_688_543,
				name: "New York",
				placetype: "region",
				country: "US",
				lat: 42.9538,
				lon: -75.5268,
				distanceKm: 274.2,
			},
			{
				id: 85_633_793,
				name: "United States",
				placetype: "country",
				country: "US",
				lat: 39.8283,
				lon: -98.5795,
				distanceKm: 2055,
			},
		],
		engine: { version: "12.6.0", model: "v9.4.0" },
	}
}

describe("createMailwomanAPIClient", () => {
	it("maintains structural wire parity with @mailwoman/api and @mailwoman/core", () => {
		expect(WIRE_TYPE_PARITY.every(Boolean)).toBe(true)
	})

	it("posts /geocode with bias and include_tree, emits stages, and preserves diagnostic fields", async () => {
		const calls: Array<{ url: string; method: string; body: unknown; auth: string | null }> = []
		const stages: number[] = []

		const client = createMailwomanAPIClient({
			apiURL: "https://api.example.test",
			headers: { "x-mailwoman-token": "secret" },
			fetch: async (input, init) => {
				const headers = new Headers(init?.headers)

				calls.push({
					url: String(input),
					method: init?.method ?? "GET",
					body: tryParsingJSON(String(init?.body)),
					auth: headers.get("x-mailwoman-token"),
				})

				return Response.json(sampleGeocodeResponse())
			},
		})

		const bias = [{ lat: 40.74, lon: -73.99, weight: 1 }]

		const response = await client.geocode("350 5th Ave, New York, NY 10118", {
			bias,
			includeTree: true,
			onStage: (stage) => stages.push(stage),
		})

		expect(stages).toEqual([0, 1])

		expect(calls).toEqual([
			{
				url: "https://api.example.test/geocode",
				method: "POST",
				body: { address: "350 5th Ave, New York, NY 10118", bias, include_tree: true },
				auth: "secret",
			},
		])

		expect(response.tree).toEqual(SAMPLE_TREE)
		expect(response.engine).toEqual({ version: "12.6.0", model: "v9.4.0" })
		expect(response.coordinate_source?.source).toBe("nyc:pad")
		expect(response.rooftop?.placement).toBe("rooftop")
	})

	it("throws MailwomanAPIError on non-2xx and unreadable JSON bodies", async () => {
		const failingClient = createMailwomanAPIClient({
			apiURL: "https://api.example.test",
			fetch: async () => Response.json({ error: "rate limited", detail: "retry later" }, { status: 429 }),
		})

		await expect(failingClient.geocode("Paris")).rejects.toMatchObject({
			name: "MailwomanAPIError",
			route: "/geocode",
			status: 429,
			message: "/geocode answered 429: rate limited: retry later",
		})

		const badJSONClient = createMailwomanAPIClient({
			apiURL: "https://api.example.test",
			fetch: async () => new Response("<html>502 Bad Gateway</html>", { status: 502 }),
		})

		await expect(badJSONClient.geocode("Paris")).rejects.toBeInstanceOf(MailwomanAPIError)
	})

	it("posts /reverse and preserves containment and hierarchy", async () => {
		const calls: Array<{ url: string; body: unknown }> = []

		const client = createMailwomanAPIClient({
			apiURL: "https://api.example.test/",
			fetch: async (input, init) => {
				calls.push({ url: String(input), body: tryParsingJSON(String(init?.body)) })

				return Response.json(sampleReverseResponse())
			},
		})

		const response = await client.reverse(40.74844, -73.98566, { layers: ["locality", "country"], limit: 2 })

		expect(calls).toEqual([
			{
				url: "https://api.example.test/reverse",
				body: { lat: 40.74844, lon: -73.98566, layers: ["locality", "country"], limit: 2 },
			},
		])

		expect(response.containment).toBe("polygon")
		expect(response.hierarchy[0]?.name).toBe("New York")
	})

	it("queries GET /v1/autocomplete when autocompleteURL is set and returns [] when omitted", async () => {
		let fetchedURL = ""

		const withAutocomplete = createMailwomanAPIClient({
			apiURL: "https://api.example.test",
			autocompleteURL: "https://places.example.test",
			fetch: async (input) => {
				fetchedURL = String(input)

				return Response.json({
					query: "New Yo",
					suggestions: [
						{
							id: 85_977_539,
							value: "New York",
							label: "New York, NY",
							subtitle: "New York, United States",
							placetype: "locality",
							country: "US",
							lat: 40.7128,
							lon: -74.006,
						},
					],
				})
			},
		})

		const suggestions = await withAutocomplete.suggest("New Yo", {
			limit: 6,
			near: { lat: 40.7484, lon: -73.9857 },
			zoom: 11.4,
			country: "us",
		})

		expect(fetchedURL).toBe(
			"https://places.example.test/v1/autocomplete?q=New+Yo&limit=6&near=40.7484%2C-73.9857&zoom=11&country=US"
		)

		expect(suggestions).toHaveLength(1)
		expect(suggestions[0]?.value).toBe("New York")

		let fetchCalled = false

		const withoutAutocomplete = createMailwomanAPIClient({
			apiURL: "https://api.example.test",
			fetch: async () => {
				fetchCalled = true

				return Response.json({})
			},
		})

		await expect(withoutAutocomplete.suggest("New Yo")).resolves.toEqual([])
		expect(fetchCalled).toBe(false)
	})
})

describe("geocodeResponseToCarmenFeatures", () => {
	it("produces Carmen GeoJSON features carrying properties.mailwoman provenance and candidates", () => {
		const features = geocodeResponseToCarmenFeatures(sampleGeocodeResponse(), 5)

		expect(features).toHaveLength(2)

		expect(features[0]).toMatchObject({
			type: "Feature",
			place_type: ["address_point"],
			text: "350 5th Ave",
			center: [-73.98566, 40.74844],
			geometry: { type: "Point", coordinates: [-73.98566, 40.74844] },
			properties: {
				country_code: "US",
				postcode: "10118",
				mailwoman: {
					resolution_tier: "address_point",
					epistemic_status: "designated",
					placement: "rooftop",
					coordinate_source: { source: "nyc:pad", release: "2026-08", source_snapshot_date: "2026-08-01" },
					tree: SAMPLE_TREE,
					engine: { version: "12.6.0", model: "v9.4.0" },
				},
			},
		})

		expect(features[1]?.id).toBe("wof:85977539")
		expect(features[1]?.center).toEqual([-74.006, 40.7128])
	})

	it("deduplicates a gazetteer candidate whose coordinate matches the primary coordinate", () => {
		const localityResponse = sampleGeocodeResponse({
			resolution_tier: "admin",
			house_number: null,
			street: null,
			lat: 40.7128,
			lon: -74.006,
			coordinate_source: null,
			placement: undefined,
			rooftop: null,
		} as Partial<GeocodeResponse>)

		const features = geocodeResponseToCarmenFeatures(localityResponse, 5)
		expect(features).toHaveLength(1)
		expect(features[0]?.id).toBe("wof:85977539")
	})
})

describe("createMailwomanGeocoderAPI", () => {
	it("serves native forwardGeocode, reverseGeocode, and graceful empty getSuggestions without autocompleteURL", async () => {
		const api = createMailwomanGeocoderAPI({
			mode: "native",
			apiURL: "https://api.example.test",
			includeTree: true,
			fetch: async (input) => {
				const url = String(input)

				if (url.endsWith("/geocode")) return Response.json(sampleGeocodeResponse())

				if (url.endsWith("/reverse")) return Response.json(sampleReverseResponse())

				throw new Error(`Unexpected URL: ${url}`)
			},
		})

		const forward = await api.forwardGeocode({
			query: "350 5th Ave, New York, NY 10118",
			proximity: [-73.98, 40.75],
			limit: 3,
		})

		expect(forward.type).toBe("FeatureCollection")
		expect(forward.features[0]?.properties.mailwoman.resolution_tier).toBe("address_point")
		expect(forward.features[0]?.properties.mailwoman.tree).toEqual(SAMPLE_TREE)

		const reverse = await api.reverseGeocode!({ query: [-73.98566, 40.74844], limit: 2 })
		expect(reverse.features).toHaveLength(2)
		expect(reverse.features[0]?.text).toBe("New York")
		expect(reverse.features[0]?.properties.mailwoman.containment).toBe("polygon")

		const suggestions = await api.getSuggestions!({ query: "New Yo" })
		expect(suggestions).toEqual({ suggestions: [] })
	})

	it("serves Photon forwardGeocode, reverseGeocode, and getSuggestions over /api and /reverse", async () => {
		const seenURLs: string[] = []

		const api = createMailwomanGeocoderAPI({
			mode: "photon",
			apiURL: "https://photon.example.test",
			fetch: async (input) => {
				seenURLs.push(String(input))

				return Response.json({
					type: "FeatureCollection",
					features: [
						{
							type: "Feature",
							geometry: { type: "Point", coordinates: [2.3522, 48.8566] },
							properties: {
								osm_id: 7444,
								type: "city",
								name: "Paris",
								state: "Île-de-France",
								country: "France",
								countrycode: "FR",
								extent: [2.2241, 48.9022, 2.4699, 48.8156],
								mailwoman: {
									coordinate_source: { source: "ban:fr", release: "2026-08" },
								},
							},
						},
					],
				})
			},
		})

		const forward = await api.forwardGeocode({ query: "Paris", proximity: [2.35, 48.85], limit: 4 })
		expect(forward.features[0]?.text).toBe("Paris")
		expect(forward.features[0]?.bbox).toEqual([2.2241, 48.8156, 2.4699, 48.9022])
		expect(forward.features[0]?.properties.mailwoman.coordinate_source?.source).toBe("ban:fr")

		const suggestions = await api.getSuggestions!({ query: "Par", limit: 3 })
		expect(suggestions.suggestions[0]?.text).toContain("Paris")
		expect(suggestions.suggestions[0]?.placeId).toBe("photon:7444")

		const reverse = await api.reverseGeocode!({ query: [2.3522, 48.8566] })
		expect(reverse.features[0]?.text).toBe("Paris")
		expect(seenURLs.some((url) => url.includes("/api?"))).toBe(true)
		expect(seenURLs.some((url) => url.includes("/reverse?"))).toBe(true)
	})

	it("serves Nominatim forwardGeocode, reverseGeocode, and getSuggestions over /search and /reverse", async () => {
		const api = createMailwomanGeocoderAPI({
			mode: "nominatim",
			apiURL: "https://nominatim.example.test",
			countries: ["GB"],
			fetch: async (input) => {
				const url = String(input)

				if (url.includes("/reverse?")) {
					return Response.json({
						place_id: 901,
						lat: "51.503399",
						lon: "-0.127758",
						display_name: "10 Downing Street, London, SW1A 2AA, United Kingdom",
						boundingbox: ["51.503", "51.504", "-0.128", "-0.127"],
						type: "house",
						address: {
							house_number: "10",
							road: "Downing Street",
							city: "London",
							postcode: "SW1A 2AA",
							country_code: "gb",
							country: "United Kingdom",
						},
						mailwoman: {
							coordinate_source: { source: "os:open-uprn", release: "2026-07" },
						},
					})
				}

				return Response.json([
					{
						place_id: 901,
						lat: "51.503399",
						lon: "-0.127758",
						display_name: "10 Downing Street, London, SW1A 2AA, United Kingdom",
						boundingbox: ["51.503", "51.504", "-0.128", "-0.127"],
						type: "house",
						address: {
							house_number: "10",
							road: "Downing Street",
							city: "London",
							postcode: "SW1A 2AA",
							country_code: "gb",
							country: "United Kingdom",
						},
						mailwoman: {
							coordinate_source: { source: "os:open-uprn", release: "2026-07" },
						},
					},
				])
			},
		})

		const forward = await api.forwardGeocode({ query: "10 Downing Street, London" })
		expect(forward.features[0]?.bbox).toEqual([-0.128, 51.503, -0.127, 51.504])
		expect(forward.features[0]?.properties.mailwoman.coordinate_source?.source).toBe("os:open-uprn")

		const reverse = await api.reverseGeocode!({ query: [-0.127758, 51.503399] })
		expect(reverse.features[0]?.properties.postcode).toBe("SW1A 2AA")

		const suggestions = await api.getSuggestions!({ query: "10 Downing" })
		expect(suggestions.suggestions[0]?.placeId).toBe("nominatim:901")
	})

	it("delegates to custom local or browser providers", async () => {
		const api = createMailwomanGeocoderAPI({
			mode: "custom",
			provider: {
				async forwardGeocode(config) {
					return {
						type: "FeatureCollection",
						features: [
							{
								id: "local:1",
								type: "Feature",
								place_type: ["locality"],
								text: String(config.query),
								place_name: `${String(config.query)}, Local`,
								center: [139.6917, 35.6895],
								geometry: { type: "Point", coordinates: [139.6917, 35.6895] },
								properties: {
									mailwoman: {
										resolution_tier: "admin",
										epistemic_status: "designated",
									},
								},
							},
						],
					}
				},
			},
		})

		const result = await api.forwardGeocode({ query: "Tokyo" })
		expect(result.features[0]?.place_name).toBe("Tokyo, Local")
		await expect(api.getSuggestions!({ query: "Tok" })).resolves.toEqual({ suggestions: [] })
	})

	it("applies default bbox, types, language, and comma-separated countries options across backends", async () => {
		const photonURLs: URL[] = []

		const photon = createMailwomanGeocoderAPI({
			mode: "photon",
			apiURL: "https://photon.example.test",
			bbox: [-74.1, 40.6, -73.8, 40.9],
			types: "house,street",
			language: "fr",
			fetch: async (input) => {
				photonURLs.push(new URL(String(input)))

				return Response.json({ features: [] })
			},
		})

		await photon.forwardGeocode({ query: "Broadway" })
		expect(photonURLs[0]?.searchParams.get("bbox")).toBe("-74.1,40.6,-73.8,40.9")
		expect(photonURLs[0]?.searchParams.get("lang")).toBe("fr")
		expect(photonURLs[0]?.searchParams.getAll("layer")).toEqual(["house", "street"])

		const nominatimURLs: URL[] = []

		const nominatim = createMailwomanGeocoderAPI({
			mode: "nominatim",
			apiURL: "https://nominatim.example.test",
			countries: "us,ca",
			bbox: [-74.1, 40.6, -73.8, 40.9],
			language: ["de", "en"],
			fetch: async (input) => {
				nominatimURLs.push(new URL(String(input)))

				return Response.json([])
			},
		})

		await nominatim.forwardGeocode({ query: "Broadway" })
		expect(nominatimURLs[0]?.searchParams.get("countrycodes")).toBe("us,ca")
		expect(nominatimURLs[0]?.searchParams.get("viewbox")).toBe("-74.1,40.6,-73.8,40.9")
		expect(nominatimURLs[0]?.searchParams.get("accept-language")).toBe("de,en")
	})
})
