// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Worker HTTP handler and multi-layer adapter wiring for `GET /v1/autocomplete`.
 *
 * It routes partial queries through `@mailwoman/resolver/autocomplete` over `.anct`,
 * `candidate.db`, schema v2 street tables, address layers, landmarks, and POIs.
 */

import { OPENSTREETMAP_CREDIT } from "@mailwoman/core/geocode"
import { ConsoleLogger } from "@mailwoman/logger"
import {
	AUTOCOMPLETE_MAX_LIMIT,
	type AutocompleteQueryOptions,
	type AutocompleteRouteResponse,
} from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import { LandmarkSource } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import {
	routeAutocomplete,
	type AutocompleteRouterAdapters,
	type UnifiedAutocompleteSuggestion,
} from "@mailwoman/resolver/autocomplete"
import type { AutocompleteSuggestion } from "@mailwoman/sdk/wire/autocomplete"
import { shortCellToInt } from "@mailwoman/spatial"
import { latLngToCell } from "@sister.software/h3"
import {
	isOSMFirstOrder,
	parseSourceOrder,
	resolveDefaultSourceOrder,
	SOURCE_ORDER,
} from "mailwoman/geocode/options/source-order"

import { assertWorkerSourceOrderAllowed, isShareAlikeDeclined } from "#policy"
import {
	GazetteerServices,
	type GazetteerWorkerEnv,
	gazetteerScope,
	LandmarkLookupServices,
	resolveOptionalService,
} from "#services"

const AUTOCOMPLETE_H3_RESOLUTION = 5
const POI_RADIUS_LIMIT = 50_000
const QUERY_NAME_LIMIT = 200
const MIN_LATITUDE = -90
const MAX_LATITUDE = 90
const MIN_LONGITUDE = -180
const MAX_LONGITUDE = 180
const MAX_ZOOM = 24
const CACHE_ZOOM_WORLD_MAX = 4
const CACHE_ZOOM_REGION_MAX = 10
const MIN_LANDMARK_SITELINKS = 10

const CANDIDATE_GAZETTEER_LICENSE = {
	attribution: "Who's On First and GeoNames",
	license: "CC0-1.0 / CC-BY-4.0",
} as const

function readNearPoint(url: URL): { lat: number; lon: number } | undefined | null {
	const near = url.searchParams.get("near")

	if (near === null) return undefined

	const parts = near.split(",")

	if (parts.length !== 2) return null

	const lat = Number(parts[0])
	const lon = Number(parts[1])

	if (
		!Number.isFinite(lat) ||
		!Number.isFinite(lon) ||
		lat < MIN_LATITUDE ||
		lat > MAX_LATITUDE ||
		lon < MIN_LONGITUDE ||
		lon > MAX_LONGITUDE
	) {
		return null
	}

	return { lat, lon }
}

function readBoundedInt(value: string | null, max: number): number | undefined | null {
	if (value === null) return undefined

	if (!/^\d+$/.test(value)) return null

	const parsed = Number.parseInt(value, 10)

	return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : null
}

function joinNonEmpty(parts: ReadonlyArray<string | undefined | null>, separator: string): string {
	const out: string[] = []

	for (const part of parts) {
		if (typeof part === "string" && part.length) {
			out.push(part)
		}
	}

	return out.join(separator)
}

/**
 * Quantizes autocomplete `near` (0.1 degrees) and `zoom` bands into a cache URL.
 *
 * Repeated typing from the same viewport then hits `caches.default`.
 */
export function buildQuantizedAutocompleteCacheURL(url: URL): string {
	const keyed = new URL(url.toString())
	const near = readNearPoint(url)

	if (near) {
		keyed.searchParams.set("near", `${near.lat.toFixed(1)},${near.lon.toFixed(1)}`)
	}

	const rawZoom = url.searchParams.get("zoom")

	if (rawZoom !== null) {
		const z = Number(rawZoom)

		if (Number.isFinite(z)) {
			const band = z <= CACHE_ZOOM_WORLD_MAX ? "world" : z <= CACHE_ZOOM_REGION_MAX ? "region" : "local"

			keyed.searchParams.set("zoom", band)
		}
	}

	return keyed.toString()
}

