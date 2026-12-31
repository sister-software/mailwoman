// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic worldwide query-shape classifier, ranker, and multi-layer router.
 *
 * It classifies partial input in under 1 ms without running neural inference.
 * Cloudflare Workers, Node CLI, Photon, and browser runtimes share this implementation.
 */

import { haversine } from "@mailwoman/spatial/geometries/point/distance"

/**
 * High-level entity classification for unified worldwide autocomplete suggestions.
 */
export type UnifiedAutocompleteKind = "place" | "street" | "intersection" | "address" | "postcode" | "landmark" | "poi"

/**
 * One candidate suggestion produced by any storage adapter before or after ranking.
 */
export interface UnifiedAutocompleteSuggestion {
	id: number
	/**
	 * Text inserted into the input field when picked.
	 */
	value: string
	/**
	 * Disambiguated display label (for example `"Lake Grove, New York, US"` or `"Eiffel Tower, FR"`).
	 */
	label: string
	/**
	 * Concise secondary parent / type line (for example `"locality · New York, US"`).
	 */
	subtitle?: string
	kind: UnifiedAutocompleteKind
	placetype: string
	country?: string
	lat: number
	lon: number
	/**
	 * Higher score ranks first before viewport/country adjustments.
	 */
	score?: number
	matchedAlias?: string
	source?: string
	/**
	 * True when this suggestion originated from OpenStreetMap (ODbL).
	 */
	fromOSM?: boolean
	action?: "select" | "refine"
}

/**
 * Result of classifying a partial user input deterministically (<1 ms).
 */
export type ClassifiedAutocompleteQuery =
	| {
			shape: "crossing"
			raw: string
			firstStreet: string
			secondPrefix: string
			placeHint: string | null
	  }
	| {
			shape: "address"
			raw: string
			houseNumber: string
			streetPrefix: string
			placeHint: string | null
			trailingNumber: boolean
	  }
	| {
			shape: "comma"
			raw: string
			left: string
			right: string
	  }
	| {
			shape: "postcode"
			raw: string
			postcodePrefix: string
	  }
	| {
			shape: "general"
			raw: string
			text: string
			looksLikeStreet: boolean
	  }

export type AutocompleteQueryShape = ClassifiedAutocompleteQuery["shape"]

/**
 * Options passed to {@linkcode routeAutocomplete} and {@linkcode rankAutocompleteSuggestions}.
 */
export interface AutocompleteRouterOptions {
	limit?: number
	near?: { lat: number; lon: number }
	zoom?: number
	country?: string
	/**
	 * Who's On First place IDs already known for the viewport (when available).
	 */
	viewportPlaces?: readonly number[]
	/**
	 * When true, OpenStreetMap adapters are skipped (honoring `MAILWOMAN_DATA_POLICY=no-share-alike` or `strict`).
	 */
	refuseODbL?: boolean
	/**
	 * Optional callback invoked when a secondary adapter (`landmarks`, `pois`, `streets`, or `addresses`)
	 * fails and degrades to empty suggestions so callers can log the error.
	 */
	onAdapterError?: (adapter: string, error: unknown) => void
}

/**
 * Response from one adapter call, tracking whether OpenStreetMap contributed any hit.
 */
export interface AdapterSuggestionsResult {
	suggestions: UnifiedAutocompleteSuggestion[]
	usesOSM?: boolean
}

/**
 * Pluggable storage adapters consumed by {@linkcode routeAutocomplete}.
 */
export interface AutocompleteRouterAdapters {
	places: (query: {
		text: string
		limit: number
		near?: { lat: number; lon: number }
		zoom?: number
		country?: string
	}) => Promise<UnifiedAutocompleteSuggestion[]>

	postcodes?: (query: {
		prefix: string
		limit: number
		near?: { lat: number; lon: number }
		zoom?: number
		country?: string
	}) => Promise<UnifiedAutocompleteSuggestion[]>

