// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-DOM typed Mailwoman HTTP API client and MapLibre GL Geocoder adapter.
 *
 * Exposes {@link createMailwomanAPIClient} for direct `/geocode`, `/reverse`, and `/v1/autocomplete`
 * calls, and {@link createMailwomanGeocoderAPI} implementing the MapLibre GL Geocoder API
 * contract across `native`, `photon`, `nominatim`, and custom local/browser backends.
 */

import type { GeocodeBiasPoint, GeocodeRequest, GeocodeResponse } from "@mailwoman/api/operations/geocode/address"
import type { ReverseResponse } from "@mailwoman/api/operations/reverse/point"
import type { AddressTree } from "@mailwoman/core/decoder"
import type { AuthoritativeAssertion, CoordinateSource, GeocodeCandidate, Rooftop } from "@mailwoman/core/geocode"
import type { EngineStamp } from "@mailwoman/core/license"
import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { isPresent } from "@mailwoman/core/values/objects"

import {
	BBOX_2D_LENGTH,
	formatCarmenLabel,
	projectNominatimResult,
	type NominatimResultWire,
	projectPhotonResult,
	type PhotonFeatureWire,
} from "#backends"

/**
 * Progress labels reported through {@link MailwomanGeocodeOptions.onStage} for a `/geocode` call.
 */
export const REMOTE_GEOCODE_STAGE_LABELS = [
	"Sending the address to the geocoder API…",
	"Reading the response…",
] as const

/**
 * Native `/geocode` response with the optional hosted engine stamp.
 */
export type StampedGeocodeResponse = GeocodeResponse & { engine?: EngineStamp }

/**
 * Native `/reverse` response with the optional hosted engine stamp.
 */
export type StampedReverseResponse = ReverseResponse & { engine?: EngineStamp }

/**
 * Error raised when a Mailwoman HTTP endpoint answers with a non-2xx status
 * or a body that cannot be parsed as JSON.
 */
export class MailwomanAPIError extends Error {
	readonly route: string
	readonly status: number

	constructor(route: string, status: number, detail: string) {
		super(`${route} answered ${status}: ${detail}`)
		this.name = "MailwomanAPIError"
		this.route = route
		this.status = status
	}
}

/**
 * Configuration for {@link createMailwomanAPIClient}.
 */
export interface MailwomanAPIClientOptions {
	/**
	 * Base URL of the native Mailwoman API server (for example `https://api.mailwoman.post/`).
	 */
	apiURL: string | URL
	/**
	 * Optional base URL of the gazetteer autocomplete endpoint serving `GET /v1/autocomplete`
	 * (for example `https://places.mailwoman.post/`).
	 *
	 * Standalone `mailwoman serve` exposes no `/v1/autocomplete` route.
	 * When omitted, {@link MailwomanAPIClient.suggest} returns an empty array.
	 */
	autocompleteURL?: string | URL | null
	/**
	 * Optional extra headers attached to every request, such as authentication tokens.
	 */
	headers?: Readonly<Record<string, string>>
	/**
	 * Optional `fetch` implementation override for custom runtimes and tests.
	 */
	fetch?: typeof globalThis.fetch
}

/**
 * Per-request options for {@link MailwomanAPIClient.geocode}.
 */
export interface MailwomanGeocodeOptions {
	bias?: readonly GeocodeBiasPoint[]
	includeTree?: boolean
	inputMode?: GeocodeRequest["input_mode"]
	parent?: GeocodeRequest["parent"]
	outcomeHint?: string
	outcomeFilter?: readonly string[]
	includePositions?: boolean
	positionPreference?: GeocodeRequest["position_preference"]
	profile?: GeocodeRequest["profile"]
	includeStandardized?: boolean
	postalStandard?: GeocodeRequest["postal_standard"]
	allowOSMStandardization?: boolean
	onStage?: (stage: number) => void
	signal?: AbortSignal
}

/**
 * Per-request options for {@link MailwomanAPIClient.reverse}.
 */
export interface MailwomanReverseOptions {
	layers?: readonly string[]
	limit?: number
	signal?: AbortSignal
}

/**
 * Per-request options for {@link MailwomanAPIClient.suggest}.
 */