function toWireSuggestion(item: UnifiedAutocompleteSuggestion): AutocompleteSuggestion {
	return {
		id: item.id,
		value: item.value,
		label: item.label,
		...(item.subtitle ? { subtitle: item.subtitle } : {}),
		kind: item.kind,
		placetype: item.placetype,
		...(item.country ? { country: item.country } : {}),
		lat: item.lat,
		lon: item.lon,
		...(item.matchedAlias ? { matchedAlias: item.matchedAlias } : {}),
		...(item.source ? { source: item.source } : {}),
		...(item.action ? { action: item.action } : {}),
	}
}

/**
 * Executes unified multi-layer autocomplete for the Worker RPC and HTTP route.
 */
export async function runWorkerAutocomplete(
	env: GazetteerWorkerEnv,
	query: string,
	options: AutocompleteQueryOptions = {}
): Promise<{ suggestions: AutocompleteSuggestion[]; usesOSM: boolean }> {
	const scope = gazetteerScope(env)
	const refuseODbL = isShareAlikeDeclined(env)
	const parsedExplicit = options.sourceOrder ? parseSourceOrder(options.sourceOrder) : null

	const sourceOrder = resolveDefaultSourceOrder({
		explicit: parsedExplicit ?? undefined,
		env: env.MAILWOMAN_SOURCE_ORDER,
	})

	assertWorkerSourceOrderAllowed(sourceOrder, env)

	const candidateLookup = await scope.resolve(GazetteerServices.candidateAutocomplete)

	const toUnifiedPlace = (
		item: AutocompleteSuggestion,
		index: number,
		total: number
	): UnifiedAutocompleteSuggestion => ({
		id: item.id,
		value: item.value,
		label: item.label ?? item.value,
		...(item.subtitle ? { subtitle: item.subtitle } : {}),
		kind: item.kind ?? (item.placetype === "postalcode" ? "postcode" : "place"),
		placetype: item.placetype,
		...(item.country ? { country: item.country } : {}),
		lat: item.lat,
		lon: item.lon,
		// Preserve actual prominence rank when available so landmarks beat tiny hamlets without crowding major cities.
		score:
			typeof item.rank === "number" && Number.isFinite(item.rank)
				? item.rank
				: 5.5 - (index / Math.max(1, total)) * 2.5,
		...(item.matchedAlias ? { matchedAlias: item.matchedAlias } : {}),
		...(item.source ? { source: item.source } : {}),
		...(item.action ? { action: item.action } : {}),
	})

	const adapters: AutocompleteRouterAdapters = {
		places: async ({ text, limit, near, zoom, country }) => {
			const hits = await candidateLookup.suggest(text, {
				limit,
				...(near ? { near } : {}),
				...(typeof zoom === "number" ? { zoom } : {}),
				...(country ? { country } : {}),
			})

			return hits.map((item, idx) => toUnifiedPlace(item, idx, hits.length))
		},

		postcodes: async ({ prefix, limit, near, zoom, country }) => {
			const hits = await candidateLookup.suggest(prefix, {
				limit,
				onlyPostcodes: true,
				...(near ? { near } : {}),
				...(typeof zoom === "number" ? { zoom } : {}),
				...(country ? { country } : {}),
			})

			return hits.map((item, idx) => toUnifiedPlace(item, idx, hits.length))
		},

		streets: async ({ prefix, places, near, country, limit, refuseODbL: skipOSM }) => {
			const h3Cell = near ? shortCellToInt(latLngToCell(near.lat, near.lon, AUTOCOMPLETE_H3_RESOLUTION)) : undefined

			const streetQuery = {
				prefix,
				...(places?.length ? { places } : {}),
				...(typeof h3Cell === "number" ? { h3Cell } : {}),
				...(near ? { near } : {}),
				...(country ? { country } : {}),
				limit,
			}

			const reader = await scope.resolve(GazetteerServices.streetTables)
			const allowOSM = !skipOSM && !refuseODbL

			const readOSM = async () => {
				if (!allowOSM) return []

				const osmTable = await resolveOptionalService(scope, GazetteerServices.osmStreetTable)

				return osmTable ? osmTable.findStreetPrefixes(streetQuery) : []
			}

			const formatHits = (
				hits: Awaited<ReturnType<typeof readOSM>>,
				source: string,
				fromOSM: boolean
			): UnifiedAutocompleteSuggestion[] =>
				hits.map((hit) => ({
					id: hit.streetID,
					value: hit.name,
					label: country ? `${hit.name}, ${country}` : hit.name,
					subtitle: country ? `street · ${country}` : "street",
					kind: "street",
					placetype: "street",
					...(country ? { country } : {}),
					lat: hit.lat,
					lon: hit.lon,
					score: 5 + Math.min(1, Math.log10(Math.max(10, hit.meters)) / 5),
					source,
					fromOSM,
					action: "select",
				}))

			if (isOSMFirstOrder(sourceOrder) && allowOSM) {
				const osmHits = await readOSM()

				if (osmHits.length) {
					return { suggestions: formatHits(osmHits, "openstreetmap", true), usesOSM: true }
				}
			}

			const register = await reader.findStreetPrefixes(streetQuery)

			if (register?.hits.length) {
				return { suggestions: formatHits(register.hits, register.metadata.source, false), usesOSM: false }
			}

			const osmHits = await readOSM()

			return {
				suggestions: formatHits(osmHits, "openstreetmap", true),
				usesOSM: osmHits.length > 0,
			}
		},

		crossings: async ({ firstStreet, secondPrefix, places, near, country, limit, refuseODbL: skipOSM }) => {
			const h3Cell = near ? shortCellToInt(latLngToCell(near.lat, near.lon, AUTOCOMPLETE_H3_RESOLUTION)) : undefined

			const crossingQuery = {
				firstStreet,
				secondPrefix,
				...(places?.length ? { places } : {}),
				...(typeof h3Cell === "number" ? { h3Cell } : {}),
				...(near ? { near } : {}),
				...(country ? { country } : {}),
				limit,
			}

			const reader = await scope.resolve(GazetteerServices.streetTables)
			const allowOSM = !skipOSM && !refuseODbL

			const readOSM = async () => {
				if (!allowOSM) return []

				const osmTable = await resolveOptionalService(scope, GazetteerServices.osmStreetTable)

				return osmTable ? osmTable.findCrossingCompletions(crossingQuery) : []
			}

			const formatHits = (
				hits: Awaited<ReturnType<typeof readOSM>>,
				source: string,
				fromOSM: boolean
			): UnifiedAutocompleteSuggestion[] =>
				hits.map((hit) => {
					const name = `${hit.firstStreet} & ${hit.secondStreet}`

					return {
						id: hit.crossingID,
						value: name,
						label: country ? `${name}, ${country}` : name,
						subtitle: country ? `intersection · ${country}` : "intersection",
						kind: "intersection",
						placetype: "intersection",
						...(country ? { country } : {}),
						lat: hit.lat,
						lon: hit.lon,
						score: 6 + Math.min(0.5, hit.nodes * 0.1),
						source,
						fromOSM,
						action: "select",
					}
				})

			if (isOSMFirstOrder(sourceOrder) && allowOSM) {
				const osmHits = await readOSM()

				if (osmHits.length) {
					return { suggestions: formatHits(osmHits, "openstreetmap", true), usesOSM: true }
				}
			}

			const register = await reader.findCrossingCompletions(crossingQuery)

			if (register?.hits.length) {
				return { suggestions: formatHits(register.hits, register.metadata.source, false), usesOSM: false }
			}

			const osmHits = await readOSM()

			return {
				suggestions: formatHits(osmHits, "openstreetmap", true),
				usesOSM: osmHits.length > 0,
			}
		},

		addresses: async ({ houseNumber, streetPrefix, placeHint, places, near, country, limit, refuseODbL: skipOSM }) => {
			if (!country) return { suggestions: [], usesOSM: false }

			const reader = await scope.resolve(GazetteerServices.addressPoints)
			const effectiveOrder = skipOSM || refuseODbL ? SOURCE_ORDER.RegistersFirst : sourceOrder

			const { hits, usesOSM } = await reader.findAddressPrefixes({
				country,
				houseNumber,
				streetPrefix,
				locality: placeHint ?? null,
				...(places?.length ? { placeIDs: places } : {}),
				...(near ? { near } : {}),
				limit,
				sourceOrder: effectiveOrder,
			})

			const filtered = skipOSM || refuseODbL ? (usesOSM ? [] : hits) : hits

			return {
				usesOSM: usesOSM && filtered.length > 0,
				suggestions: filtered.map((hit, idx) => {
					const value = `${hit.number} ${hit.street}`
					const context = joinNonEmpty([hit.locality, country], ", ")

					return {
						id: 0,
						value,
						label: context ? `${value}, ${context}` : value,
						subtitle: context ? `address · ${context}` : "address",
						kind: "address",
						placetype: "address",
						country,
						lat: hit.lat,
						lon: hit.lon,
						score: 6.2 - idx * 0.05,
						source: hit.source,
						fromOSM: usesOSM,
						action: "select",
					}
				}),
			}
		},

		landmarks: async ({ prefix, country, limit }) => {
			const wikidata = await resolveOptionalService(scope, LandmarkLookupServices[LandmarkSource.Wikidata])

			if (!wikidata) return { suggestions: [], usesOSM: false }

			const hits = await wikidata.findPrefixes(prefix, limit)

			return {
				usesOSM: false,
				suggestions: hits
					.filter((hit) => hit.sitelinks >= MIN_LANDMARK_SITELINKS || (country && hit.country === country))
					.map((hit) => ({
						id: 0,
						value: hit.name,
						label: hit.country ? `${hit.name}, ${hit.country}` : hit.name,
						subtitle: hit.country ? `${hit.kind} · ${hit.country}` : hit.kind,
						kind: "landmark",
						placetype: hit.kind,
						...(hit.country ? { country: hit.country } : {}),
						lat: hit.lat,
						lon: hit.lon,
						score: 2.6 + Math.log10(hit.sitelinks + 1) * 1.1,
						source: "wikidata",
						fromOSM: false,
						action: "select",
					})),
			}
		},

		pois: async ({ prefix, near, country, limit }) => {
			if (refuseODbL) return { suggestions: [], usesOSM: false }

			const poiLookup = await resolveOptionalService(scope, GazetteerServices.osmPOILookup)

			if (!poiLookup) return { suggestions: [], usesOSM: false }

			const hits = await poiLookup.findPrefixes({
				prefix,
				...(near ? { near: { ...near, radiusM: POI_RADIUS_LIMIT } } : {}),
				...(country ? { country } : {}),
				limit,
			})

			return {
				usesOSM: hits.length > 0,
				suggestions: hits.map((hit) => ({
					id: 0,
					value: hit.name,
					label: hit.country ? `${hit.name}, ${hit.country}` : hit.name,
					subtitle: joinNonEmpty([hit.categoryID ?? "poi", hit.country], " · "),
					kind: "poi",
					placetype: hit.categoryID ?? "poi",
					...(hit.country ? { country: hit.country } : {}),
					lat: hit.lat,
					lon: hit.lon,
					score: 3.2 + Math.min(1.5, hit.confidence),
					source: "openstreetmap",
					fromOSM: true,
					action: "select",
				})),
			}
		},
	}

	const result = await routeAutocomplete(query, adapters, {
		limit: options.limit,
		...(options.near ? { near: options.near } : {}),
		...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
		...(options.country ? { country: options.country } : {}),
		refuseODbL,
		onAdapterError: (adapter, error) => {
			ConsoleLogger.prefix("autocomplete").error({ err: error }, `Autocomplete secondary adapter "${adapter}" failed`)
		},
	})

	return {
		suggestions: result.suggestions.map(toWireSuggestion),
		usesOSM: result.usesOSM,
	}
}

