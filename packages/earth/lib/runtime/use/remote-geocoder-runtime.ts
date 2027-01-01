// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `useRemoteGeocoderRuntime` builds the {@link GeocoderRuntime} that parses
 *   and geocodes through the hosted native API.
 *
 *   It loads no release manifest, model, FST or gazetteer database, so the page's
 *   cold load is the basemap and the app bundle.
 */

import type { GeocodeBiasPoint } from "@mailwoman/api/operations/geocode/address"
import { offlineReason } from "@mailwoman/core/network/connectivity"
import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { type GeocoderProvider, GeocoderService, ProviderPlacement } from "@mailwoman/geocoder-service"
import { createMailwomanAPIClient } from "@mailwoman/maplibre-geocoder/api"
import type {
	AutocompleteRequestOptions,
	GeocoderRuntime,
	MapBias,
	PlaceTarget,
	ResolvedMapPlace,
	Suggestion,
} from "@mailwoman/react/map"
import type { PlaceGeometry } from "@mailwoman/react/map/overlays/geometry"
import { useConnectivity } from "@mailwoman/react/network/ReachabilityProvider"
import { RemotePlaceGeometryLookup } from "@mailwoman/resolver-wof-wasm/remote/geometry"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { EarthConfig } from "#config"
import type { Gazetteer } from "#explorers/Gazette/gazetteer"
import { pageSearchParam } from "#routes"
import { putBoundedLRU } from "#runtime/bounded-lru"
import { BROWSER_PROVIDER_ID, type LocalFallbackQuery } from "#runtime/local-fallback"
import { GazetteerService } from "#runtime/page-services"
import {
	lookupPlaceAncestors,
	lookupPlaceWikidataID,
	placeTargetResult,
	resolvePlaceTarget,
} from "#runtime/place/target"
import { locatePointQuery, pointQueryResult } from "#runtime/point/place"
import { loadPointReader } from "#runtime/point/point-reader"
import { REMOTE_PARSE_STAGE_LABELS, remoteGeocode } from "#runtime/remote-geocoder"
import { usePageScope } from "#runtime/use/gazetteer-reload"
import { useGeoBias } from "#runtime/use/geo-bias"
import {
	explainReadFailure,
	type GeocoderRuntimeHandle,
	type GeocoderRuntimeOptions,
	POLYGON_CACHE_LIMIT,
} from "#runtime/use/geocoder-runtime"
import { AUTOCOMPLETE_LIMIT, mergeUnderseaSuggestions } from "#runtime/use/local-autocomplete"
import { useEarthMapStyle, useEarthOverlays } from "#runtime/use/map-surface"
import { readWOFPlace } from "#runtime/wof-place"

/**
 * The hosted API the page geocodes through, or `null` when the page runs the model in the browser.
 *
 * `?geocoder=local` selects the browser runtime, `?geocoder-api=<URL>` selects that API,
 * and otherwise the configured {@link EarthConfig.geocoderAPIURL} decides.
 */
export function remoteGeocoderURL(config: EarthConfig): URL | null {
	if (pageSearchParam("geocoder") === "local") return null

	const override = pageSearchParam("geocoder-api")

	return override ? new URL(override) : config.geocoderAPIURL
}

/**
 * The weight of the viewport center among a search's bias points, as the browser runtime weighs it.
 */
const VIEWPORT_BIAS_WEIGHT = 1

/**
 * The weight of the granted device location, as the browser runtime weighs it.
 */
const DEVICE_LOCATION_BIAS_WEIGHT = 0.6

/**
 * One query as both providers read it.
 *
 * The hosted API takes `bias`, and the browser pipeline takes `viewport`.
 */
export interface RemoteQuery extends LocalFallbackQuery {
	bias: GeocodeBiasPoint[]
}

/**
 * One answer from either provider.
 *
 * `engine` is the hosted engine's stamp, and `null` when the browser pipeline answered.
 */
export interface RemoteAnswer {
	result: ParseResult
	engine: EngineStamp | null
}

/**
 * The browser pipeline a hosted page falls back to.
 */
export interface LocalFallback {
	/**
	 * The provider the service asks when the hosted API cannot answer.
	 *
	 * It reports itself ready once the browser runtime has loaded its release.
	 */
	provider: GeocoderProvider<RemoteQuery, RemoteAnswer>
	/**
	 * Asks the page to mount the browser runtime.
	 *
	 * The mount starts the model download.
	 * Repeated calls are harmless.
	 */
	request: () => void
}

/**
 * The route of the hosted API that the page's `ReachabilityProvider` probes.
 *
 * The API Worker answers it with 503 when its backend is unavailable,
 * so a failing backend reads as unreachable.
 */
export function remoteGeocoderHealthURL(apiURL: URL): URL {
	return new URL("health", apiURL)
}

