// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Manifest-driven address-point reader for the gazetteer Worker.
 *
 *   It runs `AddressKeyPointLookup` over `R2Database`, matching Node and Earth.
 *
 *   Permissive layers live in `PUBLIC_BUCKET`.
 *   OpenStreetMap layers live in `OSM_PLACES_BUCKET` under `osm-planet/<release>/address/<cc>/`.
 *
 *   Multi-source selection honors `#3515` `sourceOrder` and corroboration rules.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import { OSM_RELEASE, osmAddressLayerManifestKey, osmAddressLayerObjectKey } from "@mailwoman/browser-runtime/resources"
import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	type CorroborationEndpoint,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import type { AddressPointHit, AddressPointLookup } from "@mailwoman/core/resolver"
import {
	AddressKeyPointLookup,
	type AddressPrefixHit,
	type AddressPrefixQuery,
} from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import {
	type AddressLayerManifestLike,
	type AddressLayerRegionEntry,
	parseAddressLayerManifest,
	selectAddressLayerRegion,
} from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import { type CountryLayerIndex, parseCountryLayerIndex } from "@mailwoman/resolver-wof-sqlite/country-index"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import {
	isOSMFirstOrder,
	SOURCE_ORDER,
	type SourceOrder,
	usesDesignatedRegisterPrecedence,
} from "mailwoman/geocode/options/source-order"

import { openR2Database, R2DatabaseCache, R2ObjectAbsentError, type R2DatabaseOptions } from "#r2-database"

/**
 * One address-point lookup request sent to the gazetteer Worker over RPC.
 */
export type AddressPointWorkerQuery = Parameters<AddressPointLookup["find"]>[0] & {
	/**
	 * ISO 3166-1 alpha-2 country code whose address-layer manifest is consulted.
	 */
	country: string
	/**
	 * Optional ISO 3166-2 subdivision code (such as `US-WI`) used to select the manifest region.
	 */
	subdivision?: string | null
	/**
	 * Optional `#3515` retrieval source order (`registers-first`, `osm-first`, or `osm-first-strict`).
	 */
	sourceOrder?: SourceOrder
	/**
	 * When true, probes OpenStreetMap alongside permissive registers and attaches `corroboration`.
	 */
	corroborate?: boolean
	/**
	 * When true, skips `OSM_PLACES_BUCKET` entirely so OpenStreetMap layers receive zero calls.
	 */
	excludeOSMSources?: boolean
}

/**
 * Exact address-point hit returned by the gazetteer Worker, with optional `#3515` corroboration.
 */
export type AddressPointWorkerHit = AddressPointHit & {
	corroboration?: SourceCorroboration
}

/**
 * Pure-data isolate cache for address-layer indexes, manifests, and R2 database byte caches.
 *
 * Holds only resolved values and idle handles so no `R2Bucket` or in-flight `Promise` crosses requests.
 */
export interface R2AddressPointCache {
	index?: CountryLayerIndex | null
	readonly manifests: Map<string, AddressLayerManifestLike | null>
	readonly databases: Map<string, R2DatabaseCache>
}

/**
 * Allocates an empty pure-data isolate cache for {@linkcode R2AddressPointReader}.
 */
export function createR2AddressPointCache(): R2AddressPointCache {
	return {
		manifests: new Map(),
		databases: new Map(),
	}
}

/**
 * Options for {@linkcode R2AddressPointReader}.
 */
export interface R2AddressPointReaderOptions {
	/**
	 * Top-level R2 key for the permissive address-layer catalog in `PUBLIC_BUCKET`.
	 *
	 * @defaultValue {@link DEFAULT_ADDRESS_INDEX_KEY}
	 */
	indexKey?: string
	/**
	 * Private R2 bucket holding OpenStreetMap address-point layers (`osm-planet/<release>/address/...`).
	 */
	osmBucket?: R2Bucket
	/**
	 * OpenStreetMap planet release date (`YYYY-MM-DD`) under `osm-planet/`.
	 *
	 * @defaultValue {@link OSM_RELEASE}
	 */
	osmRelease?: string
	/**
	 * Default retrieval source order when a query omits `sourceOrder`.
	 *
	 * @defaultValue `"registers-first"`
	 */
	defaultSourceOrder?: SourceOrder
	databaseOptions?: R2DatabaseOptions
	maxOpenRegions?: number
	cache?: R2AddressPointCache
}