export interface MailwomanAutocompleteOptions {
	limit?: number
	near?: { lat: number; lon: number }
	zoom?: number
	country?: string
	sourceOrder?: string
	headers?: Readonly<Record<string, string>>
	signal?: AbortSignal
}

/**
 * One prefix suggestion returned by `GET /v1/autocomplete`.
 */
export interface MailwomanAutocompleteSuggestion {
	id: number
	value: string
	label?: string
	subtitle?: string
	kind?: string
	placetype: string
	country?: string
	lat: number
	lon: number
	rank?: number
	matchedAlias?: string
	source?: string
	action?: "select" | "refine"
}

/**
 * Typed HTTP client for Mailwoman's native `/geocode`, `/reverse`, and `/v1/autocomplete` routes.
 */
export interface MailwomanAPIClient {
	readonly apiURL: URL
	readonly autocompleteURL: URL | null
	geocode(address: string, options?: MailwomanGeocodeOptions): Promise<StampedGeocodeResponse>
	reverse(lat: number, lon: number, options?: MailwomanReverseOptions): Promise<StampedReverseResponse>
	suggest(query: string, options?: MailwomanAutocompleteOptions): Promise<MailwomanAutocompleteSuggestion[]>
}

/**
 * Mailwoman provenance and diagnostic payload attached to `feature.properties.mailwoman`.
 */
export interface MailwomanFeatureMetadata {
	resolution_tier?: GeocodeResponse["resolution_tier"] | null
	epistemic_status?: GeocodeResponse["epistemic_status"] | null
	coordinate_source?: CoordinateSource | null
	placement?: GeocodeResponse["placement"] | null
	components?: Partial<Record<string, string>>
	uncertainty_m?: number | null
	rooftop?: Rooftop | null
	authoritative?: AuthoritativeAssertion | null
	tree?: AddressTree | null
	engine?: EngineStamp | null
	attribution?: GeocodeResponse["attribution"] | string | null
	containment?: ReverseResponse["containment"] | null
	hierarchy?: ReverseResponse["hierarchy"] | GeocodeResponse["hierarchy"]
	place_id?: string | number | null
	score?: number | null
	standardized?: GeocodeResponse["standardized"] | null
}

/**
 * Properties object on a {@link CarmenGeoJSONFeature}.
 */
export interface CarmenFeatureProperties {
	mailwoman: MailwomanFeatureMetadata
	country_code?: string | null
	locality?: string | null
	region?: string | null
	postcode?: string | null
	street?: string | null
	house_number?: string | null
	placetype?: string | null
	subtitle?: string | null
	[key: string]: unknown
}

/**
 * Carmen GeoJSON feature returned by {@link MapLibreGeocoderAPI.forwardGeocode}
 * and {@link MapLibreGeocoderAPI.reverseGeocode}.
 */
export interface CarmenGeoJSONFeature {
	id: string
	type: "Feature"
	place_type: string[]
	relevance?: number
	text: string
	place_name: string
	center: [number, number]
	bbox?: [number, number, number, number]
	geometry: {
		type: "Point"
		coordinates: [number, number]
	}
	properties: CarmenFeatureProperties
}

/**
 * Carmen GeoJSON `FeatureCollection` returned by {@link MapLibreGeocoderAPI}.
 */
export interface CarmenFeatureCollection {
	type: "FeatureCollection"
	features: CarmenGeoJSONFeature[]
}

/**
 * One type-ahead suggestion returned by {@link MapLibreGeocoderAPI.getSuggestions}.
 */
export interface MapLibreGeocoderSuggestion {
	text: string
	// oxlint-disable-next-line sister-software/no-title-case-acronym -- @maplibre/maplibre-gl-geocoder Suggestion wire key
	placeId?: string
	subtitle?: string
	placetype?: string
	center?: [number, number]
	countryCode?: string
	kind?: string
	source?: string
	action?: "select" | "refine"
}

/**
 * Response envelope returned by {@link MapLibreGeocoderAPI.getSuggestions}.
 */
export interface MapLibreGeocoderSuggestionsResponse {
	suggestions: MapLibreGeocoderSuggestion[]
}

/**
 * Query configuration accepted by {@link MapLibreGeocoderAPI} methods,
 * matching the MapLibre GL Geocoder query shape.
 */