/**
 * Build the {@link GeocoderRuntime} that sends each address to the hosted API at `apiURL`.
 *
 * The runtime asks a {@linkcode GeocoderService} that binds the remote provider.
 * With a `fallback`, the service also binds the browser pipeline as its local provider.
 *
 * A query made while the nearest `ReachabilityProvider` reads offline skips the request.
 * It goes to the local provider when that provider is ready.
 *
 * Otherwise it rejects at once with a connectivity error instead of a failed fetch.
 *
 * The first remote failure asks the page for the browser runtime.
 * So does the first offline reading.
 *
 * The query that met the failure still rejects, because the model hasn't loaded yet.
 * A later query is answered in the browser.
 */
export function useRemoteGeocoderRuntime(
	apiURL: URL,
	{ config, initialCenter, initialZoom = 3, pageScope: sharedPageScope }: GeocoderRuntimeOptions,
	fallback: LocalFallback | null = null
): GeocoderRuntimeHandle {
	const mapStyle = useEarthMapStyle(config)
	const { overlays, activateOverlay } = useEarthOverlays(config)
	const geoBias = useGeoBias()
	const [engine, setEngine] = useState<EngineStamp | null>(null)
	const [answeredInBrowser, setAnsweredInBrowser] = useState(false)
	const { reading, read, recheck } = useConnectivity()

	const geometryLookup = useMemo(() => new RemotePlaceGeometryLookup(config.landmarkAPIURL), [config.landmarkAPIURL])

	const apiClient = useMemo(
		() => createMailwomanAPIClient({ apiURL, autocompleteURL: config.landmarkAPIURL }),
		[apiURL, config.landmarkAPIURL]
	)

	// React state keeps cached admin polygons so an asynchronous geometry arrival re-runs `resolveMapPlace`.
	const polygonInflightRef = useRef<Set<number>>(new Set())
	const [polygonCache, setPolygonCache] = useState<Map<number, PlaceGeometry | null>>(() => new Map())

	useEffect(() => {
		polygonInflightRef.current = new Set()
		// oxlint-disable-next-line react/set-state-in-effect -- Cached geometries belong to the configured gazetteer origin.
		setPolygonCache(new Map())
	}, [config.landmarkAPIURL])

	const service = useMemo(
		() =>
			new GeocoderService<RemoteQuery, RemoteAnswer>({
				remote: {
					id: apiURL.host,
					placement: ProviderPlacement.Remote,
					isReady: () => true,
					geocode: ({ input, bias }, { signal, onStage }) => remoteGeocode(apiClient, input, bias, { onStage }, signal),
				},
				local: fallback?.provider ?? null,
				connectivity: read,
				onRemoteUnavailable: () => {
					recheck()
					fallback?.request()
				},
			}),
		[apiClient, apiURL, read, recheck, fallback]
	)

	const ruledOut = offlineReason(reading) !== null

	// The service skips the request while the reading rules it out, so it reports no remote failure then.
	useEffect(() => {
		if (ruledOut) {
			fallback?.request()
		}
	}, [ruledOut, fallback])

	// Share one `pageScope` (`CandidateDatabaseService` + `GazetteerService`) with any local fallback runtime.
	const pageScope = usePageScope(config.sqliteRuntimeBaseURL, sharedPageScope)

	const ensureGazetteer = useCallback((): Promise<Gazetteer> => pageScope().resolve(GazetteerService), [pageScope])

	// A `wof:` query reads the containment chain from the browser gazetteer and fetches
	// its boundary geometry from the hosted gazetteer Worker, seeding `polygonCache`
	// so the overlay draws immediately without a second fetch or camera move.
	const readWOF = useCallback(
		async (id: number): Promise<ResolvedPlaceView> => {
			const gazetteer = await ensureGazetteer()
			const resolved = await readWOFPlace(gazetteer, id, geometryLookup)

			setPolygonCache((prev) => putBoundedLRU(prev, id, resolved.geometry, POLYGON_CACHE_LIMIT))

			return resolved.place
		},
		[ensureGazetteer, geometryLookup]
	)

	const getGazetteer = useCallback(() => ensureGazetteer().catch(() => null), [ensureGazetteer])

	const lookupWikidataID = useCallback(
		(place: ResolvedPlaceView) => lookupPlaceWikidataID(place, getGazetteer),
		[getGazetteer]
	)

	const lookupAncestors = useCallback((sprID: number) => lookupPlaceAncestors(sprID, getGazetteer), [getGazetteer])

	const runParseWithBias = useCallback(
		async (
			input: string,
			viewport: MapBias | null,
			hooks: { onStage: (stage: number) => void; target?: PlaceTarget | null }
		) => {
			if (hooks.target) {
				hooks.onStage(0)

				const started = performance.now()

				const place = await resolvePlaceTarget(input, hooks.target, {
					getGazetteer: () => ensureGazetteer().catch(() => null),
					readWOF,
					underseaFeaturesURL: config.underseaFeaturesURL,
				})

				if (place) {
					return placeTargetResult(input, place, performance.now() - started)
				}
			}

			// A point query has its own decoder, so it is answered without a request to the API.
			// The reader takes trimmed text, so the typed input is trimmed here.
			const point = (await loadPointReader())(input.trim())

			if (point) {
				hooks.onStage(0)

				const started = performance.now()
				const place = await locatePointQuery(point, viewport, readWOF).catch(explainReadFailure)

				return pointQueryResult(input, point, place, performance.now() - started)
			}

			const bias: GeocodeBiasPoint[] = []

			if (viewport) {
				bias.push({ lat: viewport.center[1], lon: viewport.center[0], weight: VIEWPORT_BIAS_WEIGHT })
			}

			if (geoBias.locationRef.current) {
				bias.push({ ...geoBias.locationRef.current, weight: DEVICE_LOCATION_BIAS_WEIGHT })
			}

			const { answer, placement } = await service.geocode({ input, bias, viewport }, { onStage: hooks.onStage })

			setEngine(answer.engine)
			setAnsweredInBrowser(placement === ProviderPlacement.Local)

			return answer.result
		},
		[service, geoBias.locationRef, readWOF, ensureGazetteer, config.underseaFeaturesURL]
	)

	const runParse = useCallback(
		(input: string, hooks: { onStage: (stage: number) => void }) => runParseWithBias(input, null, hooks),
		[runParseWithBias]
	)

	const autocomplete = useCallback(
		async (query: string, options?: AutocompleteRequestOptions): Promise<Suggestion[]> => {
			let places: Suggestion[]

			try {
				const suggestions = await apiClient.suggest(query, {
					limit: AUTOCOMPLETE_LIMIT,
					...(options?.near ? { near: options.near } : {}),
					...(typeof options?.zoom === "number" ? { zoom: options.zoom } : {}),
					...(options?.signal ? { signal: options.signal } : {}),
				})

				places = suggestions.map((suggestion) => ({
					id: suggestion.id,
					value: suggestion.value,
					...(suggestion.label ? { label: suggestion.label } : {}),
					...(suggestion.subtitle ? { subtitle: suggestion.subtitle } : {}),
					...(suggestion.kind ? { kind: suggestion.kind as Suggestion["kind"] } : {}),
					placetype: suggestion.placetype,
					lat: suggestion.lat,
					lon: suggestion.lon,
					...(suggestion.country ? { countryCode: suggestion.country } : {}),
					...(suggestion.source ? { source: suggestion.source } : {}),
					...(suggestion.action ? { action: suggestion.action } : {}),
				}))
			} catch (error) {
				if (options?.signal?.aborted) throw error

				places = []
			}

			return mergeUnderseaSuggestions(places, config.underseaFeaturesURL, query, AUTOCOMPLETE_LIMIT)
		},
		[apiClient, config.underseaFeaturesURL]
	)

	const resolveMapPlace = useCallback(
		(candidate: ResolvedPlaceView): ResolvedMapPlace => {
			const place: ResolvedMapPlace = { ...candidate }

			// Fetch simplified admin boundaries from the gazetteer Worker for real WOF places without a street tier.
			if (candidate.id && !place.tier) {
				const cached = polygonCache.get(candidate.id)

				if (cached != null) {
					place.geometry = cached
				} else if (!polygonCache.has(candidate.id) && !polygonInflightRef.current.has(candidate.id)) {
					polygonInflightRef.current.add(candidate.id)
					const placeID = candidate.id

					void (async () => {
						try {
							const geom = await geometryLookup.get(placeID)

							setPolygonCache((prev) => putBoundedLRU(prev, placeID, geom ?? null, POLYGON_CACHE_LIMIT))
						} catch (error) {
							console.warn("Hosted place polygon unavailable; falling back to point", error)

							setPolygonCache((prev) => putBoundedLRU(prev, placeID, null, POLYGON_CACHE_LIMIT))
						} finally {
							polygonInflightRef.current.delete(placeID)
						}
					})()
				}
			}

			return place
		},
		[geometryLookup, polygonCache]
	)

	const activeBackend = useMemo(() => {
		if (answeredInBrowser) return `${BROWSER_PROVIDER_ID} (${apiURL.host} did not answer)`

		return engine ? `${apiURL.host} (mailwoman ${engine.version})` : apiURL.host
	}, [answeredInBrowser, apiURL, engine])

	const runtime = useMemo<GeocoderRuntime>(
		() => ({
			ready: true,
			runParse,
			runParseWithBias,
			autocomplete,
			parseStageLabels: REMOTE_PARSE_STAGE_LABELS,
			loading: null,
			errorMessage: null,
			mapStyle,
			overlays,
			initialCenter: [initialCenter[0], initialCenter[1]],
			initialZoom,
			calibrator: null,
			resolveMapPlace,
			activeBackend,
		}),
		[
			activeBackend,
			autocomplete,
			initialCenter,
			initialZoom,
			mapStyle,
			overlays,
			resolveMapPlace,
			runParse,
			runParseWithBias,
		]
	)

	return {
		runtime,
		releases: [],
		geoBias: { active: geoBias.active, error: geoBias.error, toggle: geoBias.toggle },
		calibrator: null,
		traceParse: async () => null,
		supportsTrace: false,
		// The hosted geocoder loads no release in the page, so there's no ledger and no gazetteer to fail.
		gazetteerError: null,
		loadLedger: null,
		reloadStack: null,
		reloadGazetteer: null,
		reloadModel: null,
		lookupWikidataID,
		lookupAncestors,
		activateOverlay,
	}
}
