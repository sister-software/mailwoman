// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Per-request service registries backed by an isolate-level pure-data cache.
 *
 * Each request builds its own `ServiceRegistry` bound to its own `env` R2 bindings
 * so no in-flight `Promise` or `R2Bucket` reference ever crosses requests in `workerd`.
 * Resolved byte chunks, object sizes, decoded `.anct` tries, manifests, static metadata,
 * and idle `wa-sqlite` handles live in the isolate cache for warm reuse.
 */

import type { R2Bucket, R2ObjectBody } from "@cloudflare/workers-types"
import { Ancestrie } from "@mailwoman/ancestrie"
import { type AutocompleteIndexManifest, PlaceAutocompleteIndex } from "@mailwoman/browser-runtime/autocomplete-index"
import {
	ADMIN_GAZETTEER_VERSION,
	AUTOCOMPLETE_INDEX_EXTENSION,
	AUTOCOMPLETE_INDEX_VERSION,
	OSM_RELEASE,
	osmPlacesDatabaseKey,
	osmPOIDatabaseKey,
	osmStreetTableKey,
	WOF_POLYGONS_VERSION,
} from "@mailwoman/browser-runtime/resources"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import type { CandidateAutocompleteMetadataCache } from "@mailwoman/resolver-wof-sqlite/candidate/autocomplete"
import { RangeLandmarkLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/landmark"
import { makeRangePolygonLookup, WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"
import { RangeReverseGeocoder } from "@mailwoman/resolver-wof-wasm/httpvfs/reverse"
import { RangeStreetTable } from "@mailwoman/resolver-wof-wasm/httpvfs/street/table"
import { LandmarkSource } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { createToken, ServiceRegistry, type ServiceToken } from "async-init"

import { createR2AddressPointCache, type R2AddressPointCache, R2AddressPointReader } from "#address-points"
import { CandidateAutocompleteLookup } from "#autocomplete"
import { type POIMetadataCache, RangePOILookup } from "#poi"
import { createWorkerWorkBudget, isShareAlikeDeclined } from "#policy"
import {
	openR2Database,
	R2DatabaseCache,
	R2ObjectAbsentError,
	type R2Database,
	type R2DatabaseStats,
} from "#r2-database"
import {
	createR2SpanIndexCache,
	type R2SpanIndexCache,
	R2SpanIndexReader,
	readR2SpanIndexCacheStats,
	type SpanIndexCacheStats,
} from "#span-index"
import {
	createR2StreetTableCache,
	DEFAULT_STREET_INDEX_KEY,
	type R2StreetTableCache,
	R2StreetTableReader,
} from "#streets"

/**
 * Per-key request budget, matching Cloudflare's Workers Rate Limiting binding (`[[ratelimits]]`).
 */
export interface GazetteerRequestLimiter {
	limit(options: { key: string }): Promise<{ success: boolean }>
}

/**
 * The bindings `wrangler.toml` declares.
 */
export interface GazetteerWorkerEnv {
	/**
	 * The public asset bucket holding `candidate.db`, `wof-polygons.db`, Wikidata landmarks,
	 * manifest-driven permissive address points, and permissive street tables.
	 */
	PUBLIC_BUCKET: R2Bucket
	/**
	 * The bucket that holds OpenStreetMap databases (`places-osm.db`, `poi-osm.db`, global `streets.db`).
	 * None of these keys match a tile Worker route.
	 */
	OSM_PLACES_BUCKET: R2Bucket
	/**
	 * Optional per-IP rate limiter for public HTTP routes.
	 *
	 * Internal `WorkerEntrypoint` RPC calls bypass `fetch` and never consume this budget.
	 */
	LIMITER?: GazetteerRequestLimiter
	/**
	 * Optional default retrieval source order (`registers-first`, `osm-first`, or `osm-first-strict`)
	 * applied when a street or crossing RPC call or HTTP route omits `sourceOrder`.
	 */
	MAILWOMAN_SOURCE_ORDER?: string
	/**
	 * Optional data-license policy (`standard`, `strict`, or comma-separated `no-*` rules)
	 * preventing OpenStreetMap ODbL layers from being consulted.
	 */
	MAILWOMAN_DATA_POLICY?: string
	/**
	 * Optional comma-separated allowed browser origins (`*` or explicit origins)
	 * enforced on public HTTP `fetch`.
	 */
	MAILWOMAN_ALLOWED_ORIGINS?: string
	/**
	 * Set `"false"` to refuse non-browser HTTP requests lacking an `Origin` header.
	 *
	 * @defaultValue `"true"` (public read routes admit non-browser clients unless restricted)
	 */
	MAILWOMAN_ALLOW_NON_BROWSER?: string
	/**
	 * Optional static API key verified on public HTTP `fetch` (never on internal RPC calls).
	 */
	MAILWOMAN_API_KEY?: string
	/**
	 * Set `"true"` to enable OGC API - Features `/collections/{collectionId}/items` on public HTTP `fetch`.
	 */
	MAILWOMAN_SERVE_ITEMS?: string
}

/**
 * Lookup interface for simplified Who's On First place boundaries in `wof-polygons.db`.
 */
export interface PolygonLookup {
	get(id: number): Promise<AreaGeometry | null>
}

/**
 * The key of the admin gazetteer's candidate database in the public bucket:
 * the browser's `adminGazetteerURL()` path, without the bucket's host.
 */
export function candidateDatabaseKey(): string {
	return `mailwoman/gazetteer/${ADMIN_GAZETTEER_VERSION}/candidate.db`
}

/**
 * The key of the Who's On First boundary database in the public bucket:
 * the browser's `wofPolygonsURL()` path, without the bucket's host.
 */
export function polygonsDatabaseKey(): string {
	return `mailwoman/polygons/${WOF_POLYGONS_VERSION}/wof-polygons.db`
}

/**
 * The key of the multi-resolution H3 admin reverse sidecar (`admin-h3.db`) in the public bucket.
 */
export function adminH3DatabaseKey(): string {
	return `mailwoman/gazetteer/${ADMIN_GAZETTEER_VERSION}/admin-h3.db`
}

/**
 * The key of the Wikidata landmark database in the public bucket.
 */
export const LANDMARK_DATABASE_KEY = "mailwoman/landmarks/2026-11-06/landmarks.db"

/**
 * The key of the OpenStreetMap place database, derived from the shared `OSM_RELEASE` planet date.
 */
export const OSM_PLACES_DATABASE_KEY = osmPlacesDatabaseKey(OSM_RELEASE)

/**
 * The key of the OpenStreetMap POI database, derived from the shared `OSM_RELEASE` planet date.
 */
export const OSM_POI_DATABASE_KEY = osmPOIDatabaseKey(OSM_RELEASE)

/**
 * The key of the top-level permissive street-table catalog in the public bucket.
 */
export const STREET_INDEX_KEY = DEFAULT_STREET_INDEX_KEY

/**
 * The key of the global OpenStreetMap street table, derived from the shared `OSM_RELEASE` planet date.
 */
export const OSM_STREET_TABLE_KEY = osmStreetTableKey(OSM_RELEASE)

/**
 * The most rows one name reads from a landmark layer, best first.
 *
 * On the 2026-08-03 planet build, 1,303 of 3,778,629 names hold more rows than this.
 */
const LANDMARK_ROW_LIMIT = 100

// Secondary databases probe clustered keys, so 64 chunks of 64 KiB (4 MiB) keep worst-case
// isolate RAM below the 128 MiB Workers ceiling (at most 3 permissive street tables = 12 MiB).
const SECONDARY_DATABASE_CACHE = { maxChunks: 64 }
// Cap `admin-h3.db` at 32 chunks of 64 KiB (2 MiB) and 1 idle handle to stay inside the 128 MiB isolate ceiling.
const ADMIN_H3_DATABASE_CACHE = { maxChunks: 32, maxIdleConnections: 1 }
const CANDIDATE_DATABASE_CONCURRENCY = 4
const PERMISSIVE_STREET_TABLE_LIMIT = 3
const GZIP_MAGIC_BYTE_0 = 0x1f
const GZIP_MAGIC_BYTE_1 = 0x8b

/**
 * Decodes an `.anct` partition body, inflating gzip-compressed R2 objects
 * before passing raw `ANCT` bytes to `Ancestrie.from`.
 *
 * `publish-public-bucket.ts` uploads `.anct` files with `Content-Encoding: gzip`,
 * and Workers' R2 binding returns raw stored bytes rather than auto-decompressing.
 */
async function readAncestrieBytes(object: R2ObjectBody): Promise<Uint8Array> {
	const raw = new Uint8Array(await object.arrayBuffer())
	const isGzip = raw.byteLength >= 2 && raw[0] === GZIP_MAGIC_BYTE_0 && raw[1] === GZIP_MAGIC_BYTE_1

	if (!isGzip) return raw

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(raw)
			controller.close()
		},
	}).pipeThrough(new DecompressionStream("gzip"))

	return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Maximum `.anct` partitions held in isolate memory (<= ~6 MiB inside the 128 MiB Workers ceiling).
 */