export interface MapLibreGeocoderAPIConfig {
	query: string | [number, number] | { lat: number; lon: number }
	limit?: number
	proximity?: [number, number] | { longitude: number; latitude: number } | null
	bbox?: [number, number, number, number]
	countries?: string | readonly string[]
	language?: string | readonly string[]
	types?: string | readonly string[]
	signal?: AbortSignal
}

/**
 * Structural equivalent of the MapLibre GL Geocoder API interface.
 */
export interface MapLibreGeocoderAPI {
	forwardGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection>
	reverseGeocode?(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection>
	getSuggestions?(config: MapLibreGeocoderAPIConfig): Promise<MapLibreGeocoderSuggestionsResponse>
}

/**
 * Supported backend protocols for {@link createMailwomanGeocoderAPI}.
 */
export const GeocoderBackendMode = {
	Native: "native",
	Photon: "photon",
	Nominatim: "nominatim",
	Custom: "custom",
} as const

/**
 * One of the {@link GeocoderBackendMode} values.
 */
export type GeocoderBackendMode = (typeof GeocoderBackendMode)[keyof typeof GeocoderBackendMode]

/**
 * Custom provider callbacks for local, in-browser WASM, or offline geocoding backends.
 */
export interface CustomGeocoderProvider {
	forwardGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection>
	reverseGeocode?(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection>
	getSuggestions?(config: MapLibreGeocoderAPIConfig): Promise<MapLibreGeocoderSuggestionsResponse>
}

/**
 * Options for {@link createMailwomanGeocoderAPI}.
 */
export interface MailwomanGeocoderAPIOptions {
	/**
	 * Backend protocol.
	 * Defaults to `"native"` unless `provider` is supplied.
	 */
	mode?: GeocoderBackendMode
	/**
	 * Base URL for `native`, `photon`, or `nominatim` HTTP requests.
	 */
	apiURL?: string | URL
	/**
	 * Optional gazetteer autocomplete origin (`GET /v1/autocomplete`) for `native` mode.
	 */
	autocompleteURL?: string | URL | null
	/**
	 * Custom backend callbacks when `mode: "custom"` or when integrating an in-browser engine.
	 */
	provider?: CustomGeocoderProvider
	/**
	 * Request the decoded parse tree on native `/geocode` calls.
	 *
	 * The returned tree is attached to `properties.mailwoman.tree`.
	 */
	includeTree?: boolean
	/**
	 * Optional native geocoding profile (`"functional"` or `"legal"`).
	 */
	profile?: GeocodeRequest["profile"]
	/**
	 * Default maximum feature or suggestion count when a query omits `limit`.
	 */
	limit?: number
	/**
	 * Optional default country codes (`ISO 3166-1 alpha-2`) applied to requests.
	 */
	countries?: readonly string[]
	/**
	 * Optional extra headers sent with HTTP requests.
	 */
	headers?: Readonly<Record<string, string>>
	/**
	 * Optional `fetch` implementation override.
	 */
	fetch?: typeof globalThis.fetch
}

const DEFAULT_LIMIT = 5
const AUTOCOMPLETE_ROUTE = "/v1/autocomplete"

function toURL(input: string | URL): URL {
	if (input instanceof URL) return new URL(input.href)

	const normalized = input.endsWith("/") ? input : `${input}/`

	return new URL(normalized)
}

function joinRoute(baseURL: URL, route: string): URL {
	return new URL(route.replace(/^\//u, ""), baseURL.href.endsWith("/") ? baseURL : `${baseURL.href}/`)
}

async function requestJSON<T>(
	fetchFn: typeof globalThis.fetch,
	url: URL,
	route: string,
	init: RequestInit
): Promise<T> {
	const response = await fetchFn(url, init)
	const text = await response.text()
	const parsed = tryParsingJSON(text)

	if (parsed == null) {
		throw new MailwomanAPIError(route, response.status, `unreadable body: ${text.slice(0, 200)}`)
	}

	if (!response.ok) {
		const { error, detail, message } = parsed as { error?: string; detail?: string | null; message?: string }
		const summary = [error, detail, message].filter(isPresent).join(": ") || text

		throw new MailwomanAPIError(route, response.status, summary)
	}

	return parsed as T
}

function extractProximity(proximity: MapLibreGeocoderAPIConfig["proximity"]): { lat: number; lon: number } | null {
	if (!proximity) return null

	if (Array.isArray(proximity)) {
		const [lon, lat] = proximity

		return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
	}

	const { latitude: lat, longitude: lon } = proximity

	return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
}

function extractReverseCoordinates(query: MapLibreGeocoderAPIConfig["query"]): { lat: number; lon: number } | null {
	if (Array.isArray(query)) {
		const [lon, lat] = query

		return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
	}

	if (typeof query === "object" && query !== null) {
		const { lat, lon } = query

		return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
	}

	if (typeof query === "string") {
		const parts = query
			.split(",")
			.map((part) => Number(part.trim()))
			.filter((value) => Number.isFinite(value))

		if (parts.length === 2) {
			return { lat: parts[0]!, lon: parts[1]! }
		}
	}

	return null
}

function normalizeStringList(value: string | readonly string[] | undefined): string[] {
	if (!value) return []

	if (typeof value === "string") {
		return value
			.split(",")
			.map((part) => part.trim())
			.filter((part) => part.length > 0)
	}

	return value.map((part) => part.trim()).filter((part) => part.length > 0)
}

function candidateToCarmenFeature(
	candidate: GeocodeCandidate,
	response: StampedGeocodeResponse,
	index: number
): CarmenGeoJSONFeature {
	const subtitle = [candidate.placetype, candidate.countryCode].filter(isPresent).join(" · ")
	const placeName = formatCarmenLabel([candidate.name, candidate.countryCode], candidate.name)

	return {
		id: candidate.placeID ?? `mailwoman:candidate:${index}:${candidate.lat},${candidate.lon}`,
		type: "Feature",
		place_type: [candidate.placetype || candidate.tag],
		relevance: Math.max(0.1, 0.9 - index * 0.08),
		text: candidate.name,
		place_name: placeName,
		center: [candidate.lon, candidate.lat],
		geometry: {
			type: "Point",
			coordinates: [candidate.lon, candidate.lat],
		},
		properties: {
			country_code: candidate.countryCode,
			placetype: candidate.placetype,
			subtitle: subtitle || null,
			mailwoman: {
				resolution_tier: null,
				epistemic_status: response.epistemic_status,
				coordinate_source: null,
				placement: null,
				components: response.components,
				place_id: candidate.placeID,
				score: candidate.score,
				...(response.engine ? { engine: response.engine } : {}),
			},
		},
	}
}

/**
 * Convert a native `/geocode` response into Carmen GeoJSON features while preserving
 * Mailwoman's resolution tier, epistemic status, coordinate provenance, placement,
 * parsed components, and optional tree and engine stamp under `properties.mailwoman`.
 */
export function geocodeResponseToCarmenFeatures(
	response: StampedGeocodeResponse,
	limit = DEFAULT_LIMIT
): CarmenGeoJSONFeature[] {
	const features: CarmenGeoJSONFeature[] = []
	const seenCoords = new Set<string>()

	if (response.lat != null && response.lon != null) {
		const streetLine = [response.house_number, response.street].filter(isPresent).join(" ")

		const primaryText =
			response.entity?.name ??
			(streetLine || response.venue || response.locality || response.postcode || response.region || response.input)

		const placeName = formatCarmenLabel(
			[
				response.entity?.name,
				streetLine || null,
				response.dependent_locality,
				response.locality,
				response.region,
				response.postcode,
				response.countryCode,
			],
			response.input
		)

		const subtitle = formatCarmenLabel(
			[response.locality, response.region, response.postcode, response.countryCode].filter(
				(part) => part && part.toLowerCase() !== primaryText.toLowerCase()
			),
			""
		)

		const coordKey = `${response.lat.toFixed(5)},${response.lon.toFixed(5)}`
		seenCoords.add(coordKey)

		const primaryPlaceID = response.candidates[0]?.placeID ?? null

		features.push({
			id: primaryPlaceID ?? `mailwoman:${response.resolution_tier}:${coordKey}`,
			type: "Feature",
			place_type: [response.resolution_tier],
			relevance: 1,
			text: primaryText,
			place_name: placeName,
			center: [response.lon, response.lat],
			geometry: {
				type: "Point",
				coordinates: [response.lon, response.lat],
			},
			properties: {
				country_code: response.countryCode,
				locality: response.locality,
				region: response.region,
				postcode: response.postcode,
				street: response.street,
				house_number: response.house_number,
				placetype: response.resolution_tier,
				subtitle: subtitle || null,
				mailwoman: {
					resolution_tier: response.resolution_tier,
					epistemic_status: response.epistemic_status,
					coordinate_source: response.coordinate_source,
					placement: response.placement ?? response.rooftop?.placement ?? null,
					components: response.components,
					uncertainty_m: response.uncertainty_m,
					rooftop: response.rooftop,
					authoritative: response.authoritative,
					hierarchy: response.hierarchy,
					place_id: primaryPlaceID,
					...(response.tree ? { tree: response.tree } : {}),
					...(response.engine ? { engine: response.engine } : {}),
					...(response.attribution ? { attribution: response.attribution } : {}),
					...(response.standardized ? { standardized: response.standardized } : {}),
				},
			},
		})
	}

	for (const [index, candidate] of response.candidates.entries()) {
		if (features.length >= limit) break

		const coordKey = `${candidate.lat.toFixed(5)},${candidate.lon.toFixed(5)}`

		if (seenCoords.has(coordKey)) continue
		seenCoords.add(coordKey)
		features.push(candidateToCarmenFeature(candidate, response, index))
	}

	return features.slice(0, limit)
}

/**
 * Convert a native `/reverse` response into Carmen GeoJSON features, deepest-first.
 */
export function reverseResponseToCarmenFeatures(
	response: StampedReverseResponse,
	limit = DEFAULT_LIMIT
): CarmenGeoJSONFeature[] {
	return response.hierarchy.slice(0, limit).map((place, index) => {
		const ancestors = response.hierarchy
			.slice(index + 1)
			.map((ancestor) => ancestor.name)
			.slice(0, 3)

		const placeName = formatCarmenLabel([place.name, ...ancestors, place.country], place.name)
		const subtitle = formatCarmenLabel([...ancestors, place.country], "")

		return {
			id: `wof:${place.id}`,
			type: "Feature",
			place_type: [place.placetype],
			relevance: Math.max(0.1, 1 - index * 0.1),
			text: place.name,
			place_name: placeName,
			center: [place.lon, place.lat],
			geometry: {
				type: "Point",
				coordinates: [place.lon, place.lat],
			},
			properties: {
				country_code: place.country || null,
				placetype: place.placetype,
				subtitle: subtitle || null,
				mailwoman: {
					resolution_tier: null,
					epistemic_status: response.containment === "polygon" ? "designated" : "inferred",
					coordinate_source: null,
					placement: null,
					containment: response.containment,
					hierarchy: response.hierarchy,
					place_id: `wof:${place.id}`,
					...(response.engine ? { engine: response.engine } : {}),
				},
			},
		}
	})
}

/**
 * Create a typed HTTP client for Mailwoman's native API (`/geocode`, `/reverse`)
 * and optional gazetteer autocomplete worker (`GET /v1/autocomplete`).
 */
// repo-health-ignore export-name-affix -- public factory for Mailwoman's browser-safe native HTTP client
export function createMailwomanAPIClient(options: MailwomanAPIClientOptions): MailwomanAPIClient {
	const apiURL = toURL(options.apiURL)
	const autocompleteURL = options.autocompleteURL ? toURL(options.autocompleteURL) : null
	const fetchFn = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init))
	const baseHeaders = options.headers ?? {}

	return {
		apiURL,
		autocompleteURL,

		async geocode(address: string, requestOptions: MailwomanGeocodeOptions = {}): Promise<StampedGeocodeResponse> {
			requestOptions.onStage?.(0)

			const body: Record<string, unknown> = {
				address,
				...(requestOptions.bias != null ? { bias: requestOptions.bias } : {}),
				...(requestOptions.includeTree != null ? { include_tree: requestOptions.includeTree } : {}),
				...(requestOptions.inputMode != null ? { input_mode: requestOptions.inputMode } : {}),
				...(requestOptions.parent != null ? { parent: requestOptions.parent } : {}),
				...(requestOptions.outcomeHint != null ? { outcome_hint: requestOptions.outcomeHint } : {}),
				...(requestOptions.outcomeFilter != null ? { outcome_filter: requestOptions.outcomeFilter } : {}),
				...(requestOptions.includePositions != null ? { include_positions: requestOptions.includePositions } : {}),
				...(requestOptions.positionPreference != null
					? { position_preference: requestOptions.positionPreference }
					: {}),
				...(requestOptions.profile != null ? { profile: requestOptions.profile } : {}),
				...(requestOptions.includeStandardized != null
					? { include_standardized: requestOptions.includeStandardized }
					: {}),
				...(requestOptions.postalStandard != null ? { postal_standard: requestOptions.postalStandard } : {}),
				...(requestOptions.allowOSMStandardization != null
					? { allow_osm_standardization: requestOptions.allowOSMStandardization }
					: {}),
			}

			const response = await requestJSON<StampedGeocodeResponse>(fetchFn, joinRoute(apiURL, "/geocode"), "/geocode", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					accept: "application/json",
					...baseHeaders,
				},
				body: stringifyJSON(body),
				signal: requestOptions.signal,
			})

			requestOptions.onStage?.(1)

			return response
		},

