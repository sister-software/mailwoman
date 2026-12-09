// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file End-to-end mocked HTTP integration tests for {@linkcode OSHybridGeocoderProvider}.
 *
 *   Exercises local-first abstention, non-GB short-circuiting, GB delegation to `OS Places API`,
 *   optional `OS Linked Identifiers API` enrichment, and fallback/error handling using only synthetic UK fixtures.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"

import {
	createOSHybridGeocoderProvider,
	createOSLinkedIdentifiersClient,
	createOSPlacesClient,
	OS_PLACES_ATTRIBUTION,
	OS_PLACES_LICENSE,
	OSAPIErrorCode,
	OSHybridFallbackPolicy,
	type OSHybridGeocodeQuery,
} from "#os"
import { type GeocodeAttempt, type GeocoderProvider, ProviderPlacement } from "#provider"

const SYNTHETIC_API_KEY = "synthetic-os-hybrid-key"
const SYNTHETIC_UPRN = "100099900001"
const SYNTHETIC_UDPRN = "99900001"
const SYNTHETIC_USRN = "99900001"
const SYNTHETIC_TOID = "osgb1000000999001"

const FIXED_CLOCK = { now: () => Date.UTC(2026, 11, 9, 10, 30, 0) }

function attempt(): GeocodeAttempt {
	return { signal: new AbortController().signal, onStage: () => {} }
}

function makeGeocodeResult(fields: Partial<GeocodeResult> & Pick<GeocodeResult, "input">): GeocodeResult {
	return {
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: null,
		lon: null,
		resolution_tier: "admin",
		epistemic_status: "observed",
		derivation: null,
		entity: null,
		rooftop: null,
		coordinate_source: null,
		uncertainty_m: null,
		locality: null,
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: null,
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		...fields,
	}
}

let server: Server
let baseURL: string
let httpCalls: Array<{ pathname: string; query: string | null }> = []
let omitTOIDInPlaces = false
let overrideHandler: ((req: IncomingMessage, res: ServerResponse, url: URL) => boolean) | null = null

beforeAll(async () => {
	server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1")

		httpCalls.push({
			pathname: url.pathname,
			query: url.searchParams.get("query") ?? url.searchParams.get("postcode"),
		})

		if (overrideHandler?.(req, res, url)) return

		if (req.headers["key"] !== SYNTHETIC_API_KEY) {
			res.writeHead(401, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ fault: { faultstring: "Invalid ApiKey" } }))

			return
		}

		if (url.pathname === "/search/places/v1/find" || url.pathname === "/search/places/v1/postcode") {
			const dpa: Record<string, unknown> = {
				UPRN: SYNTHETIC_UPRN,
				UDPRN: SYNTHETIC_UDPRN,
				ADDRESS: "42, FICTIONAL MEADOW CLOSE, EXAMPLETON, EX1 1AA",
				BUILDING_NUMBER: "42",
				THOROUGHFARE_NAME: "FICTIONAL MEADOW CLOSE",
				POST_TOWN: "EXAMPLETON",
				POSTCODE: "EX1 1AA",
				LAT: 50.7184,
				LNG: -3.5339,
				CLASSIFICATION_CODE: "RD02",
				MATCH: 1,
				MATCH_DESCRIPTION: "EXACT",
			}

			if (!omitTOIDInPlaces) {
				dpa["TOPOGRAPHY_LAYER_TOID"] = SYNTHETIC_TOID
			}

			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					header: {
						uri: url.href,
						query: url.searchParams.get("query") ?? url.searchParams.get("postcode"),
						offset: 0,
						totalresults: 1,
						dataset: "DPA,LPI",
						epoch: "112",
						output_srs: "WGS84",
					},
					results: [{ DPA: dpa }],
				})
			)

			return
		}

		if (url.pathname === `/search/links/v1/featureTypes/BLPU/${SYNTHETIC_UPRN}`) {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					linkedIdentifier: {
						identifier: SYNTHETIC_UPRN,
						identifierType: "UPRN",
						featureType: "BLPU",
						correlations: [
							{
								correlationMethodIdentifier: "BLPU_UPRN_TopographicArea_TOID_9",
								correlatedFeatureType: "TopographicArea",
								correlatedIdentifierType: "TOID",
								correlatedIdentifiers: [{ identifier: SYNTHETIC_TOID, confidence: "Primary" }],
							},
							{
								correlationMethodIdentifier: "BLPU_UPRN_Street_USRN_11",
								correlatedFeatureType: "Street",
								correlatedIdentifierType: "USRN",
								correlatedIdentifiers: [{ identifier: SYNTHETIC_USRN, confidence: "Primary" }],
							},
						],
					},
				})
			)

			return
		}

		res.writeHead(404, { "Content-Type": "application/json" })
		res.end(stringifyJSON({ error: "not found" }))
	})

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve)
	})

	const { port } = server.address() as AddressInfo
	baseURL = `http://127.0.0.1:${port}`
})