const AUTOCOMPLETE_PARTITION_LRU_LIMIT = 8

/**
 * The R2 key prefix for the partitioned `.anct` autocomplete index in `PUBLIC_BUCKET`.
 */
export function autocompleteIndexPrefix(): string {
	return `mailwoman/autocomplete/${AUTOCOMPLETE_INDEX_VERSION}`
}

/**
 * Pure-data isolate cache shared across request-scoped service registries.
 */
interface GazetteerIsolateCache {
	readonly candidateDatabase: R2DatabaseCache
	readonly adminH3Database: R2DatabaseCache
	readonly polygonsDatabase: R2DatabaseCache
	readonly wikidataLandmarksDatabase: R2DatabaseCache
	readonly osmLandmarksDatabase: R2DatabaseCache
	readonly osmStreetDatabase: R2DatabaseCache
	readonly osmPOIDatabase: R2DatabaseCache
	ancestrieManifest?: AutocompleteIndexManifest | null
	readonly ancestriePartitions: Map<string, Ancestrie>
	readonly streetTables: R2StreetTableCache
	readonly addressPoints: R2AddressPointCache
	readonly spanIndex: R2SpanIndexCache
	readonly poiMetadata: POIMetadataCache
	readonly candidateAutocompleteMeta: CandidateAutocompleteMetadataCache
}