		async reverse(
			lat: number,
			lon: number,
			requestOptions: MailwomanReverseOptions = {}
		): Promise<StampedReverseResponse> {
			const body: Record<string, unknown> = {
				lat,
				lon,
				...(requestOptions.layers?.length ? { layers: requestOptions.layers } : {}),
				...(typeof requestOptions.limit === "number" ? { limit: requestOptions.limit } : {}),
			}

			return requestJSON<StampedReverseResponse>(fetchFn, joinRoute(apiURL, "/reverse"), "/reverse", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					accept: "application/json",
					...baseHeaders,
				},
				body: stringifyJSON(body),
				signal: requestOptions.signal,
			})
		},

		async suggest(
			query: string,
			requestOptions: MailwomanAutocompleteOptions = {}
		): Promise<MailwomanAutocompleteSuggestion[]> {
			if (!autocompleteURL) return []

			const trimmed = query.trim()

			if (!trimmed) return []

			const url = joinRoute(autocompleteURL, AUTOCOMPLETE_ROUTE)
			url.searchParams.set("q", trimmed)

			if (typeof requestOptions.limit === "number") {
				url.searchParams.set("limit", String(requestOptions.limit))
			}

			if (requestOptions.near && Number.isFinite(requestOptions.near.lat) && Number.isFinite(requestOptions.near.lon)) {
				url.searchParams.set("near", `${requestOptions.near.lat.toFixed(4)},${requestOptions.near.lon.toFixed(4)}`)
			}

			if (typeof requestOptions.zoom === "number" && Number.isFinite(requestOptions.zoom)) {
				url.searchParams.set("zoom", String(Math.round(requestOptions.zoom)))
			}

			if (requestOptions.country?.trim()) {
				url.searchParams.set("country", requestOptions.country.trim().toUpperCase())
			}

			if (requestOptions.sourceOrder?.trim()) {
				url.searchParams.set("sourceOrder", requestOptions.sourceOrder.trim())
			}

			const payload = await requestJSON<{ suggestions?: MailwomanAutocompleteSuggestion[] }>(
				fetchFn,
				url,
				AUTOCOMPLETE_ROUTE,
				{
					method: "GET",
					headers: { accept: "application/json", ...baseHeaders, ...requestOptions.headers },
					signal: requestOptions.signal,
				}
			)

			return Array.isArray(payload.suggestions) ? payload.suggestions : []
		},
	}
}