afterAll(async () => {
	await new Promise<void>((resolve, reject) => {
		server.close((error) => (error ? reject(error) : resolve()))
	})
})

beforeEach(() => {
	httpCalls = []
	omitTOIDInPlaces = false
	overrideHandler = null
})

function stubLocalProvider(
	responder: (query: OSHybridGeocodeQuery) => GeocodeResult
): GeocoderProvider<OSHybridGeocodeQuery, GeocodeResult> {
	return {
		id: "mailwoman-local",
		placement: ProviderPlacement.Local,
		isReady: () => true,
		geocode: vi.fn(async (query) => responder(query)),
	}
}

describe("OSHybridGeocoderProvider", () => {
	test("short-circuits non-address abstentions locally with zero OS HTTP requests", async () => {
		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				intent_markers: [
					{
						kind: "vague",
						code: QueryIntentCode.NonAddressInput,
						mechanism: "non_address:keyboard_mash",
						message: "Keyboard-mash gibberish.",
						evidence: { reason: "keyboard_mash" },
					},
				],
			})
		)

		const provider = createOSHybridGeocoderProvider({ local, placesClient })
		const result = await provider.geocode({ input: "asdfghjkl", countryHint: "GB" }, attempt())

		expect(httpCalls).toHaveLength(0)
		expect(result.lat).toBeNull()
		expect(result.intent_markers[0]?.code).toBe(QueryIntentCode.NonAddressInput)
	})

	test("resolves non-GB countries locally with zero OS HTTP requests", async () => {
		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				lat: 48.8566,
				lon: 2.3522,
				resolution_tier: "address_point",
				countryCode: "FR",
				house_number: "10",
				street: "Rue de Rivoli",
				postcode: "75004",
				locality: "Paris",
				coordinate_source: { source: "ban:fr", release: "2026-11-01" },
				components: { house_number: "10", street: "Rue de Rivoli", postcode: "75004", locality: "Paris" },
			})
		)

		const provider = createOSHybridGeocoderProvider({ local, placesClient })
		const result = await provider.geocode({ input: "10 Rue de Rivoli, 75004 Paris", countryHint: "GB" }, attempt())

		expect(httpCalls).toHaveLength(0)
		expect(result.countryCode).toBe("FR")
		expect(result.coordinate_source?.source).toBe("ban:fr")
		expect(result.lat).toBe(48.8566)
	})

	test("delegates GB queries to OS Places API and populates rooftop external IDs and OS provenance", async () => {
		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				lat: 50.718,
				lon: -3.533,
				resolution_tier: "postcode",
				countryCode: "GB",
				house_number: "42",
				street: "Fictional Meadow Close",
				locality: "Exampleton",
				postcode: "EX1 1AA",
				components: {
					house_number: "42",
					street: "Fictional Meadow Close",
					locality: "Exampleton",
					postcode: "EX1 1AA",
				},
			})
		)

		const provider = createOSHybridGeocoderProvider({ local, placesClient, clock: FIXED_CLOCK })

		const result = await provider.geocode({ input: "42 Fictional Meadow Close, Exampleton, EX1 1AA" }, attempt())

		expect(httpCalls).toEqual([
			{ pathname: "/search/places/v1/find", query: "42 Fictional Meadow Close, Exampleton, EX1 1AA" },
		])

		expect(result.lat).toBe(50.7184)
		expect(result.lon).toBe(-3.5339)
		expect(result.resolution_tier).toBe("address_point")
		expect(result.epistemic_status).toBe("designated")

		expect(result.rooftop).toEqual({
			localityNorm: "exampleton",
			postcode: "EX1 1AA",
			sourceRecordID: SYNTHETIC_UPRN,
			externalIDs: {
				uprn: SYNTHETIC_UPRN,
				udprn: SYNTHETIC_UDPRN,
				toid: SYNTHETIC_TOID,
			},
		})

		expect(result.coordinate_source).toEqual({
			source: "OS Places API (DPA)",
			release: "112",
		})

		expect(result.authoritative).toMatchObject({
			provider: "OS Places API",
			status: "matched",
			license: OS_PLACES_LICENSE,
			attribution: OS_PLACES_ATTRIBUTION,
			dataset_version: "112",
			retrieved_at: "2026-12-09T10:30:00Z",
			error: null,
		})
	})

	test("optionally enriches missing USRN and TOID via OS Linked Identifiers API", async () => {
		omitTOIDInPlaces = true

		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })
		await using linkedIdentifiersClient = createOSLinkedIdentifiersClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				countryCode: "GB",
				venue: "Noisy Shopfront",
				house_number: "42",
				street: "Fictional Meadow Close",
				locality: "Exampleton",
				postcode: "EX1 1AA",
				components: {
					venue: "Noisy Shopfront",
					house_number: "42",
					street: "Fictional Meadow Close",
					locality: "Exampleton",
					postcode: "EX1 1AA",
				},
			})
		)

		const provider = createOSHybridGeocoderProvider({
			local,
			placesClient,
			linkedIdentifiersClient,
			enrichLinkedIdentifiers: true,
			useParsedAddressQuery: true,
			clock: FIXED_CLOCK,
		})

		const result = await provider.geocode(
			{ input: "Noisy Shopfront, 42 Fictional Meadow Close, Exampleton, EX1 1AA" },
			attempt()
		)

		expect(httpCalls).toEqual([
			{ pathname: "/search/places/v1/find", query: "42 Fictional Meadow Close, Exampleton, EX1 1AA" },
			{ pathname: `/search/links/v1/featureTypes/BLPU/${SYNTHETIC_UPRN}`, query: null },
		])

		expect(result.rooftop?.externalIDs).toEqual({
			uprn: SYNTHETIC_UPRN,
			udprn: SYNTHETIC_UDPRN,
			usrn: SYNTHETIC_USRN,
			toid: SYNTHETIC_TOID,
		})

		expect(result.authoritative?.matches?.[0]?.object_ids).toEqual({
			uprn: SYNTHETIC_UPRN,
			udprn: SYNTHETIC_UDPRN,
			usrn: SYNTHETIC_USRN,
			toid: SYNTHETIC_TOID,
		})
	})

	test("routes pure GB postcode inputs to /search/places/v1/postcode", async () => {
		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				countryCode: "GB",
				postcode: "EX1 1AA",
				components: { postcode: "EX1 1AA" },
			})
		)

		const provider = createOSHybridGeocoderProvider({ local, placesClient })
		await provider.geocode({ input: "EX1 1AA" }, attempt())

		expect(httpCalls).toEqual([{ pathname: "/search/places/v1/postcode", query: "EX1 1AA" }])
	})

	test("obeys fallbackOnError for 401, 429, 503, and timeout without inventing coordinates", async () => {
		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				lat: 50.718,
				lon: -3.533,
				resolution_tier: "postcode",
				countryCode: "GB",
				postcode: "EX1 1AA",
				coordinate_source: { source: "openstreetmap:gb", release: "2026-11-01" },
				components: { street: "Fictional Meadow Close", postcode: "EX1 1AA" },
			})
		)

		const failureScenarios: Array<{
			name: string
			expectedCode: OSAPIErrorCode
			setup: () => void
		}> = [
			{
				name: "401 Unauthorized",
				expectedCode: OSAPIErrorCode.Unauthorized,
				setup: () => {
					overrideHandler = (_req, res) => {
						res.writeHead(401, { "Content-Type": "application/json" })
						res.end(stringifyJSON({ fault: { faultstring: "Invalid ApiKey" } }))

						return true
					}
				},
			},
			{
				name: "429 Rate Limited",
				expectedCode: OSAPIErrorCode.RateLimited,
				setup: () => {
					overrideHandler = (_req, res) => {
						res.writeHead(429, { "Content-Type": "application/json" })
						res.end(stringifyJSON({ fault: { faultstring: "Rate limit exceeded" } }))

						return true
					}
				},
			},
			{
				name: "503 Server Error",
				expectedCode: OSAPIErrorCode.ServerError,
				setup: () => {
					overrideHandler = (_req, res) => {
						res.writeHead(503, { "Content-Type": "application/json" })
						res.end(stringifyJSON({ fault: { faultstring: "Service unavailable" } }))

						return true
					}
				},
			},
			{
				name: "Timeout",
				expectedCode: OSAPIErrorCode.Timeout,
				setup: () => {
					overrideHandler = (_req, res) => {
						setTimeout(() => {
							if (!res.writableEnded) {
								res.writeHead(200, { "Content-Type": "application/json" })
								res.end("{}")
							}
						}, 250)

						return true
					}
				},
			},
		]

		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL, timeoutMs: 80 })

		const throwingProvider = createOSHybridGeocoderProvider({
			local,
			placesClient,
			fallbackOnError: OSHybridFallbackPolicy.Throw,
		})

		const fallbackProvider = createOSHybridGeocoderProvider({
			local,
			placesClient,
			fallbackOnError: OSHybridFallbackPolicy.Local,
			clock: FIXED_CLOCK,
		})

		for (const scenario of failureScenarios) {
			scenario.setup()

			await expect(
				throwingProvider.geocode({ input: "42 Fictional Meadow Close, EX1 1AA" }, attempt()),
				scenario.name
			).rejects.toMatchObject({
				name: "OSAPIError",
				code: scenario.expectedCode,
			})

			const fallback = await fallbackProvider.geocode({ input: "42 Fictional Meadow Close, EX1 1AA" }, attempt())

			expect(fallback.lat, scenario.name).toBe(50.718)
			expect(fallback.lon, scenario.name).toBe(-3.533)
			expect(fallback.coordinate_source?.source, scenario.name).toBe("openstreetmap:gb")

			expect(fallback.authoritative, scenario.name).toMatchObject({
				provider: "OS Places API",
				status: "transport_error",
				matches: null,
				license: null,
				attribution: null,
			})

			expect(fallback.authoritative?.error, scenario.name).toBeTruthy()
		}
	})

	test("throws typed OSAPIError on malformed JSON even when fallbackOnError is local", async () => {
		overrideHandler = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end("{ malformed json")

			return true
		}

		await using placesClient = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const local = stubLocalProvider(({ input }) =>
			makeGeocodeResult({
				input,
				countryCode: "GB",
				components: { street: "Fictional Meadow Close", postcode: "EX1 1AA" },
			})
		)

		const provider = createOSHybridGeocoderProvider({
			local,
			placesClient,
			fallbackOnError: OSHybridFallbackPolicy.Local,
		})

		await expect(provider.geocode({ input: "42 Fictional Meadow Close, EX1 1AA" }, attempt())).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.InvalidResponse,
		})
	})
})