/**
 * Answers `GET /v1/autocomplete` through the deterministic query-shape router.
 *
 * It attaches ODbL attribution headers whenever an OpenStreetMap layer contributes.
 */
export async function answerAutocompleteRoute(
	env: GazetteerWorkerEnv,
	url: URL,
	headers: { crossOrigin: Readonly<Record<string, string>>; osm: Readonly<Record<string, string>> }
): Promise<Response> {
	const refuse = (message: string) => new Response(message, { status: 400, headers: headers.crossOrigin })
	const query = url.searchParams.get("q")?.trim()

	if (!query || query.length > QUERY_NAME_LIMIT) {
		return refuse(`q of 1 to ${QUERY_NAME_LIMIT} characters is required.`)
	}

	const limit = readBoundedInt(url.searchParams.get("limit"), AUTOCOMPLETE_MAX_LIMIT)

	if (limit === null) {
		return refuse(`limit must be an integer between 1 and ${AUTOCOMPLETE_MAX_LIMIT}.`)
	}

	const near = readNearPoint(url)

	if (near === null) {
		return refuse("near must be lat,lon within valid WGS84 bounds.")
	}

	const rawZoom = url.searchParams.get("zoom")
	let zoom: number | undefined

	if (rawZoom !== null) {
		const parsedZoom = Number(rawZoom)

		if (!Number.isFinite(parsedZoom) || parsedZoom < 0 || parsedZoom > MAX_ZOOM) {
			return refuse("zoom must be a finite number between 0 and 24.")
		}

		zoom = parsedZoom
	}

	const rawCountry = url.searchParams.get("country")?.trim()
	const country = rawCountry ? rawCountry.toUpperCase() : undefined

	if (country && !/^[A-Z]{2}$/.test(country)) {
		return refuse("country must be a two-letter ISO 3166-1 alpha-2 code.")
	}

	const rawSourceOrder = url.searchParams.get("sourceOrder")

	if (rawSourceOrder !== null && !parseSourceOrder(rawSourceOrder)) {
		return refuse("sourceOrder must be registers-first, osm-first, or osm-first-strict.")
	}

	let refuseShareAlike: boolean

	try {
		refuseShareAlike = isShareAlikeDeclined(env)
	} catch (error) {
		ConsoleLogger.prefix("autocomplete").error({ err: error }, "Invalid MAILWOMAN_DATA_POLICY configuration")

		return new Response(error instanceof Error ? error.message : "Invalid MAILWOMAN_DATA_POLICY configuration.", {
			status: 500,
			headers: headers.crossOrigin,
		})
	}

	if (refuseShareAlike) {
		const parsedExplicitOrder = rawSourceOrder ? parseSourceOrder(rawSourceOrder) : null

		if (parsedExplicitOrder && isOSMFirstOrder(parsedExplicitOrder)) {
			return Response.json(
				{ error: "MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0)" },
				{ status: 403, headers: headers.crossOrigin }
			)
		}

		try {
			const effectiveOrder = resolveDefaultSourceOrder({
				explicit: parsedExplicitOrder ?? undefined,
				env: env.MAILWOMAN_SOURCE_ORDER,
			})

			assertWorkerSourceOrderAllowed(effectiveOrder, env)
		} catch (error) {
			return new Response(error instanceof Error ? error.message : "Invalid MAILWOMAN_SOURCE_ORDER configuration.", {
				status: 500,
				headers: headers.crossOrigin,
			})
		}
	}

	try {
		const { suggestions, usesOSM } = await runWorkerAutocomplete(env, query, {
			...(typeof limit === "number" ? { limit } : {}),
			...(near ? { near } : {}),
			...(typeof zoom === "number" ? { zoom } : {}),
			...(country ? { country } : {}),
			...(rawSourceOrder ? { sourceOrder: rawSourceOrder } : {}),
		})

		const answer: AutocompleteRouteResponse = {
			query,
			suggestions,
			...(usesOSM
				? {
						attribution: `${CANDIDATE_GAZETTEER_LICENSE.attribution}; ${OPENSTREETMAP_CREDIT}`,
						license: `${CANDIDATE_GAZETTEER_LICENSE.license} / ODbL-1.0`,
					}
				: CANDIDATE_GAZETTEER_LICENSE),
		}

		const responseHeaders: Record<string, string> = {
			...headers.crossOrigin,
			"Cache-Control": "public, max-age=86400",
			...(usesOSM ? headers.osm : {}),
		}

		return Response.json(answer, { headers: responseHeaders })
	} catch (error) {
		ConsoleLogger.prefix("autocomplete").error({ err: error }, "The candidate gazetteer could not be read")

		return new Response("The candidate gazetteer could not be read.", { status: 503, headers: headers.crossOrigin })
	}
}