	streets?: (query: {
		prefix: string
		places?: readonly number[]
		near?: { lat: number; lon: number }
		country?: string
		limit: number
		refuseODbL?: boolean
	}) => Promise<AdapterSuggestionsResult>

	crossings?: (query: {
		firstStreet: string
		secondPrefix: string
		places?: readonly number[]
		near?: { lat: number; lon: number }
		country?: string
		limit: number
		refuseODbL?: boolean
	}) => Promise<AdapterSuggestionsResult>

	addresses?: (query: {
		houseNumber: string
		streetPrefix: string
		placeHint?: string | null
		places?: readonly number[]
		near?: { lat: number; lon: number }
		country?: string
		limit: number
		refuseODbL?: boolean
	}) => Promise<AdapterSuggestionsResult>

	landmarks?: (query: {
		prefix: string
		near?: { lat: number; lon: number }
		country?: string
		limit: number
		refuseODbL?: boolean
	}) => Promise<AdapterSuggestionsResult>

	pois?: (query: {
		prefix: string
		near?: { lat: number; lon: number }
		country?: string
		limit: number
	}) => Promise<AdapterSuggestionsResult>
}

/**
 * Output of {@linkcode routeAutocomplete}.
 */
export interface AutocompleteRouterResult {
	shape: AutocompleteQueryShape
	suggestions: UnifiedAutocompleteSuggestion[]
	/**
	 * True whenever any returned suggestion originated from an OpenStreetMap layer,
	 * signaling that HTTP callers must attach ODbL attribution and `X-OSM-Release` headers.
	 */
	usesOSM: boolean
}

const DEFAULT_LIMIT = 8
const MAX_AUTOCOMPLETE_LIMIT = 50
const ZOOM_WORLD_MAX = 4
const ZOOM_REGION_MAX = 8
const ZOOM_METRO_MAX = 12
const ZOOM_LOCAL_STREET_MIN = 11
const ZOOM_LOCAL_POI_MIN = 11

const EMPTY_ADAPTER_RESULT: AdapterSuggestionsResult = { suggestions: [], usesOSM: false }

async function runOptionalAdapter(
	name: string,
	task: () => Promise<AdapterSuggestionsResult>,
	onError?: (adapter: string, error: unknown) => void
): Promise<AdapterSuggestionsResult> {
	try {
		return await task()
	} catch (error) {
		onError?.(name, error)

		return EMPTY_ADAPTER_RESULT
	}
}

// Separators for intersection queries: `&`, `@`, ` / `, or `and`, `et`, `und`, `cnr`, `corner of`.
// The pattern accepts an empty right-hand prefix such as `"Astor Ct &"`.
const CROSSING_RE = /^(.+?)\s*(?:&|@|\s+\/\s+|\s+(?:and|et|und|cnr|corner\s+of)\s+)\s*(.*)$/iu

