// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The databases the gazetteer Worker reads, as services on one `async-init` registry per isolate.
 *
 *   Each database opens on the first request that needs it, and every later
 *   request in the isolate reads the same one.
 *   An open that fails is forgotten, so the next request tries again.
 *
 *   The Worker never disposes the registry.
 *   The platform ends an isolate without notice, and each database is read-only.
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import { RangeLandmarkLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/landmark"
import { makeRangePolygonLookup, WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"
import { RangeStreetTable } from "@mailwoman/resolver-wof-wasm/httpvfs/street/table"
import { LandmarkSource } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { createToken, ServiceRegistry, ServiceState, type ServiceToken } from "async-init"
import {
	ADMIN_GAZETTEER_VERSION,
	OSM_RELEASE,
	osmPlacesDatabaseKey,
	osmPOIDatabaseKey,
	osmStreetTableKey,
	WOF_POLYGONS_VERSION,
} from "mailwoman/browser-runtime/resources"

import { R2AddressPointReader } from "#address-points"
import { CandidateAutocompleteLookup } from "#autocomplete"
import { RangePOILookup } from "#poi"
import { openR2Database, R2ObjectAbsentError, type R2Database, type R2DatabaseStats } from "#r2-database"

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
	 * and Great Britain OS Open Roads streets.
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
 * The key of the permissive OS Open Roads GB street table in the public bucket.
 *
 * Kept beside the ODbL OpenStreetMap planet release so zero-ODbL deployments still
 * resolve Great Britain streets on their own source version.
 */
export const STREET_TABLE_KEY = "mailwoman/streets/gb-os-open-roads-2026-11-07b/streets.db"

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
// isolate RAM at 40 MiB across all seven databases, well below the 128 MiB Workers ceiling.
const SECONDARY_DATABASE_CACHE = { maxChunks: 64 }

/**
 * The tokens of the Worker's services.
 */
export const GazetteerServices = {
	candidateDatabase: createToken<R2Database>("candidate-database"),
	candidateLookup: createToken<WOFCandidateTableLookup>("candidate-lookup"),
	candidateAutocomplete: createToken<CandidateAutocompleteLookup>("candidate-autocomplete"),
	polygonLookup: createToken<PolygonLookup>("polygon-lookup"),
	addressPoints: createToken<R2AddressPointReader>("address-points"),
	streetTable: createToken<RangeStreetTable>("street-table"),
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

/**
 * Defines the Worker's services on a new registry, reading each database from `env`'s buckets.
 */
export function createGazetteerScope(env: GazetteerWorkerEnv): ServiceRegistry {
	const scope = new ServiceRegistry()

	scope.define(GazetteerServices.candidateDatabase, {
		build: () => openR2Database(env.PUBLIC_BUCKET, candidateDatabaseKey()),
	})

	scope.define(GazetteerServices.candidateLookup, {
		needs: { database: GazetteerServices.candidateDatabase },
		build: ({ database }) => new WOFCandidateTableLookup(database),
	})

	scope.define(GazetteerServices.candidateAutocomplete, {
		needs: { database: GazetteerServices.candidateDatabase },
		build: ({ database }) => new CandidateAutocompleteLookup(database),
	})

	scope.define(GazetteerServices.polygonLookup, {
		build: async () => {
			const lookup = makeRangePolygonLookup(
				await openR2Database(env.PUBLIC_BUCKET, polygonsDatabaseKey(), SECONDARY_DATABASE_CACHE)
			)

			return {
				get: (id: number) => lookup.get(id) as Promise<AreaGeometry | null>,
			}
		},
	})

	scope.define(LandmarkLookupServices[LandmarkSource.Wikidata], {
		build: async () =>
			new RangeLandmarkLookup(
				await openR2Database(env.PUBLIC_BUCKET, LANDMARK_DATABASE_KEY, SECONDARY_DATABASE_CACHE),
				LANDMARK_ROW_LIMIT
			),
	})

	scope.define(LandmarkLookupServices[LandmarkSource.OpenStreetMap], {
		build: async () =>
			new RangeLandmarkLookup(
				await openR2Database(env.OSM_PLACES_BUCKET, OSM_PLACES_DATABASE_KEY, SECONDARY_DATABASE_CACHE),
				LANDMARK_ROW_LIMIT
			),
	})

	scope.define(GazetteerServices.addressPoints, {
		build: () =>
			new R2AddressPointReader(env.PUBLIC_BUCKET, {
				osmBucket: env.OSM_PLACES_BUCKET,
				osmRelease: OSM_RELEASE,
				databaseOptions: SECONDARY_DATABASE_CACHE,
			}),
	})

	scope.define(GazetteerServices.streetTable, {
		build: async () =>
			new RangeStreetTable(await openR2Database(env.PUBLIC_BUCKET, STREET_TABLE_KEY, SECONDARY_DATABASE_CACHE)),
	})

	scope.define(GazetteerServices.osmStreetTable, {
		build: async () =>
			new RangeStreetTable(await openR2Database(env.OSM_PLACES_BUCKET, OSM_STREET_TABLE_KEY, SECONDARY_DATABASE_CACHE)),
	})

	scope.define(GazetteerServices.osmPOILookup, {
		build: async () =>
			new RangePOILookup(await openR2Database(env.OSM_PLACES_BUCKET, OSM_POI_DATABASE_KEY, SECONDARY_DATABASE_CACHE)),
	})

	return scope
}

let isolateScope: ServiceRegistry | null = null

/**
 * The isolate's registry, created from the first request's bindings.
 *
 * Every request in an isolate has the same bindings, so the registry keeps the first request's `env`.
 */
export function gazetteerScope(env: GazetteerWorkerEnv): ServiceRegistry {
	return (isolateScope ??= createGazetteerScope(env))
}

/**
 * The read counters of the candidate database, or `null` before a request has opened it.
 *
 * A database whose open is still in flight is awaited.
 */
export async function readCandidateDatabaseStats(): Promise<R2DatabaseStats | null> {
	const scope = isolateScope
	const database = scope?.graph().find((service) => service.token === GazetteerServices.candidateDatabase)

	if (!scope || !database) return null

	if (database.state !== ServiceState.Ready && database.state !== ServiceState.Resolving) return null

	return (await scope.resolve(GazetteerServices.candidateDatabase)).stats()
}
