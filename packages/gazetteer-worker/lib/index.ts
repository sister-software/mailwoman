// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The gazetteer Worker answers place, landmark, street, crossing, POI, polygon geometry,
 *   and autocomplete lookups over service-binding RPC and cached HTTP routes.
 *   It reads sealed SQLite databases from R2.
 *
 *   It runs apart from the engine Worker so wa-sqlite's memory and chunk caches
 *   stay out of the isolate that holds the classifier.
 *
 *   OpenStreetMap databases sit in a bucket with no public route, so these bounded,
 *   rate-limited lookups are the one way to read them.
 */

import { checkEdgeAdmission, isOriginAdmitted } from "@mailwoman/api-kit/admission"
import { AUTOCOMPLETE_INDEX_VERSION, OSM_RELEASE } from "@mailwoman/browser-runtime/resources"
import { OPENSTREETMAP_CREDIT } from "@mailwoman/core/geocode"
import { isSyntheticPostcodeID, type LandmarkHit } from "@mailwoman/core/resolver"
import { ConsoleLogger } from "@mailwoman/logger"
import { subdivisionFromRegionName } from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import type {
	CrossingHit,
	CrossingTableQuery,
	StreetTableArea,
	StreetTableHit,
	StreetTableQuery,
} from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import type { ContainmentKind } from "@mailwoman/resolver-wof-sqlite/lookup/reverse"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import type { AutocompleteQueryOptions } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import type { PlaceGeometryRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/geometry"
import {
	LANDMARK_ROUTE,
	LandmarkSource,
	type LandmarkRouteResponse,
} from "@mailwoman/resolver-wof-wasm/remote/landmark"
import { HIGHLIGHTS_ROUTE, PLACE_SUMMARY_ROUTE } from "@mailwoman/resolver-wof-wasm/remote/place-info"
import {
	POI_ROUTE,
	type POIRouteHit,
	type POIRouteQuery,
	type POIRouteResponse,
} from "@mailwoman/resolver-wof-wasm/remote/poi"
import { CROSSING_ROUTE, STREET_ROUTE, type StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import type { AutocompleteSuggestion } from "@mailwoman/sdk/wire/autocomplete"
import type { ReversePlace } from "@mailwoman/sdk/wire/geocode"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { WorkerEntrypoint } from "cloudflare:workers"
import {
	isOSMFirstOrder,
	parseSourceOrder,
	resolveDefaultSourceOrder,
	SOURCE_ORDER,
	type SourceOrder,
} from "mailwoman/geocode/options/source-order"

import type { AddressPointWorkerHit, AddressPointWorkerQuery } from "#address-points"
import { answerAutocompleteRoute, buildQuantizedAutocompleteCacheURL, runWorkerAutocomplete } from "#autocomplete/route"
import {
	readCorrectionRankerFromR2,
	type CorrectionRankerQuery,
	type CorrectionRankerResponse,
} from "#correction-ranker"
import { fetchHighlights, parseHighlightsRegion } from "#highlights"
import { answerWellKnownRoute, isKnownGazetteerRoute, matchPlaceGeometryPath } from "#http-routes"
import { fetchPlaceSummary, parseQID, parseSummaryTitle } from "#place-summary"
import { POI_MAX_LIMIT } from "#poi"
import {
	assertWorkerSourceOrderAllowed,
	createWorkerWorkBudget,
	isShareAlikeDeclined,
	parseWorkerDataPolicy,
} from "#policy"
import {
	candidateDatabaseKey,
	GazetteerServices,
	type GazetteerWorkerEnv,
	gazetteerScope,
	LANDMARK_DATABASE_KEY,
	LandmarkLookupServices,
	OSM_PLACES_DATABASE_KEY,
	OSM_POI_DATABASE_KEY,
	OSM_STREET_TABLE_KEY,
	polygonsDatabaseKey,
	readAddressPointDetailStats,
	readCandidateDatabaseStats,
	readSpanIndexStats,
	resolveOptionalService,
	STREET_INDEX_KEY,
} from "#services"
import type {
	SpanIndexCacheStats,
	SpanIndexSearchHit,
	SpanIndexSearchQuery,
	SpanIndexTextSearchQuery,
} from "#span-index"
import { OPENSTREETMAP_LICENSE, resolveMultiSourceStreetQuery } from "#streets"

/**
 * One `findPlace` query, as the browser resolver's cascade sends it.
 */
export type PlaceQuery = Parameters<MailwomanLookupLike["findPlace"]>[0]

/**
 * The candidates for one query, in the shape the cascade reads.
 */
export type PlaceCandidates = Awaited<ReturnType<MailwomanLookupLike["findPlace"]>>

/**
 * Options extending a street or crossing RPC lookup with `#3515` source-order controls.
 */
export interface StreetSourceOptions {
	sourceOrder?: SourceOrder
	corroborate?: boolean
	/**
	 * Exclude OpenStreetMap street tables while still consulting permissive register street tables.
	 */
	excludeOSMSources?: boolean
}

/**
 * Input payload for `GazetteerWorker.reverse`.
 */
export interface WorkerReverseQuery {
	lat: number
	lon: number
	layers?: readonly string[]
	limit?: number
	radiusM?: number
}

/**
 * Result returned by `GazetteerWorker.reverse`.
 */
export interface WorkerReverseResult {
	lat: number
	lon: number
	containment: ContainmentKind
	hierarchy: ReversePlace[]
	pois?: POIRouteHit[]
	osmUsed: boolean
	osmRelease: string | null
}

const HTTP_OK = 200

/**
 * The longest name a lookup route reads.
 * A longer name answers 400 and reads no R2 object.
 */
const QUERY_NAME_LIMIT = 200

/**
 * The window of `env.LIMITER` in seconds, matching `wrangler.toml`, sent as `Retry-After` on 429.
 */
const LIMIT_PERIOD_SECONDS = 60

/**
 * Limiter key when `CF-Connecting-IP` is absent, such as in local development or tests.
 */
const UNIDENTIFIED_CLIENT = "unidentified"

/**
 * Internal cache-key query parameter carrying the active dataset version to bust `caches.default` on bumps.
 */
const CACHE_VERSION_PARAM = "__mw_v"

/**
 * HTTP attribution headers emitted on every response containing OpenStreetMap data,
 * matching `@mailwoman/api-kit`'s header names (`#2560`) plus `X-OSM-Release`.
 */
const OSM_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
	"X-Data-Attribution": OPENSTREETMAP_CREDIT,
	Link: '<https://www.openstreetmap.org/copyright>; rel="copyright"',
	"X-OSM-Release": OSM_RELEASE,
	"Access-Control-Expose-Headers": "X-Data-Attribution, X-OSM-Release, Link",
}

const CROSS_ORIGIN = { "Access-Control-Allow-Origin": "*" }

/**
 * The credit and license each landmark layer requires beside its hits.
 */
const LANDMARK_LICENSES: Record<LandmarkSource, Pick<LandmarkRouteResponse, "attribution" | "license">> = {
	[LandmarkSource.Wikidata]: { attribution: "Wikidata", license: "CC0-1.0" },
	[LandmarkSource.OpenStreetMap]: OPENSTREETMAP_LICENSE,
}

const WOF_LICENSE = {
	attribution: "Who's On First",
	license: "CC0-1.0",
} as const

function isLandmarkSource(source: string | null): source is LandmarkSource {
	return source === LandmarkSource.Wikidata || source === LandmarkSource.OpenStreetMap
}

/**
 * The most places one street or crossing read scopes to.
 */
const STREET_PLACE_LIMIT = 8

/**
 * The largest radius a street read searches, in meters.
 */
const STREET_RADIUS_LIMIT = 20_000

/**
 * The largest radius a POI read searches, in meters.
 */
const POI_RADIUS_LIMIT = 50_000

/**
 * Reads the route's repeated `place` parameter, or null when one is malformed or they exceed the limit.
 */
function readPlaces(url: URL): number[] | null {
	const places = url.searchParams.getAll("place").map(Number)

	return places.length <= STREET_PLACE_LIMIT && places.every(Number.isSafeInteger) ? places : null
}

/**
 * Reads the route's area parameters (`near` + `radius`, or `nearLat=...`, `nearLon=...`, `nearRadiusM=...`).
 * Returns `undefined` when absent and `null` when malformed.
 */
function readArea(url: URL, radiusLimit: number): StreetTableArea | undefined | null {
	const near = url.searchParams.get("near")

	if (near) {
		const [lat, lon] = near.split(",").map(Number)
		const radiusM = Number(url.searchParams.get("radius"))

		if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null

		if (!(radiusM > 0 && radiusM <= radiusLimit)) return null

		return { lat: lat!, lon: lon!, radiusM }
	}

	const rawLat = url.searchParams.get("nearLat")
	const rawLon = url.searchParams.get("nearLon")
	const rawRadius = url.searchParams.get("nearRadiusM")

	if (rawLat === null && rawLon === null && rawRadius === null) return undefined

	const lat = Number(rawLat)
	const lon = Number(rawLon)
	const radiusM = Number(rawRadius)

	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null

	if (!(radiusM > 0 && radiusM <= radiusLimit)) return null

	return { lat, lon, radiusM }
}

/**
 * Parses an optional positive integer query parameter within `[1, max]`, returning
 * `undefined` when absent and `null` when malformed or out of bounds.
 */
function readBoundedInt(value: string | null, max: number): number | undefined | null {
	if (value === null) return undefined

	if (!/^\d+$/.test(value)) return null

	const parsed = Number.parseInt(value, 10)

	return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : null
}

/**
 * Parses a positive safe integer id from a route segment or query parameter.
 */
function parsePositiveID(raw: string | null): number | null {
	if (!raw || !/^\d+$/.test(raw)) return null

	const parsed = Number.parseInt(raw, 10)

	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

/**
 * Extracts the raw `:id` segment from `/v1/place/:id/geometry`, or `null` when the path doesn't match.
 */
const isWrittenName = (value: string | undefined): value is string =>
	Boolean(value) && value!.length <= QUERY_NAME_LIMIT

/**
 * Builds the `caches.default` lookup Request, stamping `__mw_v` when a dataset version is given
 * so publishing a new artifact version or flipping `OSM_RELEASE` invalidates cached entries.
 */
function buildCacheKeyRequest(requestURL: string, cacheVersion?: string): Request {
	if (!cacheVersion) return new Request(requestURL, { method: "GET" })

	const keyed = new URL(requestURL)

	keyed.searchParams.set(CACHE_VERSION_PARAM, cacheVersion)

	return new Request(keyed.toString(), { method: "GET" })
}

/**
 * The service-binding and public HTTP entry point for the gazetteer Worker.
 *
 * Internal callers bind this Worker and invoke RPC methods directly, bypassing HTTP rate limiting.
 */
export default class GazetteerWorker extends WorkerEntrypoint<GazetteerWorkerEnv> {
	/**
	 * Answers one exact address-point lookup across permissive layers in `PUBLIC_BUCKET`
	 * and OpenStreetMap rooftop layers in `OSM_PLACES_BUCKET`, honoring `sourceOrder`.
	 */
	async findAddressPoint(query: AddressPointWorkerQuery): Promise<AddressPointWorkerHit | null> {
		parseWorkerDataPolicy(this.env)

		const sourceOrder = resolveDefaultSourceOrder({
			explicit: query.sourceOrder,
			env: this.env.MAILWOMAN_SOURCE_ORDER,
		})

		assertWorkerSourceOrderAllowed(sourceOrder, this.env)

		const scope = gazetteerScope(this.env)
		const reader = await scope.resolve(GazetteerServices.addressPoints)

		let subdivision = query.subdivision ?? null

		if (!subdivision && query.country && query.placeIDs?.length) {
			const candidateLookup = await scope.resolve(GazetteerServices.candidateLookup).catch(() => null)

			if (candidateLookup) {
				for (const placeID of query.placeIDs) {
					const regionName = await candidateLookup.regionNameForPlace(placeID).catch(() => null)

					if (!regionName) continue

					const derived = subdivisionFromRegionName(query.country, regionName)

					if (derived) {
						subdivision = derived

						break
					}
				}
			}
		}

		return reader.find({ ...query, ...(subdivision ? { subdivision } : {}), sourceOrder })
	}

	/**
	 * Answers one query with the browser lookup's candidates.
	 */
	async findPlace(query: PlaceQuery): Promise<PlaceCandidates> {
		const lookup = await gazetteerScope(this.env).resolve(GazetteerServices.candidateLookup)

		return lookup.findPlace(query)
	}

	/**
	 * Answers one name from one landmark layer, best first.
	 *
	 * Returns `[]` without reading `OSM_PLACES_BUCKET` when `source` is `openstreetmap`
	 * and `MAILWOMAN_DATA_POLICY` refuses share-alike (`no-share-alike` or `strict`).
	 */
	async findLandmarks(name: string, source: LandmarkSource): Promise<LandmarkHit[]> {
		const refuseShareAlike = isShareAlikeDeclined(this.env)

		if (source === LandmarkSource.OpenStreetMap && refuseShareAlike) {
			return []
		}

		const lookup = await gazetteerScope(this.env).resolve(LandmarkLookupServices[source])

		return lookup.find(name)
	}

	/**
	 * Returns the simplified Who's On First boundary polygon for `sprID`, or `null` when absent.
	 */
	async findPlaceGeometry(sprID: number): Promise<AreaGeometry | null> {
		if (!Number.isSafeInteger(sprID) || sprID <= 0 || isSyntheticPostcodeID(sprID)) return null

		const lookup = await gazetteerScope(this.env).resolve(GazetteerServices.polygonLookup)

		return lookup.get(sprID)
	}

	/**
	 * Returns ranked, multi-layer autocomplete suggestions over `.anct`, `candidate.db`,
	 * schema v2 street tables, address layers, and landmarks.
	 */
	async autocomplete(
		query: string,
		limitOrOptions?: number | AutocompleteQueryOptions
	): Promise<AutocompleteSuggestion[]> {
		const options: AutocompleteQueryOptions =
			typeof limitOrOptions === "number" ? { limit: limitOrOptions } : (limitOrOptions ?? {})

		const { suggestions } = await runWorkerAutocomplete(this.env, query, options)

		return suggestions
	}

	/**
	 * Answers a street query across manifest-discovered permissive street tables and global OpenStreetMap.
	 */
	async findStreets(query: StreetTableQuery & StreetSourceOptions): Promise<StreetRouteResponse<StreetTableHit>> {
		const { response } = await this.#findStreetsInternal(query)

		return response
	}

	/**
	 * Answers a street-crossing query across permissive street tables and global OpenStreetMap.
	 */
	async findCrossings(query: CrossingTableQuery & StreetSourceOptions): Promise<StreetRouteResponse<CrossingHit>> {
		const { response } = await this.#findCrossingsInternal(query)

		return response
	}

	/**
	 * Answers an OpenStreetMap POI query from `poi-osm.db`.
	 *
	 * @throws When `MAILWOMAN_DATA_POLICY` refuses share-alike (`no-share-alike` or `strict`).
	 */
	async findPOIs(query: POIRouteQuery): Promise<POIRouteResponse> {
		if (isShareAlikeDeclined(this.env)) {
			throw new Error("MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0); OpenStreetMap POI layer cannot be read.")
		}

		const scope = gazetteerScope(this.env)
		const lookup = await scope.resolve(GazetteerServices.osmPOILookup)

		let placeGeometry: AreaGeometry | null = null

		if (typeof query.place === "number" && !isSyntheticPostcodeID(query.place)) {
			const polygons = await resolveOptionalService(scope, GazetteerServices.polygonLookup)

			placeGeometry = polygons ? await polygons.get(query.place) : null
		}

		const hits = await lookup.find({ ...query, placeGeometry })

		return {
			hits,
			source: "openstreetmap",
			osmRelease: OSM_RELEASE,
			...OPENSTREETMAP_LICENSE,
		}
	}

	/**
	 * Resolves `(lat, lon)` to its containing administrative hierarchy over `admin-h3.db`
	 * + `wof-polygons.db`, plus optional nearest OpenStreetMap POIs when `"poi"` is requested.
	 *
	 * Enforces `MAILWOMAN_DATA_POLICY` before reading `poi-osm.db` and sets `osmUsed`
	 * strictly when an OpenStreetMap POI hit is included.
	 */
	async reverse(query: WorkerReverseQuery): Promise<WorkerReverseResult> {
		const rawLayers = query.layers?.map((layer) => layer.trim().toLowerCase()).filter((layer) => layer.length > 0) ?? []
		const wantsPOI = rawLayers.includes("poi")
		const placetypeFilter = rawLayers.filter((layer) => layer !== "admin" && layer !== "poi")
		const wantsAdmin = !rawLayers.length || rawLayers.includes("admin") || placetypeFilter.length > 0

		if (wantsPOI && isShareAlikeDeclined(this.env)) {
			throw new Error("MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0); OpenStreetMap POI layer cannot be read.")
		}

		const scope = gazetteerScope(this.env)

		let containment: ContainmentKind = "approximate"
		let hierarchy: ReversePlace[] = []

		if (wantsAdmin) {
			const reverseGeocoder = await resolveOptionalService(scope, GazetteerServices.reverseGeocoder)

			if (reverseGeocoder) {
				const adminResult = await reverseGeocoder.reverseGeocode(
					query.lat,
					query.lon,
					placetypeFilter.length ? { placetypes: placetypeFilter } : {}
				)

				containment = adminResult.containment
				hierarchy = query.limit != null ? adminResult.hierarchy.slice(0, query.limit) : adminResult.hierarchy
			}
		}

		let pois: POIRouteHit[] | undefined
		let osmUsed = false

		if (wantsPOI) {
			const poiLookup = await resolveOptionalService(scope, GazetteerServices.osmPOILookup)

			if (poiLookup) {
				pois = await poiLookup.findNearest({
					lat: query.lat,
					lon: query.lon,
					...(query.radiusM != null ? { radiusM: query.radiusM } : {}),
					...(query.limit != null ? { limit: query.limit } : {}),
				})

				osmUsed = pois.length > 0
			} else {
				pois = []
			}
		}

		return {
			lat: query.lat,
			lon: query.lon,
			containment,
			hierarchy,
			...(pois !== undefined ? { pois } : {}),
			osmUsed,
			osmRelease: osmUsed ? OSM_RELEASE : null,
		}
	}

	/**
	 * Searches the per-country `RBQ1` + `RBM1` span index in `PUBLIC_BUCKET`.
	 *
	 * Enforces a 4-country isolate LRU ceiling and charges uncached R2 reads against `WorkBudget`.
	 */
	async searchSpanIndex(query: SpanIndexSearchQuery): Promise<SpanIndexSearchHit[]> {
		const scope = gazetteerScope(this.env, query.budget ? { budget: createWorkerWorkBudget(query.budget) } : undefined)

		const reader = await scope.resolve(GazetteerServices.spanIndex)

		return reader.search(query)
	}

	/**
	 * Encodes `query.spanText` with the lazily loaded `span-embed-v1.mwn1` WASM runner in this
	 * isolate and searches the per-country `RBQ1` + `RBM1` span index in `PUBLIC_BUCKET`.
	 */
	async searchSpanIndexByText(query: SpanIndexTextSearchQuery): Promise<SpanIndexSearchHit[]> {
		const scope = gazetteerScope(this.env, query.budget ? { budget: createWorkerWorkBudget(query.budget) } : undefined)

		const reader = await scope.resolve(GazetteerServices.spanIndex)

		return reader.searchByText(query)
	}

	/**
	 * Reads and validates a published `correction-ranker.json` artifact from `PUBLIC_BUCKET`.
	 */
	async readCorrectionRanker(query?: CorrectionRankerQuery): Promise<CorrectionRankerResponse | null> {
		return readCorrectionRankerFromR2(this.env.PUBLIC_BUCKET, query)
	}

	/**
	 * Reports the open candidate database's read and statement-cache counters,
	 * or `null` before the first query opens it.
	 */
	readStats() {
		return readCandidateDatabaseStats()
	}

	/**
	 * Reports aggregate R2 read counters for opened address-point `detail.db` handles in this isolate.
	 */
	readAddressPointDetailStats() {
		return readAddressPointDetailStats()
	}

	/**
	 * Reports isolate LRU residency and R2 read counters for the per-country span-index cache.
	 */
	readSpanIndexStats(): SpanIndexCacheStats {
		return readSpanIndexStats()
	}

	/**
	 * Answers public read routes on `places.mailwoman.post` with per-IP rate limiting,
	 * version-keyed edge caching, consistent CORS headers, and ODbL attribution on OSM responses.
	 */
	override async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url)
		const corsHeaders = this.#corsHeaders(request)

		if (request.method !== "GET") {
			return new Response("The gazetteer Worker answers read-only GET routes and service-binding RPC.", {
				status: 404,
				headers: corsHeaders,
			})
		}

		const wellKnown = answerWellKnownRoute(url.pathname, CROSS_ORIGIN)

		if (wellKnown) return wellKnown

		const placeGeometrySegment = matchPlaceGeometryPath(url.pathname)

		if (!isKnownGazetteerRoute(url.pathname, placeGeometrySegment)) {
			return new Response("The gazetteer Worker answers place lookups over its service binding.", {
				status: 404,
				headers: corsHeaders,
			})
		}

		// Apply shared edge admission (allowed origins, API key, non-browser rule) when configured.
		const hasAdmissionConfig =
			this.env.MAILWOMAN_ALLOWED_ORIGINS != null ||
			this.env.MAILWOMAN_API_KEY != null ||
			this.env.MAILWOMAN_ALLOW_NON_BROWSER === "false"

		if (hasAdmissionConfig) {
			const rejected = await checkEdgeAdmission(request, {
				...(this.env.MAILWOMAN_ALLOWED_ORIGINS != null
					? { allowedOrigins: this.env.MAILWOMAN_ALLOWED_ORIGINS }
					: { allowedOrigins: "*" }),
				allowNonBrowser: this.env.MAILWOMAN_ALLOW_NON_BROWSER !== "false",
				...(this.env.MAILWOMAN_API_KEY ? { apiKey: this.env.MAILWOMAN_API_KEY } : {}),
			})

			if (rejected) return rejected
		}

		const rateLimited = await this.#enforceRateLimit(request)

		if (rateLimited) return this.#withCORSHeaders(rateLimited, corsHeaders)

		let policyVersion: string

		try {
			parseWorkerDataPolicy(this.env)
			policyVersion = this.env.MAILWOMAN_DATA_POLICY?.trim() || "standard"
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "Invalid MAILWOMAN_DATA_POLICY configuration")

			return new Response(error instanceof Error ? error.message : "Invalid MAILWOMAN_DATA_POLICY configuration.", {
				status: 500,
				headers: corsHeaders,
			})
		}

		let response: Response

		if (url.pathname === PLACE_SUMMARY_ROUTE) {
			response = await this.#answerCached(request, () => this.#answerPlaceSummary(url))
		} else if (url.pathname === HIGHLIGHTS_ROUTE) {
			response = await this.#answerCached(request, () => this.#answerHighlights(url))
		} else if (url.pathname === LANDMARK_ROUTE) {
			const source = url.searchParams.get("source")

			const version = `${source === LandmarkSource.OpenStreetMap ? OSM_PLACES_DATABASE_KEY : LANDMARK_DATABASE_KEY}|${policyVersion}`

			response = await this.#answerCached(request, () => this.#answerLandmarkRoute(url), version)
		} else if (url.pathname === STREET_ROUTE || url.pathname === CROSSING_ROUTE) {
			const defaultOrder = this.env.MAILWOMAN_SOURCE_ORDER?.trim() || SOURCE_ORDER.RegistersFirst
			const version = `${STREET_INDEX_KEY}|${OSM_STREET_TABLE_KEY}|${defaultOrder}|${policyVersion}`

			response = await this.#answerCached(request, () => this.#answerStreetRoute(url), version)
		} else if (url.pathname === POI_ROUTE) {
			const version = `${OSM_POI_DATABASE_KEY}|${polygonsDatabaseKey()}|${policyVersion}`

			response = await this.#answerCached(request, () => this.#answerPOIRoute(url), version)
		} else if (placeGeometrySegment !== null) {
			const version = polygonsDatabaseKey()

			response = await this.#answerCached(request, () => this.#answerPlaceGeometryRoute(placeGeometrySegment), version)
		} else {
			const version = `${candidateDatabaseKey()}|${AUTOCOMPLETE_INDEX_VERSION}|${STREET_INDEX_KEY}|${OSM_RELEASE}|${policyVersion}`
			const quantizedRequest = new Request(buildQuantizedAutocompleteCacheURL(url), { method: "GET" })

			response = await this.#answerCached(quantizedRequest, () => this.#answerAutocompleteRoute(url), version)
		}

		return this.#withCORSHeaders(response, corsHeaders)
	}

	#corsHeaders(request: Request): Record<string, string> {
		const configured = this.env.MAILWOMAN_ALLOWED_ORIGINS

		if (configured == null) return { ...CROSS_ORIGIN }

		const origin = request.headers.get("origin")

		if (origin && isOriginAdmitted(origin, configured)) {
			return { "Access-Control-Allow-Origin": origin, Vary: "Origin" }
		}

		return {}
	}

	#withCORSHeaders(response: Response, corsHeaders: Readonly<Record<string, string>>): Response {
		if (this.env.MAILWOMAN_ALLOWED_ORIGINS == null) return response

		const rewritten = new Response(response.body, response)

		rewritten.headers.delete("Access-Control-Allow-Origin")

		for (const [key, value] of Object.entries(corsHeaders)) {
			rewritten.headers.set(key, value)
		}

		return rewritten
	}

	async #enforceRateLimit(request: Request): Promise<Response | null> {
		const limiter = this.env.LIMITER

		if (!limiter) return null

		const key = request.headers.get("cf-connecting-ip")?.trim() || UNIDENTIFIED_CLIENT
		const { success } = await limiter.limit({ key })

		if (success) return null

		return Response.json(
			{ error: "rate limited" },
			{
				status: 429,
				headers: { ...CROSS_ORIGIN, "Retry-After": String(LIMIT_PERIOD_SECONDS) },
			}
		)
	}

	async #answerLandmarkRoute(url: URL): Promise<Response> {
		const name = url.searchParams.get("name")?.trim()
		const source = url.searchParams.get("source")

		if (!name || name.length > QUERY_NAME_LIMIT || !isLandmarkSource(source)) {
			return new Response(`name of 1 to ${QUERY_NAME_LIMIT} characters and a landmark source are required.`, {
				status: 400,
				headers: CROSS_ORIGIN,
			})
		}

		if (source === LandmarkSource.OpenStreetMap && isShareAlikeDeclined(this.env)) {
			return Response.json(
				{ error: "MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0)" },
				{ status: 403, headers: CROSS_ORIGIN }
			)
		}

		try {
			const answer: LandmarkRouteResponse = {
				hits: await this.findLandmarks(name, source),
				source,
				...LANDMARK_LICENSES[source],
			}

			const headers: Record<string, string> = {
				...CROSS_ORIGIN,
				"Cache-Control": "public, max-age=86400",
				...(source === LandmarkSource.OpenStreetMap ? OSM_RESPONSE_HEADERS : {}),
			}

			return Response.json(answer, { headers })
		} catch (error) {
			// A browser reads the status only when the failure holds the cross-origin header.
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, `The ${source} landmark layer could not be read`)

			return new Response(`The ${source} landmark layer could not be read.`, { status: 503, headers: CROSS_ORIGIN })
		}
	}

	async #findStreetsInternal(query: StreetTableQuery & StreetSourceOptions) {
		const refuseShareAlike = isShareAlikeDeclined(this.env)
		const excludeOSM = query.excludeOSMSources === true
		const allowOSM = !refuseShareAlike && !excludeOSM

		const sourceOrder = excludeOSM
			? SOURCE_ORDER.RegistersFirst
			: resolveDefaultSourceOrder({
					explicit: query.sourceOrder,
					env: this.env.MAILWOMAN_SOURCE_ORDER,
				})

		if (!excludeOSM) {
			assertWorkerSourceOrderAllowed(sourceOrder, this.env)
		}

		const scope = gazetteerScope(this.env)
		const reader = await scope.resolve(GazetteerServices.streetTables)

		return resolveMultiSourceStreetQuery<StreetTableHit>({
			sourceOrder,
			corroborate: query.corroborate,
			allowOSM,
			hasRegisterCatalog: () => reader.hasCatalog(),
			readRegister: () => reader.findStreets(query),
			readOSM: async () => {
				if (!allowOSM) return null

				const table = await resolveOptionalService(scope, GazetteerServices.osmStreetTable)

				return table ? table.findStreets(query) : null
			},
		})
	}

	async #findCrossingsInternal(query: CrossingTableQuery & StreetSourceOptions) {
		const refuseShareAlike = isShareAlikeDeclined(this.env)
		const excludeOSM = query.excludeOSMSources === true
		const allowOSM = !refuseShareAlike && !excludeOSM

		const sourceOrder = excludeOSM
			? SOURCE_ORDER.RegistersFirst
			: resolveDefaultSourceOrder({
					explicit: query.sourceOrder,
					env: this.env.MAILWOMAN_SOURCE_ORDER,
				})

		if (!excludeOSM) {
			assertWorkerSourceOrderAllowed(sourceOrder, this.env)
		}

		const scope = gazetteerScope(this.env)
		const reader = await scope.resolve(GazetteerServices.streetTables)

		return resolveMultiSourceStreetQuery<CrossingHit>({
			sourceOrder,
			corroborate: query.corroborate,
			allowOSM,
			hasRegisterCatalog: () => reader.hasCatalog(),
			readRegister: () => reader.findCrossings(query),
			readOSM: async () => {
				if (!allowOSM) return null

				const table = await resolveOptionalService(scope, GazetteerServices.osmStreetTable)

				return table ? table.findCrossings(query) : null
			},
		})
	}

	/**
	 * Answers `GET /v1/streets` and `GET /v1/crossings` with optional `country`, `near`, and `sourceOrder`.
	 */
	async #answerStreetRoute(url: URL): Promise<Response> {
		const places = readPlaces(url)
		const near = readArea(url, STREET_RADIUS_LIMIT)
		const rawCountry = url.searchParams.get("country")?.trim()
		const country = rawCountry ? rawCountry.toUpperCase() : undefined
		const rawSourceOrder = url.searchParams.get("sourceOrder")
		const corroborate = url.searchParams.get("corroborate") === "true"
		const refuse = (message: string) => new Response(message, { status: 400, headers: CROSS_ORIGIN })

		if (!places || near === null) {
			return refuse(`At most ${STREET_PLACE_LIMIT} place ids and a radius up to ${STREET_RADIUS_LIMIT} m are allowed.`)
		}

		if (country && !/^[A-Z]{2}$/.test(country)) {
			return refuse("country must be a two-letter ISO 3166-1 alpha-2 code.")
		}

		let sourceOrder: SourceOrder

		if (rawSourceOrder !== null) {
			const parsed = parseSourceOrder(rawSourceOrder)

			if (!parsed) {
				return refuse("sourceOrder must be registers-first, osm-first, or osm-first-strict.")
			}

			if (isOSMFirstOrder(parsed) && isShareAlikeDeclined(this.env)) {
				return Response.json(
					{ error: "MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0)" },
					{ status: 403, headers: CROSS_ORIGIN }
				)
			}

			sourceOrder = parsed
		} else {
			try {
				sourceOrder = resolveDefaultSourceOrder({ env: this.env.MAILWOMAN_SOURCE_ORDER })
				assertWorkerSourceOrderAllowed(sourceOrder, this.env)
			} catch (error) {
				ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "Invalid MAILWOMAN_SOURCE_ORDER configuration")

				return new Response(error instanceof Error ? error.message : "Invalid MAILWOMAN_SOURCE_ORDER configuration.", {
					status: 500,
					headers: CROSS_ORIGIN,
				})
			}
		}

		try {
			let result: { response: StreetRouteResponse<StreetTableHit | CrossingHit>; usesOSM: boolean }

			if (url.pathname === STREET_ROUTE) {
				const street = url.searchParams.get("street")?.trim()

				if (!isWrittenName(street) || (!places.length && !near)) {
					return refuse(`street of 1 to ${QUERY_NAME_LIMIT} characters and a place or a near point are required.`)
				}

				result = await this.#findStreetsInternal({
					street,
					places,
					...(country ? { country } : {}),
					...(near ? { near } : {}),
					sourceOrder,
					corroborate,
				})
			} else {
				const first = url.searchParams.get("first")?.trim()
				const second = url.searchParams.get("second")?.trim()

				if (!isWrittenName(first) || !isWrittenName(second)) {
					return refuse(`first and second of 1 to ${QUERY_NAME_LIMIT} characters are required.`)
				}

				result = await this.#findCrossingsInternal({
					first,
					second,
					places,
					...(country ? { country } : {}),
					...(near ? { near } : {}),
					sourceOrder,
					corroborate,
				})
			}

			const headers: Record<string, string> = {
				...CROSS_ORIGIN,
				"Cache-Control": "public, max-age=86400",
				...(result.usesOSM ? OSM_RESPONSE_HEADERS : {}),
			}

			return Response.json(result.response, { headers })
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "The street table could not be read")

			return new Response("The street table could not be read.", { status: 503, headers: CROSS_ORIGIN })
		}
	}

	/**
	 * Answers `GET /v1/pois?name=&near=&radius=&place=&country=&limit=` from `poi-osm.db`.
	 */
	async #answerPOIRoute(url: URL): Promise<Response> {
		const refuse = (message: string) => new Response(message, { status: 400, headers: CROSS_ORIGIN })
		const name = url.searchParams.get("name")?.trim()

		if (!isWrittenName(name)) {
			return refuse(`name of 1 to ${QUERY_NAME_LIMIT} characters is required.`)
		}

		const near = readArea(url, POI_RADIUS_LIMIT)

		if (near === null) {
			return refuse(`near must be lat,lon with a radius up to ${POI_RADIUS_LIMIT} m.`)
		}

		const placeParam = url.searchParams.get("place")
		const place = placeParam === null ? undefined : parsePositiveID(placeParam)

		if (place === null) {
			return refuse("place must be a positive integer Who's On First id.")
		}

		const limit = readBoundedInt(url.searchParams.get("limit"), POI_MAX_LIMIT)

		if (limit === null) {
			return refuse(`limit must be an integer between 1 and ${POI_MAX_LIMIT}.`)
		}

		const rawCountry = url.searchParams.get("country")?.trim()
		const country = rawCountry ? rawCountry.toUpperCase() : undefined

		if (country && !/^[A-Z]{2}$/.test(country)) {
			return refuse("country must be a two-letter ISO 3166-1 alpha-2 code.")
		}

		if (isShareAlikeDeclined(this.env)) {
			return Response.json(
				{ error: "MAILWOMAN_DATA_POLICY refuses share-alike (ODbL-1.0)" },
				{ status: 403, headers: CROSS_ORIGIN }
			)
		}

		try {
			const answer = await this.findPOIs({
				name,
				...(near ? { near } : {}),
				...(typeof place === "number" ? { place } : {}),
				...(country ? { country } : {}),
				...(typeof limit === "number" ? { limit } : {}),
			})

			return Response.json(answer, {
				headers: {
					...CROSS_ORIGIN,
					"Cache-Control": "public, max-age=86400",
					...OSM_RESPONSE_HEADERS,
				},
			})
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "The OpenStreetMap POI layer could not be read")

			return new Response("The OpenStreetMap POI layer could not be read.", { status: 503, headers: CROSS_ORIGIN })
		}
	}

	/**
	 * Answers `GET /v1/place/:id/geometry` from `wof-polygons.db`.
	 */
	async #answerPlaceGeometryRoute(rawID: string): Promise<Response> {
		const sprID = parsePositiveID(rawID)

		if (sprID === null) {
			return new Response("place id must be a positive integer.", { status: 400, headers: CROSS_ORIGIN })
		}

		try {
			const geometry = await this.findPlaceGeometry(sprID)

			if (!geometry) {
				return new Response("No polygon geometry found for this place.", {
					status: 404,
					headers: { ...CROSS_ORIGIN, "Cache-Control": "public, max-age=3600" },
				})
			}

			const answer: PlaceGeometryRouteResponse = {
				id: sprID,
				geometry,
				...WOF_LICENSE,
			}

			return Response.json(answer, {
				headers: { ...CROSS_ORIGIN, "Cache-Control": "public, max-age=86400" },
			})
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "The polygon database could not be read")

			return new Response("The polygon database could not be read.", { status: 503, headers: CROSS_ORIGIN })
		}
	}

	async #answerAutocompleteRoute(url: URL): Promise<Response> {
		return answerAutocompleteRoute(this.env, url, { crossOrigin: CROSS_ORIGIN, osm: OSM_RESPONSE_HEADERS })
	}

	async #answerCached(request: Request, produce: () => Promise<Response>, cacheVersion?: string): Promise<Response> {
		const cacheStorage = Reflect.get(globalThis, "caches") as { default?: Cache } | undefined
		const edgeCache = cacheStorage?.default
		const cacheKey = buildCacheKeyRequest(request.url, cacheVersion)

		if (edgeCache) {
			const cached = await edgeCache.match(cacheKey)

			if (cached) return cached
		}

		const response = await produce()

		if (edgeCache && response.status === HTTP_OK) {
			this.ctx.waitUntil(edgeCache.put(cacheKey, response.clone()))
		}

		return response
	}

	/**
	 * Answers `GET /v1/place-summary?qid=Q...` or `?title=...` from Wikidata and Wikipedia.
	 */
	async #answerPlaceSummary(url: URL): Promise<Response> {
		const qid = parseQID(url.searchParams.get("qid"))
		const title = parseSummaryTitle(url.searchParams.get("title"))

		if (!qid && !title) {
			return new Response("A Wikidata qid (Q…) or title parameter is required.", {
				status: 400,
				headers: CROSS_ORIGIN,
			})
		}

		try {
			const summary = await fetchPlaceSummary({ qid, title })

			if (!summary) {
				return new Response(null, {
					status: 204,
					headers: { ...CROSS_ORIGIN, "Cache-Control": "public, max-age=3600" },
				})
			}

			return Response.json(summary, {
				headers: { ...CROSS_ORIGIN, "Cache-Control": "public, max-age=43200, s-maxage=86400" },
			})
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "The place summary upstream could not be read")

			return new Response("The place summary could not be read.", { status: 503, headers: CROSS_ORIGIN })
		}
	}

	/**
	 * Answers `GET /v1/highlights?region=world|europe|...&q=...` from curated public RSS feeds.
	 */
	async #answerHighlights(url: URL): Promise<Response> {
		const region = parseHighlightsRegion(url.searchParams.get("region"))
		const placeName = url.searchParams.get("q")

		try {
			const highlights = await fetchHighlights({ region, placeName })

			return Response.json(highlights, {
				headers: { ...CROSS_ORIGIN, "Cache-Control": "public, max-age=900, s-maxage=1200" },
			})
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").error({ err: error }, "The highlights feeds could not be read")

			return new Response("The highlights feeds could not be read.", { status: 503, headers: CROSS_ORIGIN })
		}
	}
}