function createGazetteerIsolateCache(): GazetteerIsolateCache {
	return {
		candidateDatabase: new R2DatabaseCache(candidateDatabaseKey(), {
			maxIdleConnections: CANDIDATE_DATABASE_CONCURRENCY,
		}),
		adminH3Database: new R2DatabaseCache(adminH3DatabaseKey(), ADMIN_H3_DATABASE_CACHE),
		polygonsDatabase: new R2DatabaseCache(polygonsDatabaseKey(), SECONDARY_DATABASE_CACHE),
		wikidataLandmarksDatabase: new R2DatabaseCache(LANDMARK_DATABASE_KEY, SECONDARY_DATABASE_CACHE),
		osmLandmarksDatabase: new R2DatabaseCache(OSM_PLACES_DATABASE_KEY, SECONDARY_DATABASE_CACHE),
		osmStreetDatabase: new R2DatabaseCache(OSM_STREET_TABLE_KEY, SECONDARY_DATABASE_CACHE),
		osmPOIDatabase: new R2DatabaseCache(OSM_POI_DATABASE_KEY, SECONDARY_DATABASE_CACHE),
		ancestriePartitions: new Map(),
		streetTables: createR2StreetTableCache(),
		addressPoints: createR2AddressPointCache(),
		spanIndex: createR2SpanIndexCache(),
		poiMetadata: {},
		candidateAutocompleteMeta: {},
	}
}

/**
 * The tokens of the Worker's services.
 */
export const GazetteerServices = {
	candidateDatabase: createToken<R2Database>("candidate-database"),
	candidateLookup: createToken<WOFCandidateTableLookup>("candidate-lookup"),
	ancestrieIndex: createToken<PlaceAutocompleteIndex | null>("ancestrie-index"),
	candidateAutocomplete: createToken<CandidateAutocompleteLookup>("candidate-autocomplete"),
	polygonLookup: createToken<PolygonLookup>("polygon-lookup"),
	reverseGeocoder: createToken<RangeReverseGeocoder>("reverse-geocoder"),
	addressPoints: createToken<R2AddressPointReader>("address-points"),
	spanIndex: createToken<R2SpanIndexReader>("span-index"),
	streetTables: createToken<R2StreetTableReader>("street-tables"),
	osmStreetTable: createToken<RangeStreetTable>("osm-street-table"),
	osmPOILookup: createToken<RangePOILookup>("osm-poi-lookup"),
} as const

/**
 * The token of each landmark layer's lookup.
 */
export const LandmarkLookupServices: Record<LandmarkSource, ServiceToken<RangeLandmarkLookup>> = {
	[LandmarkSource.Wikidata]: createToken("landmarks-wikidata"),
	[LandmarkSource.OpenStreetMap]: createToken("landmarks-openstreetmap"),
}

/**
 * Resolves an optional database service, returning `null` only when the R2 object is absent.
 *
 * Any I/O or SQLite failure propagates so unreadable artifacts never masquerade as empty results.
 */
export async function resolveOptionalService<T>(scope: ServiceRegistry, token: ServiceToken<T>): Promise<T | null> {
	try {
		return await scope.resolve(token)
	} catch (error) {
		if (error instanceof R2ObjectAbsentError) return null

		throw error
	}
}