/**
 * Create a {@link MapLibreGeocoderAPI} adapter compatible with both
 * {@link MailwomanGeocoderControl} and MapLibre GL Geocoder.
 *
 * Supports four backend modes:
 * - `"native"` (default): Mailwoman `/geocode`, `/reverse`, and optional `/v1/autocomplete`.
 * - `"photon"`: Mailwoman Photon drop-in (`GET /api`, `GET /reverse`).
 * - `"nominatim"`: Mailwoman Nominatim drop-in (`GET /search`, `GET /reverse`).
 * - `"custom"`: Caller-provided local, in-browser WASM, or offline callbacks via `provider`.
 */
export function createMailwomanGeocoderAPI(options: MailwomanGeocoderAPIOptions): MapLibreGeocoderAPI {
	const mode: GeocoderBackendMode =
		options.mode ?? (options.provider ? GeocoderBackendMode.Custom : GeocoderBackendMode.Native)

	if (mode === GeocoderBackendMode.Custom) {
		const provider = options.provider

		if (!provider) {
			throw new Error('createMailwomanGeocoderAPI({ mode: "custom" }) requires a provider')
		}

		return {
			forwardGeocode: (config) => provider.forwardGeocode(config),
			...(provider.reverseGeocode ? { reverseGeocode: (config) => provider.reverseGeocode!(config) } : {}),
			...(provider.getSuggestions
				? { getSuggestions: (config) => provider.getSuggestions!(config) }
				: { getSuggestions: async () => ({ suggestions: [] }) }),
		}
	}

	if (!options.apiURL) {
		throw new Error(`createMailwomanGeocoderAPI({ mode: "${mode}" }) requires apiURL`)
	}

	const apiURL = toURL(options.apiURL)
	const defaultLimit = options.limit ?? DEFAULT_LIMIT
	const defaultCountries = options.countries ?? []
	const fetchFn = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init))
	const headers = options.headers ?? {}

	if (mode === GeocoderBackendMode.Native) {
		const client = createMailwomanAPIClient({
			apiURL,
			autocompleteURL: options.autocompleteURL,
			headers,
			fetch: fetchFn,
		})

		return {
			async forwardGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
				const query = typeof config.query === "string" ? config.query.trim() : ""

				if (!query) return { type: "FeatureCollection", features: [] }

				const proximity = extractProximity(config.proximity)
				const bias: GeocodeBiasPoint[] = proximity ? [{ lat: proximity.lat, lon: proximity.lon, weight: 1 }] : []

				const response = await client.geocode(query, {
					bias,
					...(options.includeTree ? { includeTree: true } : {}),
					...(options.profile ? { profile: options.profile } : {}),
					signal: config.signal,
				})

				return {
					type: "FeatureCollection",
					features: geocodeResponseToCarmenFeatures(response, config.limit ?? defaultLimit),
				}
			},

			async reverseGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
				const coords = extractReverseCoordinates(config.query)

				if (!coords) return { type: "FeatureCollection", features: [] }

				const layers = normalizeStringList(config.types)

				const response = await client.reverse(coords.lat, coords.lon, {
					...(layers.length ? { layers } : {}),
					limit: config.limit ?? defaultLimit,
					signal: config.signal,
				})

				return {
					type: "FeatureCollection",
					features: reverseResponseToCarmenFeatures(response, config.limit ?? defaultLimit),
				}
			},

			async getSuggestions(config: MapLibreGeocoderAPIConfig): Promise<MapLibreGeocoderSuggestionsResponse> {
				const query = typeof config.query === "string" ? config.query.trim() : ""

				if (!query || !client.autocompleteURL) return { suggestions: [] }

				const proximity = extractProximity(config.proximity)
				const countries = normalizeStringList(config.countries)
				const country = countries[0] ?? defaultCountries[0]

				const suggestions = await client.suggest(query, {
					limit: config.limit ?? defaultLimit,
					...(proximity ? { near: proximity } : {}),
					...(country ? { country } : {}),
					signal: config.signal,
				})

				return {
					suggestions: suggestions.map((entry) => ({
						text: entry.label ?? entry.value,
						placeId: entry.id ? `wof:${entry.id}` : entry.value,
						...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
						placetype: entry.placetype,
						center: [entry.lon, entry.lat],
						...(entry.country ? { countryCode: entry.country } : {}),
						...(entry.kind ? { kind: entry.kind } : {}),
						...(entry.source ? { source: entry.source } : {}),
						...(entry.action ? { action: entry.action } : {}),
					})),
				}
			},
		}
	}

	if (mode === GeocoderBackendMode.Photon) {
		const searchPhoton = async (config: MapLibreGeocoderAPIConfig): Promise<CarmenGeoJSONFeature[]> => {
			const query = typeof config.query === "string" ? config.query.trim() : ""

			if (!query) return []

			const url = joinRoute(apiURL, "/api")
			url.searchParams.set("q", query)
			url.searchParams.set("limit", String(config.limit ?? defaultLimit))

			const proximity = extractProximity(config.proximity)

			if (proximity) {
				url.searchParams.set("lat", String(proximity.lat))
				url.searchParams.set("lon", String(proximity.lon))
			}

			const languages = normalizeStringList(config.language)

			if (languages[0]) {
				url.searchParams.set("lang", languages[0])
			}

			const payload = await requestJSON<{ features?: PhotonFeatureWire[] }>(fetchFn, url, "/api", {
				method: "GET",
				headers: { accept: "application/json", ...headers },
				signal: config.signal,
			})

			return (payload.features ?? []).map((feature, index) => projectPhotonResult(feature, index)).filter(isPresent)
		}

		return {
			async forwardGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
				return { type: "FeatureCollection", features: await searchPhoton(config) }
			},

			async reverseGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
				const coords = extractReverseCoordinates(config.query)

				if (!coords) return { type: "FeatureCollection", features: [] }

				const url = joinRoute(apiURL, "/reverse")
				url.searchParams.set("lat", String(coords.lat))
				url.searchParams.set("lon", String(coords.lon))
				url.searchParams.set("limit", String(config.limit ?? defaultLimit))

				const payload = await requestJSON<{ features?: PhotonFeatureWire[] }>(fetchFn, url, "/reverse", {
					method: "GET",
					headers: { accept: "application/json", ...headers },
					signal: config.signal,
				})

				return {
					type: "FeatureCollection",
					features: (payload.features ?? [])
						.map((feature, index) => projectPhotonResult(feature, index))
						.filter(isPresent),
				}
			},

			async getSuggestions(config: MapLibreGeocoderAPIConfig): Promise<MapLibreGeocoderSuggestionsResponse> {
				const features = await searchPhoton(config)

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

	const searchNominatim = async (config: MapLibreGeocoderAPIConfig): Promise<CarmenGeoJSONFeature[]> => {
		const query = typeof config.query === "string" ? config.query.trim() : ""

		if (!query) return []

		const url = joinRoute(apiURL, "/search")
		url.searchParams.set("q", query)
		url.searchParams.set("format", "jsonv2")
		url.searchParams.set("addressdetails", "1")
		url.searchParams.set("limit", String(config.limit ?? defaultLimit))

		const countries = normalizeStringList(config.countries)
		const effectiveCountries = countries.length ? countries : defaultCountries

		if (effectiveCountries.length) {
			url.searchParams.set("countrycodes", effectiveCountries.map((code) => code.toLowerCase()).join(","))
		}

		if (config.bbox?.length === BBOX_2D_LENGTH) {
			url.searchParams.set("viewbox", config.bbox.join(","))
		}

		const payload = await requestJSON<NominatimResultWire[]>(fetchFn, url, "/search", {
			method: "GET",
			headers: { accept: "application/json", ...headers },
			signal: config.signal,
		})

		return (Array.isArray(payload) ? payload : [])
			.map((row, index) => projectNominatimResult(row, index))
			.filter(isPresent)
	}

	return {
		async forwardGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
			return { type: "FeatureCollection", features: await searchNominatim(config) }
		},

		async reverseGeocode(config: MapLibreGeocoderAPIConfig): Promise<CarmenFeatureCollection> {
			const coords = extractReverseCoordinates(config.query)

			if (!coords) return { type: "FeatureCollection", features: [] }

			const url = joinRoute(apiURL, "/reverse")
			url.searchParams.set("lat", String(coords.lat))
			url.searchParams.set("lon", String(coords.lon))
			url.searchParams.set("format", "jsonv2")
			url.searchParams.set("addressdetails", "1")

			const payload = await requestJSON<NominatimResultWire>(fetchFn, url, "/reverse", {
				method: "GET",
				headers: { accept: "application/json", ...headers },
				signal: config.signal,
			})

			const feature = projectNominatimResult(payload, 0)

			return { type: "FeatureCollection", features: feature ? [feature] : [] }
		},

		async getSuggestions(config: MapLibreGeocoderAPIConfig): Promise<MapLibreGeocoderSuggestionsResponse> {
			const features = await searchNominatim(config)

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