/**
 * Default R2 key for the top-level permissive address-layer catalog in `PUBLIC_BUCKET`.
 */
export const DEFAULT_ADDRESS_INDEX_KEY = "mailwoman/addresses/index.json"

/**
 * Bucket-relative key of a manifest-listed address-layer object in `PUBLIC_BUCKET`.
 */
function addressLayerObjectKey(relativePath: string): string {
	const normalized = relativePath.replace(/^\/+/u, "")

	return normalized.startsWith("mailwoman/") ? normalized : `mailwoman/${normalized}`
}

const DEFAULT_MAX_OPEN_REGIONS = 4

function toCorroborationEndpoint(
	hit: AddressPointHit,
	epistemicStatus: "designated" | "observed"
): CorroborationEndpoint {
	return {
		source: hit.source ? { source: hit.source, release: hit.release || null } : null,
		epistemic_status: epistemicStatus,
		lat: hit.lat,
		lon: hit.lon,
	}
}

function buildAddressCorroboration(options: {
	registerHit: AddressPointHit | null
	osmHit: AddressPointHit | null
	registerWins: boolean
}): SourceCorroboration | undefined {
	const { registerHit, osmHit, registerWins } = options

	if (!registerHit && !osmHit) return undefined

	const registerEndpoint = registerHit ? toCorroborationEndpoint(registerHit, "designated") : null
	const osmEndpoint = osmHit ? toCorroborationEndpoint(osmHit, "observed") : null

	if (registerEndpoint && !osmEndpoint) {
		return {
			status: CORROBORATION_STATUS.RegisterOnly,
			agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
			distance_m: null,
			primary: registerEndpoint,
			secondary: null,
		}
	}

	if (!registerEndpoint && osmEndpoint) {
		return {
			status: CORROBORATION_STATUS.ObservedOnly,
			agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
			distance_m: null,
			primary: osmEndpoint,
			secondary: null,
		}
	}

	const distanceM =
		Math.round(
			haversine(registerEndpoint!.lat, registerEndpoint!.lon, osmEndpoint!.lat, osmEndpoint!.lon, "meters") * 100
		) / 100

	const status =
		distanceM <= CORROBORATION_AGREEMENT_THRESHOLD_M ? CORROBORATION_STATUS.Corroborated : CORROBORATION_STATUS.Disputed

	return {
		status,
		agreement_threshold_m: CORROBORATION_AGREEMENT_THRESHOLD_M,
		distance_m: distanceM,
		primary: registerWins ? registerEndpoint! : osmEndpoint!,
		secondary: registerWins ? osmEndpoint! : registerEndpoint!,
	}
}

function resolveRegionPoint(query: AddressPointWorkerQuery): { lat: number; lon: number } | null {
	if (query.near) return query.near

	if (!query.bbox) return null

	return {
		lat: (query.bbox.minLat + query.bbox.maxLat) / 2,
		lon: (query.bbox.minLon + query.bbox.maxLon) / 2,
	}
}

/**
 * Reads per-country address-layer manifests and keyed `lookup.db` / `detail.db` files.
 *
 * It keeps a bounded LRU across `PUBLIC_BUCKET` and `OSM_PLACES_BUCKET` for Worker RAM.
 */
export class R2AddressPointReader {
	readonly #bucket: R2Bucket
	readonly #indexKey: string
	readonly #osmBucket: R2Bucket | null
	readonly #osmRelease: string
	readonly #defaultSourceOrder: SourceOrder
	readonly #databaseOptions: R2DatabaseOptions
	readonly #maxOpenRegions: number
	readonly #cache: R2AddressPointCache
	#indexPromise?: Promise<CountryLayerIndex | null>
	readonly #manifests = new Map<string, Promise<AddressLayerManifestLike | null>>()
	readonly #regions = new Map<string, Promise<AddressKeyPointLookup | null>>()

	constructor(bucket: R2Bucket, options: R2AddressPointReaderOptions = {}) {
		this.#bucket = bucket
		this.#indexKey = options.indexKey ?? DEFAULT_ADDRESS_INDEX_KEY
		this.#osmBucket = options.osmBucket ?? null
		this.#osmRelease = options.osmRelease ?? OSM_RELEASE
		this.#defaultSourceOrder = options.defaultSourceOrder ?? SOURCE_ORDER.RegistersFirst
		this.#databaseOptions = options.databaseOptions ?? { maxChunks: 64 }
		this.#maxOpenRegions = options.maxOpenRegions ?? DEFAULT_MAX_OPEN_REGIONS
		this.#cache = options.cache ?? createR2AddressPointCache()
	}