function buildGazetteerScope(
	env: GazetteerWorkerEnv,
	cache: GazetteerIsolateCache,
	budget: WorkBudgetTracker = createWorkerWorkBudget()
): ServiceRegistry {
	const scope = new ServiceRegistry()
	const secondaryOptions = { ...SECONDARY_DATABASE_CACHE, budget }

	scope.define(GazetteerServices.candidateDatabase, {
		build: () =>
			openR2Database(env.PUBLIC_BUCKET, candidateDatabaseKey(), {
				cache: cache.candidateDatabase,
				maxConcurrency: CANDIDATE_DATABASE_CONCURRENCY,
				budget,
			}),
	})

	scope.define(GazetteerServices.candidateLookup, {
		needs: { database: GazetteerServices.candidateDatabase },
		build: ({ database }) => new WOFCandidateTableLookup(database),
	})

	scope.define(GazetteerServices.ancestrieIndex, {
		build: async () => {
			const prefix = autocompleteIndexPrefix()
			let manifest = cache.ancestrieManifest

			if (manifest === undefined) {
				const manifestObject = await env.PUBLIC_BUCKET.get(`${prefix}/index.json`)

				manifest = manifestObject ? ((await manifestObject.json()) as AutocompleteIndexManifest) : null
				cache.ancestrieManifest = manifest
			}

			if (!manifest) return null

			const resolvedManifest = manifest

			return new PlaceAutocompleteIndex(
				async () => resolvedManifest,
				async (partition) => {
					const cached = cache.ancestriePartitions.get(partition)

					if (cached) {
						cache.ancestriePartitions.delete(partition)
						cache.ancestriePartitions.set(partition, cached)

						return cached
					}

					const object = await env.PUBLIC_BUCKET.get(`${prefix}/${partition}${AUTOCOMPLETE_INDEX_EXTENSION}`)

					if (!object) {
						throw new R2ObjectAbsentError(`${prefix}/${partition}${AUTOCOMPLETE_INDEX_EXTENSION}`)
					}

					const decoded = Ancestrie.from(await readAncestrieBytes(object))

					cache.ancestriePartitions.set(partition, decoded)

					if (cache.ancestriePartitions.size > AUTOCOMPLETE_PARTITION_LRU_LIMIT) {
						const oldest = cache.ancestriePartitions.keys().next().value

						if (typeof oldest === "string") {
							cache.ancestriePartitions.delete(oldest)
						}
					}

					return decoded
				},
				{ maxPartitions: AUTOCOMPLETE_PARTITION_LRU_LIMIT }
			)
		},
	})

	scope.define(GazetteerServices.candidateAutocomplete, {
		needs: {
			ancestrieIndex: GazetteerServices.ancestrieIndex,
		},
		build: ({ ancestrieIndex }) =>
			new CandidateAutocompleteLookup(() => scope.resolve(GazetteerServices.candidateDatabase), {
				ancestrieIndex,
				metadataCache: cache.candidateAutocompleteMeta,
				ancestorParallelism: CANDIDATE_DATABASE_CONCURRENCY,
			}),
	})

	scope.define(GazetteerServices.polygonLookup, {
		build: async () => {
			const lookup = makeRangePolygonLookup(
				await openR2Database(env.PUBLIC_BUCKET, polygonsDatabaseKey(), {
					...secondaryOptions,
					cache: cache.polygonsDatabase,
				})
			)

			return {
				get: (id: number) => lookup.get(id) as Promise<AreaGeometry | null>,
			}
		},
	})

	scope.define(GazetteerServices.reverseGeocoder, {
		build: async () => {
			const database = await openR2Database(env.PUBLIC_BUCKET, adminH3DatabaseKey(), {
				maxChunks: ADMIN_H3_DATABASE_CACHE.maxChunks,
				budget,
				cache: cache.adminH3Database,
			})

			const polygons = await resolveOptionalService(scope, GazetteerServices.polygonLookup)
			const ancestors = await resolveOptionalService(scope, GazetteerServices.candidateLookup)

			return new RangeReverseGeocoder({
				database,
				polygons,
				ancestors,
			})
		},
	})

	scope.define(LandmarkLookupServices[LandmarkSource.Wikidata], {
		build: async () =>
			new RangeLandmarkLookup(
				await openR2Database(env.PUBLIC_BUCKET, LANDMARK_DATABASE_KEY, {
					...secondaryOptions,
					cache: cache.wikidataLandmarksDatabase,
				}),
				LANDMARK_ROW_LIMIT
			),
	})

	scope.define(LandmarkLookupServices[LandmarkSource.OpenStreetMap], {
		build: async () =>
			new RangeLandmarkLookup(
				await openR2Database(env.OSM_PLACES_BUCKET, OSM_PLACES_DATABASE_KEY, {
					...secondaryOptions,
					cache: cache.osmLandmarksDatabase,
				}),
				LANDMARK_ROW_LIMIT
			),
	})

	scope.define(GazetteerServices.addressPoints, {
		build: () => {
			const refuseShareAlike = isShareAlikeDeclined(env)

			return new R2AddressPointReader(env.PUBLIC_BUCKET, {
				...(refuseShareAlike ? {} : { osmBucket: env.OSM_PLACES_BUCKET }),
				osmRelease: OSM_RELEASE,
				databaseOptions: secondaryOptions,
				cache: cache.addressPoints,
			})
		},
	})

	scope.define(GazetteerServices.spanIndex, {
		build: () =>
			new R2SpanIndexReader(env.PUBLIC_BUCKET, {
				cache: cache.spanIndex,
				budget,
			}),
	})

	scope.define(GazetteerServices.streetTables, {
		build: () =>
			new R2StreetTableReader(env.PUBLIC_BUCKET, {
				indexKey: STREET_INDEX_KEY,
				databaseOptions: secondaryOptions,
				maxOpenTables: PERMISSIVE_STREET_TABLE_LIMIT,
				cache: cache.streetTables,
			}),
	})

	scope.define(GazetteerServices.osmStreetTable, {
		build: async () =>
			new RangeStreetTable(
				await openR2Database(env.OSM_PLACES_BUCKET, OSM_STREET_TABLE_KEY, {
					...secondaryOptions,
					cache: cache.osmStreetDatabase,
				})
			),
	})

	scope.define(GazetteerServices.osmPOILookup, {
		build: async () =>
			new RangePOILookup(
				await openR2Database(env.OSM_PLACES_BUCKET, OSM_POI_DATABASE_KEY, {
					...secondaryOptions,
					cache: cache.osmPOIDatabase,
				}),
				cache.poiMetadata
			),
	})

	return scope
}

