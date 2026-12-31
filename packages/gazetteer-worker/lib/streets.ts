// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Manifest-driven permissive street-table reader and multi-source street selection.
 *
 *   Queries permissive registers (`PUBLIC_BUCKET`) and OpenStreetMap (`OSM_PLACES_BUCKET`),
 *   honoring `#3515` `sourceOrder` and corroboration rules.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import { OSM_RELEASE } from "@mailwoman/browser-runtime/resources"
import {
	CORROBORATION_AGREEMENT_THRESHOLD_M,
	CORROBORATION_STATUS,
	type CorroborationEndpoint,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import {
	parseStreetIndex,
	parseStreetLayerManifest,
	selectStreetCountriesForPoint,
	selectStreetLayerRegions,
	type StreetIndex,
	type StreetIndexEntry,
	type StreetLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/labels/street/manifest"
import type {
	CrossingCompletionHit,
	CrossingCompletionQuery,
	CrossingHit,
	CrossingTableQuery,
	StreetPrefixHit,
	StreetPrefixQuery,
	StreetTableHit,
	StreetTableQuery,
} from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { RangeStreetTable } from "@mailwoman/resolver-wof-wasm/httpvfs/street/table"
import type { StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import {
	isOSMFirstOrder,
	type SourceOrder,
	usesDesignatedRegisterPrecedence,
} from "mailwoman/geocode/options/source-order"

import { openR2Database, R2DatabaseCache, R2ObjectAbsentError, type R2DatabaseOptions } from "#r2-database"

/**
 * The credit OpenStreetMap requires beside its answers.
 */
export const OPENSTREETMAP_LICENSE = {
	attribution: "© OpenStreetMap contributors",
	license: "ODbL-1.0",
} as const

/**
 * Default R2 key for the top-level permissive street-table catalog in `PUBLIC_BUCKET`.
 */
export const DEFAULT_STREET_INDEX_KEY = "mailwoman/streets/index.json"

const DEFAULT_MAX_OPEN_TABLES = 3

/**
 * Provenance metadata extracted from the answering permissive street-table manifest.
 */
export interface StreetRegisterMetadata {
	source: string
	release: string
	license: string
	attribution: string
	epistemicStatus: "designated" | "observed"
}

/**
 * Hits from one permissive street table paired with its manifest provenance.
 */
export interface StreetRegisterResult<Hit> {
	hits: Hit[]
	metadata: StreetRegisterMetadata
}

/**
 * Pure-data isolate cache for permissive street indexes, manifests, and R2 database byte caches.
 *
 * Holds only resolved values and idle handles so no `R2Bucket` or in-flight `Promise` crosses requests.
 */
export interface R2StreetTableCache {
	index?: StreetIndex | null
	readonly manifests: Map<string, StreetLayerManifest | null>
	readonly databases: Map<string, R2DatabaseCache>
}

/**
 * Allocates an empty pure-data isolate cache for {@linkcode R2StreetTableReader}.
 */
export function createR2StreetTableCache(): R2StreetTableCache {
	return {
		manifests: new Map(),
		databases: new Map(),
	}
}

/**
 * Options for {@linkcode R2StreetTableReader}.
 */
export interface R2StreetTableReaderOptions {
	indexKey?: string
	databaseOptions?: R2DatabaseOptions
	maxOpenTables?: number
	cache?: R2StreetTableCache
}

function streetObjectKey(relativePath: string): string {
	const normalized = relativePath.replace(/^\/+/u, "")

	return normalized.startsWith("mailwoman/") ? normalized : `mailwoman/${normalized}`
}

/**
 * Reads `mailwoman/streets/index.json` and per-country manifests from `PUBLIC_BUCKET`.
 *
 * Keeps a bounded LRU of open `RangeStreetTable` handles inside the Workers RAM budget.
 *
 * When `mailwoman/streets/index.json` is absent, every lookup returns `null`.
 * Queries then route directly to OpenStreetMap without probing any fixed country.
 */
export class R2StreetTableReader {
	readonly #bucket: R2Bucket
	readonly #indexKey: string
	readonly #databaseOptions: R2DatabaseOptions
	readonly #maxOpenTables: number
	readonly #cache: R2StreetTableCache
	#indexPromise?: Promise<StreetIndex | null>
	readonly #manifests = new Map<string, Promise<StreetLayerManifest | null>>()
	readonly #tables = new Map<string, Promise<RangeStreetTable | null>>()

	constructor(bucket: R2Bucket, options: R2StreetTableReaderOptions = {}) {
		this.#bucket = bucket
		this.#indexKey = options.indexKey ?? DEFAULT_STREET_INDEX_KEY
		this.#databaseOptions = options.databaseOptions ?? { maxChunks: 64 }
		this.#maxOpenTables = options.maxOpenTables ?? DEFAULT_MAX_OPEN_TABLES
		this.#cache = options.cache ?? createR2StreetTableCache()
	}

	/**
	 * Whether a top-level permissive `streets/index.json` catalog is present in `PUBLIC_BUCKET`.
	 */
	async hasCatalog(): Promise<boolean> {
		return (await this.#readIndex()) !== null
	}

	async #readIndex(): Promise<StreetIndex | null> {
		if (this.#cache.index !== undefined) return this.#cache.index

		this.#indexPromise ??= (async () => {
			try {
				const object = await this.#bucket.get(this.#indexKey)

				if (!object) {
					this.#cache.index = null

					return null
				}

				const parsed = parseStreetIndex(await object.json())

				if (!parsed) {
					throw new Error(`Invalid permissive street index JSON at ${this.#indexKey}`)
				}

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

	async #readManifest(country: string, entry: StreetIndexEntry): Promise<StreetLayerManifest | null> {
		const cacheKey = `${country}:${entry.version}`

		if (this.#cache.manifests.has(cacheKey)) {
			return this.#cache.manifests.get(cacheKey)!
		}

		const cached = this.#manifests.get(cacheKey)

		if (cached) return cached

		const manifestKey = streetObjectKey(entry.manifest)

		const loaded = (async () => {
			try {
				const object = await this.#bucket.get(manifestKey)

				if (!object) {
					this.#cache.manifests.set(cacheKey, null)

					return null
				}

				const parsed = parseStreetLayerManifest(await object.json())

				if (!parsed) {
					throw new Error(`Invalid permissive street manifest JSON at ${manifestKey}`)
				}

				this.#cache.manifests.set(cacheKey, parsed)

				return parsed
			} catch (error) {
				if (error instanceof R2ObjectAbsentError) {
					this.#cache.manifests.set(cacheKey, null)

					return null
				}

				throw error
			}
		})().catch((error: unknown) => {
			this.#manifests.delete(cacheKey)
			throw error
		})

		this.#manifests.set(cacheKey, loaded)

		return loaded
	}

	#getDatabaseCache(objectKey: string): R2DatabaseCache {
		const existing = this.#cache.databases.get(objectKey)

		if (existing) {
			this.#cache.databases.delete(objectKey)
			this.#cache.databases.set(objectKey, existing)

			return existing
		}

		const created = new R2DatabaseCache(objectKey, this.#databaseOptions)

		this.#cache.databases.set(objectKey, created)

		if (this.#cache.databases.size > this.#maxOpenTables) {
			const oldest = this.#cache.databases.entries().next().value

			if (oldest) {
				this.#cache.databases.delete(oldest[0])
				oldest[1].clear()
			}
		}

		return created
	}

	async #openTable(relativePath: string, capabilities?: readonly string[]): Promise<RangeStreetTable | null> {
		const objectKey = streetObjectKey(relativePath)
		const cached = this.#tables.get(objectKey)

		if (cached) {
			this.#tables.delete(objectKey)
			this.#tables.set(objectKey, cached)

			return cached
		}

		const opened = (async () => {
			try {
				const dbCache = this.#getDatabaseCache(objectKey)
				const database = await openR2Database(this.#bucket, objectKey, { ...this.#databaseOptions, cache: dbCache })

				return new RangeStreetTable(database, capabilities ? { capabilities } : {})
			} catch (error) {
				if (error instanceof R2ObjectAbsentError) return null

				throw error
			}
		})().catch((error: unknown) => {
			this.#tables.delete(objectKey)
			throw error
		})

		this.#tables.set(objectKey, opened)

		if (this.#tables.size > this.#maxOpenTables) {
			const oldest = this.#tables.keys().next().value

			if (typeof oldest === "string") {
				this.#tables.delete(oldest)
			}
		}

		return opened
	}

	async #query<Hit>(
		scope: { country?: string; near?: { lat: number; lon: number } },
		run: (table: RangeStreetTable) => Promise<Hit[]>
	): Promise<StreetRegisterResult<Hit> | null> {
		const index = await this.#readIndex()

		if (!index) return null

		let countries: string[]

		if (scope.country) {
			const code = scope.country.trim().toUpperCase()

			countries = index.countries[code] ? [code] : []
		} else if (scope.near) {
			countries = selectStreetCountriesForPoint(index, scope.near)
		} else {
			// An unscoped query without country or near point never probes a single country's table.
			return null
		}

		for (const code of countries) {
			if (this.#databaseOptions.budget?.isSpent()) return null

			const entry = index.countries[code]

			if (!entry) continue

			const manifest = await this.#readManifest(code, entry)

			if (!manifest) continue

			const regions = selectStreetLayerRegions(manifest, { point: scope.near ?? null })

			for (const region of regions) {
				if (this.#databaseOptions.budget?.isSpent()) return null

				const table = await this.#openTable(region.file.path, manifest.capabilities)

				if (!table) continue

				const hits = await run(table)

				if (hits.length) {
					return {
						hits,
						metadata: {
							source: manifest.source,
							release: manifest.release,
							license: manifest.license,
							attribution: manifest.attribution,
							epistemicStatus: manifest.epistemicStatus,
						},
					}
				}
			}
		}

		return null
	}

	findStreets(query: StreetTableQuery): Promise<StreetRegisterResult<StreetTableHit> | null> {
		return this.#query({ country: query.country, near: query.near }, (table) => table.findStreets(query))
	}

	findCrossings(query: CrossingTableQuery): Promise<StreetRegisterResult<CrossingHit> | null> {
		return this.#query({ country: query.country, near: query.near }, (table) => table.findCrossings(query))
	}

	findStreetPrefixes(query: StreetPrefixQuery): Promise<StreetRegisterResult<StreetPrefixHit> | null> {
		return this.#query({ country: query.country, near: query.near }, (table) => table.findStreetPrefixes(query))
	}

	findCrossingCompletions(query: CrossingCompletionQuery): Promise<StreetRegisterResult<CrossingCompletionHit> | null> {
		return this.#query({ country: query.country, near: query.near }, (table) => table.findCrossingCompletions(query))
	}
}

/**
 * Result of resolving one street or crossing query across permissive and OpenStreetMap tables.
 */
export interface MultiSourceStreetResult<Hit> {
	response: StreetRouteResponse<Hit>
	/**
	 * True whenever OpenStreetMap supplied either the winning hits or a corroboration endpoint,
	 * signaling that HTTP responses must emit ODbL attribution and `X-OSM-Release` headers.
	 */
	usesOSM: boolean
}

function buildStreetCorroboration(options: {
	registerHit: { lat: number; lon: number } | null
	registerMetadata: StreetRegisterMetadata | null
	osmHit: { lat: number; lon: number } | null
	registerWins: boolean
}): SourceCorroboration | undefined {
	const { registerHit, registerMetadata, osmHit, registerWins } = options

	if (!registerHit && !osmHit) return undefined

	const registerEndpoint: CorroborationEndpoint | null =
		registerHit && registerMetadata
			? {
					source: { source: registerMetadata.source, release: registerMetadata.release },
					epistemic_status: registerMetadata.epistemicStatus,
					lat: registerHit.lat,
					lon: registerHit.lon,
				}
			: null

	const osmEndpoint: CorroborationEndpoint | null = osmHit
		? {
				source: { source: "openstreetmap:planet", release: OSM_RELEASE },
				epistemic_status: "observed",
				lat: osmHit.lat,
				lon: osmHit.lon,
			}
		: null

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

function emptyStreetResponse<Hit>(sourceOrder: SourceOrder): MultiSourceStreetResult<Hit> {
	return {
		usesOSM: false,
		response: {
			hits: [],
			source: null,
			sourceOrder,
			attribution: null,
			license: null,
		},
	}
}

/**
 * Selects between permissive street tables and global OpenStreetMap per `sourceOrder`.
 *
 * Under `registers-first` without `corroborate`, OpenStreetMap opens only after a miss
 * or when no permissive table covers the requested country or point.
 *
 * Under `osm-first`, `osm-first-strict`, or explicit `corroborate`, both sources run.
 * Corroboration metadata is built from the answering manifest and OpenStreetMap release.
 *
 * Zero hits across all consulted tables returns null `source`, `attribution`, and `license`.
 */
export async function resolveMultiSourceStreetQuery<Hit extends { lat: number; lon: number }>(options: {
	sourceOrder: SourceOrder
	corroborate?: boolean
	allowOSM?: boolean
	hasRegisterCatalog: () => Promise<boolean>
	readRegister: () => Promise<StreetRegisterResult<Hit> | null>
	readOSM: () => Promise<Hit[] | null>
}): Promise<MultiSourceStreetResult<Hit>> {
	const { sourceOrder, corroborate = false, allowOSM = true, hasRegisterCatalog, readRegister, readOSM } = options
	const dualProbe = corroborate || isOSMFirstOrder(sourceOrder)

	if (!dualProbe) {
		const registerResult = await readRegister()

		if (registerResult?.hits.length) {
			return {
				usesOSM: false,
				response: {
					hits: registerResult.hits,
					source: registerResult.metadata.source,
					release: registerResult.metadata.release,
					sourceOrder,
					attribution: registerResult.metadata.attribution,
					license: registerResult.metadata.license,
				},
			}
		}

		const osmHits = allowOSM ? await readOSM() : null

		if (osmHits?.length) {
			return {
				usesOSM: true,
				response: {
					hits: osmHits,
					source: "openstreetmap",
					release: OSM_RELEASE,
					sourceOrder,
					osmRelease: OSM_RELEASE,
					...OPENSTREETMAP_LICENSE,
				},
			}
		}

		if (allowOSM && osmHits === null && !(await hasRegisterCatalog())) {
			throw new Error("No street table is available in R2")
		}

		return emptyStreetResponse(sourceOrder)
	}

	const [registerResult, osmHits] = await Promise.all([readRegister(), allowOSM ? readOSM() : Promise.resolve(null)])

	if (allowOSM && registerResult === null && osmHits === null && !(await hasRegisterCatalog())) {
		throw new Error("No street table is available in R2")
	}

	const registerList = registerResult?.hits ?? []
	const osmList = osmHits ?? []

	if (!registerList.length && !osmList.length) {
		return emptyStreetResponse(sourceOrder)
	}

	const registerWins = usesDesignatedRegisterPrecedence(sourceOrder)

	const corroboration = buildStreetCorroboration({
		registerHit: registerList[0] ?? null,
		registerMetadata: registerResult?.metadata ?? null,
		osmHit: osmList[0] ?? null,
		registerWins,
	})

	const osmWins = osmList.length > 0 && (!registerList.length || !registerWins)
	const usesOSM = osmList.length > 0

	if (osmWins) {
		return {
			usesOSM: true,
			response: {
				hits: osmList,
				source: "openstreetmap",
				release: OSM_RELEASE,
				sourceOrder,
				...(corroboration ? { corroboration } : {}),
				osmRelease: OSM_RELEASE,
				...OPENSTREETMAP_LICENSE,
			},
		}
	}

	const metadata = registerResult!.metadata

	return {
		usesOSM,
		response: {
			hits: registerList,
			source: metadata.source,
			release: metadata.release,
			sourceOrder,
			...(corroboration ? { corroboration } : {}),
			...(usesOSM ? { osmRelease: OSM_RELEASE } : {}),
			attribution: metadata.attribution,
			license: metadata.license,
		},
	}
}