// House number before a street prefix: "1600 Penn", "10 Down", "221B Baker", "350 5th Ave".
const LEADING_ADDRESS_RE =
	/^(\d{1,6}[a-zA-Z]?(?:-\d{1,5})?)\s+((?=[\p{L}\p{N}\s.'’-]*\p{L})[\p{L}\p{N}][\p{L}\p{N}\s.'’-]*)$/u

// House number after a street prefix: "Straußstraße 2", "Rue de Rivoli 14", "東京都千代田区丸の内1-2".
const TRAILING_ADDRESS_RE = /^([\p{L}\s.'’-]{3,}?)\s*(\d{1,5}[a-zA-Z]?(?:-\d{0,4})?)$/u

// Numeric postcode prefix (3-7 digits, optional hyphen/space such as "11755", "100-0001", "75013").
const NUMERIC_POSTCODE_RE = /^\d{3,7}(?:[-\s]\d{1,4})?$/u

// Street designators across Latin scripts that trigger street lookups even at low zoom.
const STREET_HINT_RE =
	/(?:^(?:rue|avenue|boulevard|place|chemin|all[eé]e|impasse|via|viale|piazza|corso|calle|avenida|carrera|rua|strada|ul\.|ulica)\b|\b(?:st|str|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ct|court|ln|lane|way|pl|place|pkwy|parkway|cir|circle|ter|terrace|hwy|highway|straße|strasse|weg|allee|gasse|platz|dori|chome)\.?$)/iu

/**
 * Classifies a partial user input into a deterministic autocomplete query shape in <1 ms.
 */
export function classifyAutocompleteQuery(input: string): ClassifiedAutocompleteQuery {
	const raw = input.trim()

	if (!raw) {
		return { shape: "general", raw: "", text: "", looksLikeStreet: false }
	}

	// Split trailing comma context (e.g. "Dietz Ave & Ast, Lake Grove" or "350 5th Ave, New Y").
	const commaIdx = raw.indexOf(",")
	const head = commaIdx !== -1 ? raw.slice(0, commaIdx).trim() : raw
	const tail = commaIdx !== -1 ? raw.slice(commaIdx + 1).trim() : ""

	// 1. Intersection ("Astor Ct &", "Dietz Ave & Ast", "Main St and Oak, Lake Grove").
	const crossingMatch = CROSSING_RE.exec(head)

	if (crossingMatch) {
		const firstStreet = crossingMatch[1]!.trim()
		const secondPrefix = crossingMatch[2]!.trim()

		if (firstStreet.length >= 2) {
			return {
				shape: "crossing",
				raw,
				firstStreet,
				secondPrefix,
				placeHint: tail || null,
			}
		}
	}

	// 2. Postcode prefix (no comma, matches numeric or alphanumeric postcode shape).
	if (commaIdx === -1) {
		const isNLStylePostcode = /^\d{4}\s[A-Z]{2}$/u.test(raw)
		const upper = raw.toUpperCase()
		const isLetterAlnumPostcode = /^[A-Z]{1,2}\d[A-Z0-9]{0,3}(?:[\s-][A-Z0-9]{1,4})?$/u.test(upper)

		if (NUMERIC_POSTCODE_RE.test(raw) || isLetterAlnumPostcode || isNLStylePostcode) {
			return { shape: "postcode", raw, postcodePrefix: raw }
		}
	}

	// 3. House-number-first address prefix ("1600 Penn", "10 Down", "350 5th Ave, New Y").
	const leadingAddress = LEADING_ADDRESS_RE.exec(head)

	if (leadingAddress) {
		return {
			shape: "address",
			raw,
			houseNumber: leadingAddress[1]!.trim(),
			streetPrefix: leadingAddress[2]!.trim(),
			placeHint: tail || null,
			trailingNumber: false,
		}
	}

	// 4. House-number-last address prefix ("Straußstraße 2", "東京都千代田区丸の内1-").
	const trailingAddress = TRAILING_ADDRESS_RE.exec(head)

	if (trailingAddress) {
		const streetPart = trailingAddress[1]!.trim()
		const numberPart = trailingAddress[2]!.trim()

		// Avoid classifying "SW1A 1" or "Paris 15" unless streetPart looks like a street or contains CJK.
		if (STREET_HINT_RE.test(streetPart) || /\p{Script=Han}/u.test(streetPart)) {
			return {
				shape: "address",
				raw,
				houseNumber: numberPart,
				streetPrefix: streetPart,
				placeHint: tail || null,
				trailingNumber: true,
			}
		}
	}

	// 5. Multi-segment comma query ("Astor Ct, Lake G", "Lake Grove, NY").
	if (commaIdx !== -1 && head.length && tail.length) {
		return {
			shape: "comma",
			raw,
			left: head,
			right: tail,
		}
	}

	// 6. General text prefix (places, landmarks/POIs, and street-like or zoomed-in local streets).
	return {
		shape: "general",
		raw,
		text: head || raw,
		looksLikeStreet: STREET_HINT_RE.test(head || raw),
	}
}

function viewportScaleKm(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return 250

	if (zoom <= ZOOM_WORLD_MAX) return 2000

	if (zoom <= ZOOM_REGION_MAX) return 200

	if (zoom <= ZOOM_METRO_MAX) return 50

	return 10
}

function viewportProximityWeight(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return 1.8

	if (zoom <= ZOOM_WORLD_MAX) return 1

	if (zoom <= ZOOM_REGION_MAX) return 1.8

	if (zoom <= ZOOM_METRO_MAX) return 2.8

	return 3.5
}

function boundAutocompleteLimit(raw: number | undefined): number {
	if (raw == null || !Number.isFinite(raw)) return DEFAULT_LIMIT

	return Math.min(MAX_AUTOCOMPLETE_LIMIT, Math.max(1, Math.trunc(raw)))
}

/**
 * Ranks and deduplicates mixed-entity autocomplete suggestions using prominence,
 * viewport distance decay, country match, and exact-prefix boost.
 */
export function rankAutocompleteSuggestions(
	candidates: readonly UnifiedAutocompleteSuggestion[],
	options: {
		query: string
		limit?: number
		near?: { lat: number; lon: number }
		zoom?: number
		country?: string
	}
): UnifiedAutocompleteSuggestion[] {
	const limit = boundAutocompleteLimit(options.limit)
	const queryLower = options.query.trim().toLowerCase()
	const scaleKm = viewportScaleKm(options.zoom)
	const proximityWeight = viewportProximityWeight(options.zoom)
	const targetCountry = options.country?.trim().toUpperCase() || null

	const scored = candidates.map((item) => {
		let score = typeof item.score === "number" && Number.isFinite(item.score) ? item.score : 3
		const labelLower = item.label.toLowerCase()
		const valueLower = item.value.toLowerCase()

		if (valueLower === queryLower || labelLower === queryLower) {
			score += 0.6
		} else if (labelLower.startsWith(queryLower) || valueLower.startsWith(queryLower)) {
			score += 0.25
		}

		if (targetCountry && item.country?.toUpperCase() === targetCountry) {
			score += 0.9
		}

		if (options.near && Number.isFinite(item.lat) && Number.isFinite(item.lon)) {
			const distKm = haversine(options.near.lat, options.near.lon, item.lat, item.lon)
			const decay = 1 / (1 + distKm / scaleKm)

			const weight =
				item.kind === "postcode" || item.kind === "street" || item.kind === "intersection"
					? Math.max(3.5, proximityWeight * 1.4)
					: proximityWeight

			score += decay * weight
		}

		return { item, score }
	})

	scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))

	const seen = new Set<string>()
	const out: UnifiedAutocompleteSuggestion[] = []

	for (const { item } of scored) {
		const dedupeKey =
			item.id > 0
				? `${item.kind}\u0000${item.id}`
				: `${item.kind}\u0000${item.label.toLowerCase()}\u0000${item.lat.toFixed(3)},${item.lon.toFixed(3)}`

		if (seen.has(dedupeKey)) continue
		seen.add(dedupeKey)
		out.push(item)

		if (out.length >= limit) break
	}

	return out
}

interface ResolvedPlaceScope {
	places: number[]
	near: { lat: number; lon: number } | undefined
	country: string | undefined
	placeLabel: string
}

async function resolvePlaceHintScope(
	placeHint: string | null,
	adapters: AutocompleteRouterAdapters,
	options: AutocompleteRouterOptions
): Promise<ResolvedPlaceScope> {
	let places = options.viewportPlaces ? [...options.viewportPlaces] : []
	let near = options.near
	let country = options.country
	let placeLabel = placeHint ?? ""

	if (placeHint) {
		const hintPlaces = await adapters.places({
			text: placeHint,
			limit: 3,
			...(options.near ? { near: options.near } : {}),
			...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
			...(options.country ? { country: options.country } : {}),
		})

		if (hintPlaces.length) {
			places = hintPlaces.map((p) => p.id).filter((id) => id > 0)
			near ??= { lat: hintPlaces[0]!.lat, lon: hintPlaces[0]!.lon }
			country ??= hintPlaces[0]!.country
			placeLabel = hintPlaces[0]!.label
		}
	}

	return { places, near, country, placeLabel }
}

async function runCrossingRoute(
	classified: Extract<ClassifiedAutocompleteQuery, { shape: "crossing" }>,
	adapters: AutocompleteRouterAdapters,
	options: AutocompleteRouterOptions,
	limit: number,
	refuseODbL: boolean
): Promise<UnifiedAutocompleteSuggestion[]> {
	if (!adapters.crossings) return []

	const scope = await resolvePlaceHintScope(classified.placeHint, adapters, options)

	const result = await adapters.crossings({
		firstStreet: classified.firstStreet,
		secondPrefix: classified.secondPrefix,
		...(scope.places.length ? { places: scope.places } : {}),
		...(scope.near ? { near: scope.near } : {}),
		...(scope.country ? { country: scope.country } : {}),
		limit,
		refuseODbL,
	})

	return result.suggestions
}

async function runAddressRoute(
	classified: Extract<ClassifiedAutocompleteQuery, { shape: "address" }>,
	adapters: AutocompleteRouterAdapters,
	options: AutocompleteRouterOptions,
	limit: number,
	refuseODbL: boolean
): Promise<UnifiedAutocompleteSuggestion[]> {
	const scope = await resolvePlaceHintScope(classified.placeHint, adapters, options)

	const [addressSettled, streetSettled] = await Promise.allSettled([
		adapters.addresses
			? adapters.addresses({
					houseNumber: classified.houseNumber,
					streetPrefix: classified.streetPrefix,
					placeHint: classified.placeHint,
					...(scope.places.length ? { places: scope.places } : {}),
					...(scope.near ? { near: scope.near } : {}),
					...(scope.country ? { country: scope.country } : {}),
					limit,
					refuseODbL,
				})
			: Promise.resolve(EMPTY_ADAPTER_RESULT),
		adapters.streets
			? adapters.streets({
					prefix: classified.streetPrefix,
					...(scope.places.length ? { places: scope.places } : {}),
					...(scope.near ? { near: scope.near } : {}),
					...(scope.country ? { country: scope.country } : {}),
					limit,
					refuseODbL,
				})
			: Promise.resolve(EMPTY_ADAPTER_RESULT),
	])

	const addressRejected = addressSettled.status === "rejected"
	const streetRejected = streetSettled.status === "rejected"

	if (addressRejected && (!adapters.streets || streetRejected)) {
		throw addressSettled.reason
	}

	if (streetRejected && !adapters.addresses) {
		throw streetSettled.reason
	}

	if (addressRejected) {
		options.onAdapterError?.("addresses", addressSettled.reason)
	}

	if (streetRejected) {
		options.onAdapterError?.("streets", streetSettled.reason)
	}

	const addressResult = addressSettled.status === "fulfilled" ? addressSettled.value : EMPTY_ADAPTER_RESULT
	const streetResult = streetSettled.status === "fulfilled" ? streetSettled.value : EMPTY_ADAPTER_RESULT

	const combined: UnifiedAutocompleteSuggestion[] = [...addressResult.suggestions]

	if (combined.length < limit) {
		for (const street of streetResult.suggestions) {
			const formatted = classified.trailingNumber
				? `${street.value} ${classified.houseNumber}`
				: `${classified.houseNumber} ${street.value}`

			const fullLabel = scope.placeLabel ? `${formatted}, ${scope.placeLabel}` : formatted

			combined.push({
				...street,
				value: fullLabel,
				label: fullLabel,
				score: (street.score ?? 4) - 0.5,
			})
		}
	}

	return combined
}

async function runCommaRoute(
	classified: Extract<ClassifiedAutocompleteQuery, { shape: "comma" }>,
	adapters: AutocompleteRouterAdapters,
	options: AutocompleteRouterOptions,
	limit: number,
	refuseODbL: boolean
): Promise<UnifiedAutocompleteSuggestion[]> {
	const [rightPlaces, leftPlaces] = await Promise.all([
		adapters.places({
			text: classified.right,
			limit: 5,
			...(options.near ? { near: options.near } : {}),
			...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
			...(options.country ? { country: options.country } : {}),
		}),
		adapters.places({
			text: classified.left,
			limit: 8,
			...(options.near ? { near: options.near } : {}),
			...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
			...(options.country ? { country: options.country } : {}),
		}),
	])

	const rightPlaceIDs = rightPlaces.map((p) => p.id).filter((id) => id > 0)
	const primaryRight = rightPlaces[0]

	const streetResult =
		adapters.streets && (rightPlaceIDs.length || primaryRight)
			? await runOptionalAdapter(
					"streets",
					() =>
						adapters.streets!({
							prefix: classified.left,
							...(rightPlaceIDs.length ? { places: rightPlaceIDs } : {}),
							...(primaryRight ? { near: { lat: primaryRight.lat, lon: primaryRight.lon } } : {}),
							...(primaryRight?.country ? { country: primaryRight.country } : {}),
							limit,
							refuseODbL,
						}),
					options.onAdapterError
				)
			: EMPTY_ADAPTER_RESULT

	const combined: UnifiedAutocompleteSuggestion[] = []
	const rightLower = classified.right.toLowerCase()

	for (const street of streetResult.suggestions) {
		const suffix = primaryRight ? primaryRight.label : classified.right
		const label = street.label.includes(",") ? street.label : `${street.value}, ${suffix}`

		combined.push({
			...street,
			value: label,
			label,
			score: (street.score ?? 5.5) + 0.8,
		})
	}

	// Boost places whose label, subtitle, or country matches the right-hand qualifier ("Lake Grove, NY").
	for (const place of leftPlaces) {
		const haystack = `${place.label} ${place.subtitle ?? ""} ${place.country ?? ""}`.toLowerCase()

		const matchesRight =
			haystack.includes(rightLower) ||
			rightPlaces.some(
				(rp) =>
					(rp.country && place.country === rp.country) ||
					haystack.includes(rp.value.split(",")[0]!.trim().toLowerCase())
			)

		if (matchesRight) {
			combined.push({
				...place,
				score: (place.score ?? 4) + 1.2,
			})
		}
	}

	if (!combined.length) {
		for (const rp of rightPlaces) {
			const label = `${classified.left}, ${rp.label}`

			combined.push({
				...rp,
				value: label,
				label,
				action: "refine",
			})
		}
	}

	return combined
}

async function runGeneralRoute(
	classified: Extract<ClassifiedAutocompleteQuery, { shape: "general" }>,
	adapters: AutocompleteRouterAdapters,
	options: AutocompleteRouterOptions,
	limit: number,
	refuseODbL: boolean
): Promise<UnifiedAutocompleteSuggestion[]> {
	const probeStreets =
		Boolean(adapters.streets) &&
		(classified.looksLikeStreet ||
			(typeof options.zoom === "number" &&
				options.zoom >= ZOOM_LOCAL_STREET_MIN &&
				Boolean(options.near || options.viewportPlaces?.length)))

	const probePOIs =
		Boolean(adapters.pois) &&
		!refuseODbL &&
		Boolean(options.near) &&
		(typeof options.zoom !== "number" || options.zoom >= ZOOM_LOCAL_POI_MIN)

	const [placeHits, landmarkResult, poiResult, streetResult] = await Promise.all([
		adapters.places({
			text: classified.text,
			limit,
			...(options.near ? { near: options.near } : {}),
			...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
			...(options.country ? { country: options.country } : {}),
		}),
		adapters.landmarks
			? runOptionalAdapter(
					"landmarks",
					() =>
						adapters.landmarks!({
							prefix: classified.text,
							...(options.near ? { near: options.near } : {}),
							...(options.country ? { country: options.country } : {}),
							limit: Math.min(4, limit),
							refuseODbL,
						}),
					options.onAdapterError
				)
			: Promise.resolve(EMPTY_ADAPTER_RESULT),
		probePOIs && adapters.pois
			? runOptionalAdapter(
					"pois",
					() =>
						adapters.pois!({
							prefix: classified.text,
							...(options.near ? { near: options.near } : {}),
							...(options.country ? { country: options.country } : {}),
							limit: Math.min(3, limit),
						}),
					options.onAdapterError
				)
			: Promise.resolve(EMPTY_ADAPTER_RESULT),
		probeStreets && adapters.streets
			? runOptionalAdapter(
					"streets",
					() =>
						adapters.streets!({
							prefix: classified.text,
							...(options.viewportPlaces?.length ? { places: options.viewportPlaces } : {}),
							...(options.near ? { near: options.near } : {}),
							...(options.country ? { country: options.country } : {}),
							limit: Math.min(4, limit),
							refuseODbL,
						}),
					options.onAdapterError
				)
			: Promise.resolve(EMPTY_ADAPTER_RESULT),
	])

	return [...placeHits, ...landmarkResult.suggestions, ...poiResult.suggestions, ...streetResult.suggestions]
}

/**
 * Shared deterministic multi-layer autocomplete orchestrator.
 *
 * It classifies `input` without neural inference and runs bounded parallel adapter probes.
 * It returns ranked structured suggestions plus `usesOSM` for ODbL attribution headers.
 */
export async function routeAutocomplete(
	input: string,
	adapters: AutocompleteRouterAdapters,
	options: AutocompleteRouterOptions = {}
): Promise<AutocompleteRouterResult> {
	const limit = boundAutocompleteLimit(options.limit)
	const classified = classifyAutocompleteQuery(input)

	if (!classified.raw) {
		return { shape: "general", suggestions: [], usesOSM: false }
	}

	const refuseODbL = Boolean(options.refuseODbL)

	let candidates: UnifiedAutocompleteSuggestion[]
	let queryForRank = classified.raw

	switch (classified.shape) {
		case "crossing": {
			candidates = await runCrossingRoute(classified, adapters, options, limit, refuseODbL)

			break
		}

		case "postcode": {
			queryForRank = classified.postcodePrefix

			candidates = adapters.postcodes
				? await adapters.postcodes({
						prefix: classified.postcodePrefix,
						limit,
						...(options.near ? { near: options.near } : {}),
						...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
						...(options.country ? { country: options.country } : {}),
					})
				: await adapters.places({
						text: classified.postcodePrefix,
						limit,
						...(options.near ? { near: options.near } : {}),
						...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
						...(options.country ? { country: options.country } : {}),
					})

			break
		}

		case "address": {
			candidates = await runAddressRoute(classified, adapters, options, limit, refuseODbL)

			break
		}

		case "comma": {
			candidates = await runCommaRoute(classified, adapters, options, limit, refuseODbL)

			break
		}

		case "general": {
			queryForRank = classified.text
			candidates = await runGeneralRoute(classified, adapters, options, limit, refuseODbL)

			break
		}
	}

	const ranked = rankAutocompleteSuggestions(candidates, {
		query: queryForRank,
		limit,
		...(options.near ? { near: options.near } : {}),
		...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
		...(options.country ? { country: options.country } : {}),
	})

	return {
		shape: classified.shape,
		suggestions: ranked,
		usesOSM: ranked.some((item) => Boolean(item.fromOSM)),
	}
}