/**
 * Options for per-request gazetteer scope construction.
 */
export interface GazetteerScopeOptions {
	/**
	 * Optional per-request deterministic work budget overriding {@link createWorkerWorkBudget}.
	 */
	budget?: WorkBudgetTracker
}

/**
 * Defines the Worker's services on a new isolated registry, reading each database from `env`'s buckets.
 */
export function createGazetteerScope(env: GazetteerWorkerEnv, options?: GazetteerScopeOptions): ServiceRegistry {
	return buildGazetteerScope(env, createGazetteerIsolateCache(), options?.budget)
}

const isolateCache = createGazetteerIsolateCache()

/**
 * Creates a request-scoped service registry backed by the isolate's pure-data cache.
 *
 * Every request binds its own `env` R2 buckets and per-request {@link WorkBudgetTracker}
 * so concurrent or aborted requests never share in-flight I/O promises or work counters.
 * Warm requests still reuse cached chunks, decoded tries, manifests, and idle SQLite handles.
 */
export function gazetteerScope(env: GazetteerWorkerEnv, options?: GazetteerScopeOptions): ServiceRegistry {
	return buildGazetteerScope(env, isolateCache, options?.budget)
}

/**
 * The read counters of the candidate database, or `null` before a request has opened it.
 */
export async function readCandidateDatabaseStats(): Promise<R2DatabaseStats | null> {
	return isolateCache.candidateDatabase.isOpened ? isolateCache.candidateDatabase.stats() : null
}

/**
 * Aggregate R2 read counters across all opened address-point `detail.db` caches in this isolate.
 *
 * Returns zero requests and zero bytes while every single-hit address lookup stays on `lookup.db`.
 */
export function readAddressPointDetailStats(): {
	openedDatabases: number
	requests: number
	bytes: number
} {
	let openedDatabases = 0
	let requests = 0
	let bytes = 0

	for (const [key, dbCache] of isolateCache.addressPoints.databases) {
		if (!key.includes(":detail:") || !dbCache.isOpened) continue

		const stats = dbCache.stats()

		openedDatabases++
		requests += stats.requests
		bytes += stats.bytes
	}

	return { openedDatabases, requests, bytes }
}

/**
 * Resident LRU residency and R2 read counters for the isolate's per-country span-index cache.
 */
export function readSpanIndexStats(): SpanIndexCacheStats {
	return readR2SpanIndexCacheStats(isolateCache.spanIndex)
}