	async #readIndex(): Promise<CountryLayerIndex | null> {
		if (this.#cache.index !== undefined) return this.#cache.index

		this.#indexPromise ??= (async () => {
			try {
				const object = await this.#bucket.get(this.#indexKey)

				if (!object) {
					this.#cache.index = null

					return null
				}

				const parsed = parseCountryLayerIndex(await object.json())

				this.#cache.index = parsed

				return parsed
			} catch (error) {
				if (error instanceof R2ObjectAbsentError) {
					this.#cache.index = null

					return null
				}

				this.#indexPromise = undefined
				throw error
			}
		})()

		return this.#indexPromise
	}

	async #readManifest(source: "public" | "osm", country: string): Promise<AddressLayerManifestLike | null> {
		const cc = country.trim().toUpperCase()

		if (!/^[A-Z]{2}$/u.test(cc)) return null

		let bucket: R2Bucket
		let manifestKey: string
		let cacheKey: string

		if (source === "public") {
			const index = await this.#readIndex()
			const entry = index?.countries[cc]

			if (!entry) return null

			bucket = this.#bucket
			manifestKey = addressLayerObjectKey(entry.manifest)
			cacheKey = `public:${cc}:${entry.version}`
		} else {
			if (!this.#osmBucket) return null

			bucket = this.#osmBucket
			manifestKey = osmAddressLayerManifestKey(cc, this.#osmRelease)
			cacheKey = `osm:${cc}:${this.#osmRelease}`
		}

		if (this.#cache.manifests.has(cacheKey)) {
			return this.#cache.manifests.get(cacheKey)!
		}

		const cached = this.#manifests.get(cacheKey)

		if (cached) return cached

		const loaded = (async () => {
			const object = await bucket.get(manifestKey)

			if (!object) {
				this.#cache.manifests.set(cacheKey, null)

				return null
			}

			const parsed = parseAddressLayerManifest(await object.json())

			this.#cache.manifests.set(cacheKey, parsed)

			return parsed
		})().catch((error: unknown) => {
			this.#manifests.delete(cacheKey)
			throw error
		})

		this.#manifests.set(cacheKey, loaded)

		return loaded
	}

	#getDatabaseCache(cacheKey: string, objectKey: string): R2DatabaseCache {
		const existing = this.#cache.databases.get(cacheKey)

		if (existing) {
			this.#cache.databases.delete(cacheKey)
			this.#cache.databases.set(cacheKey, existing)

			return existing
		}

		const created = new R2DatabaseCache(objectKey, this.#databaseOptions)

		this.#cache.databases.set(cacheKey, created)

		const maxCachedDatabases = this.#maxOpenRegions * 2

		if (this.#cache.databases.size > maxCachedDatabases) {
			const oldest = this.#cache.databases.entries().next().value

			if (oldest) {
				this.#cache.databases.delete(oldest[0])
				oldest[1].clear()
			}
		}

		return created
	}

	async #openRegion(
		source: "public" | "osm",
		country: string,
		region: AddressLayerRegionEntry
	): Promise<AddressKeyPointLookup | null> {
		const bucket = source === "public" ? this.#bucket : this.#osmBucket

		if (!bucket) return null

		const toObjectKey = (relativePath: string) =>
			source === "public"
				? addressLayerObjectKey(relativePath)
				: osmAddressLayerObjectKey(relativePath, this.#osmRelease)

		const cacheKey = `${source}:${region.lookup.path}`
		const cached = this.#regions.get(cacheKey)

		if (cached) {
			this.#regions.delete(cacheKey)
			this.#regions.set(cacheKey, cached)

			return cached
		}

		const opened = (async () => {
			try {
				const lookupKey = toObjectKey(region.lookup.path)
				const lookupCache = this.#getDatabaseCache(`${source}:lookup:${lookupKey}`, lookupKey)
				const lookupDB = await openR2Database(bucket, lookupKey, { ...this.#databaseOptions, cache: lookupCache })

				const detail = region.detail?.path
					? async () => {
							try {
								const detailKey = toObjectKey(region.detail!.path)
								const detailCache = this.#getDatabaseCache(`${source}:detail:${detailKey}`, detailKey)

								return await openR2Database(bucket, detailKey, { ...this.#databaseOptions, cache: detailCache })
							} catch (error) {
								if (error instanceof R2ObjectAbsentError) return null

								throw error
							}
						}
					: null

				return new AddressKeyPointLookup(lookupDB, {
					country,
					detail,
					...(this.#databaseOptions.budget ? { budget: this.#databaseOptions.budget } : {}),
				})
			} catch (error) {
				if (error instanceof R2ObjectAbsentError) return null

				throw error
			}
		})().catch((error: unknown) => {
			this.#regions.delete(cacheKey)
			throw error
		})

		this.#regions.set(cacheKey, opened)

		if (this.#regions.size > this.#maxOpenRegions) {
			const oldest = this.#regions.keys().next().value

			if (typeof oldest === "string") {
				this.#regions.delete(oldest)
			}
		}

		return opened
	}

	async #findInSource(source: "public" | "osm", query: AddressPointWorkerQuery): Promise<AddressPointHit | null> {
		const manifest = await this.#readManifest(source, query.country)

		if (!manifest) return null

		const region = selectAddressLayerRegion(manifest, {
			subdivision: query.subdivision,
			point: resolveRegionPoint(query),
		})

		if (!region) return null

		const lookup = await this.#openRegion(source, manifest.country, region)

		return lookup ? lookup.find(query) : null
	}

	async find(query: AddressPointWorkerQuery): Promise<AddressPointWorkerHit | null> {
		if (query.excludeOSMSources) {
			return this.#findInSource("public", query)
		}

		const sourceOrder = query.sourceOrder ?? this.#defaultSourceOrder
		const dualProbe = Boolean(query.corroborate) || isOSMFirstOrder(sourceOrder)

		if (!dualProbe) {
			const registerHit = await this.#findInSource("public", query)

			if (registerHit) return registerHit

			const budget = query.budget ?? this.#databaseOptions.budget

			if (query.fallbackPassOwned) {
				if (budget?.isSpent()) {
					budget.markTruncated()

					return null
				}
			} else if (budget && !budget.allowFallbackPass()) {
				return null
			}

			return this.#findInSource("osm", { ...query, fallbackPassOwned: true })
		}

		const [registerHit, osmHit] = await Promise.all([
			this.#findInSource("public", query),
			this.#findInSource("osm", query),
		])

		if (!registerHit && !osmHit) return null

		const registerWins = usesDesignatedRegisterPrecedence(sourceOrder)
		const corroboration = buildAddressCorroboration({ registerHit, osmHit, registerWins })

		const chosen = registerHit && osmHit ? (registerWins ? registerHit : osmHit) : (registerHit ?? osmHit)!

		return corroboration ? { ...chosen, corroboration } : chosen
	}

	/**
	 * Queries scoped address-layer prefix completions (`"1600 Penn..."`) across permissive
	 * and OpenStreetMap layers honoring `sourceOrder`.
	 */
	async findAddressPrefixes(
		query: AddressPrefixQuery & { country: string; subdivision?: string | null; sourceOrder?: SourceOrder }
	): Promise<{ hits: AddressPrefixHit[]; usesOSM: boolean }> {
		const sourceOrder = query.sourceOrder ?? this.#defaultSourceOrder

		const runSource = async (source: "public" | "osm"): Promise<AddressPrefixHit[]> => {
			const manifest = await this.#readManifest(source, query.country)

			if (!manifest) return []

			const region = selectAddressLayerRegion(manifest, {
				subdivision: query.subdivision,
				point: query.near ?? null,
			})

			if (!region) return []

			const lookup = await this.#openRegion(source, manifest.country, region)

			return lookup ? lookup.findAddressPrefixes(query) : []
		}

		if (isOSMFirstOrder(sourceOrder)) {
			const osmHits = await runSource("osm")

			if (osmHits.length) return { hits: osmHits, usesOSM: true }

			return { hits: await runSource("public"), usesOSM: false }
		}

		const registerHits = await runSource("public")

		if (registerHits.length) return { hits: registerHits, usesOSM: false }

		const osmHits = await runSource("osm")

		return { hits: osmHits, usesOSM: osmHits.length > 0 }
	}
}
