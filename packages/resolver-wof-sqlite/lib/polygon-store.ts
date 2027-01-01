// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Shared read-only store over a Who's On First polygon sidecar (`wof-polygons.db`).
 *
 *   Exposes bounded parsed-geometry caching, cached spherical polygon areas,
 *   point-in-polygon checks, and `layer_manifest` inspection for `WOFReverseGeocoder`,
 *   `placesIntersecting`, and POI rollup builders.
 */

import {
	readLayerManifest,
	type LayerManifest,
	type layerschemadatabase,
	type layerschemahandle,
} from "@mailwoman/core/layers"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import type { ParsedGeometry } from "@mailwoman/spatial"
import { geometryContains } from "@mailwoman/spatial/geometries/polygon"
import { polygonAreaM2 } from "@mailwoman/spatial/geometries/ring-blob"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { wofDatabaseRoot } from "#paths"
import type { PolygonDatabase } from "#schema/polygon"

/**
 * Default upper bound on cached parsed geometries per {@link WOFPolygonStore} instance.
 */
export const DEFAULT_POLYGON_CACHE_CAP = 4096

/**
 * Minimal database handle accepted by {@link WOFPolygonStore}, satisfied by any
 * `DatabaseClient` opened over a polygon sidecar without casting.
 */
export type PolygonStoreDatabaseHandle = Pick<DatabaseClient<PolygonDatabase>, "prepare" | "destroy"> &
	Partial<layerschemahandle>

function isLayerSchemaHandle(db: PolygonStoreDatabaseHandle): db is PolygonStoreDatabaseHandle & layerschemahandle {
	return typeof db.selectFrom === "function"
}

/**
 * Construction options for {@link WOFPolygonStore}.
 */
export interface WOFPolygonStoreOpts {
	/**
	 * Path to the polygon sidecar SQLite file (`wof-polygons.db`).
	 * Mutually exclusive with `database`.
	 */
	path?: PathBuilderLike
	/**
	 * Pre-opened polygon database handle, primarily for tests or caller-owned handles.
	 * Mutually exclusive with `path`.
	 */
	database?: PolygonStoreDatabaseHandle
	/**
	 * Maximum parsed entries retained in memory before the cache clears.
	 *
	 * @defaultValue `4096`
	 */
	cacheCap?: number
}

interface CachedPolygonEntry {
	geometry: ParsedGeometry
	areaM2: number | null
}

/**
 * Read-only polygon sidecar reader with a bounded parsed-geometry cache.
 *
 * @public
 */
export class WOFPolygonStore implements Disposable {
	readonly #db: PolygonStoreDatabaseHandle
	readonly #manifestHandle: layerschemahandle | null
	readonly #ownsDB: boolean
	readonly #cacheCap: number
	readonly #cache = new Map<number, CachedPolygonEntry | null>()
	readonly #selectGeomStmt: ReturnType<PolygonStoreDatabaseHandle["prepare"]>
	readonly #hasGeomStmt: ReturnType<PolygonStoreDatabaseHandle["prepare"]>

	constructor(opts: WOFPolygonStoreOpts) {
		if (opts.database && opts.path) {
			throw new Error("WOFPolygonStore: pass either `database` or `path`, not both")
		}

		if (!opts.database && !opts.path) {
			throw new Error("WOFPolygonStore: one of `database` or `path` is required")
		}

		if (opts.database) {
			this.#db = opts.database
			this.#manifestHandle = isLayerSchemaHandle(opts.database) ? opts.database : null
			this.#ownsDB = false
		} else {
			const opened = new DatabaseClient<PolygonDatabase & layerschemadatabase>(opts.path!, { readOnly: true })

			this.#db = opened
			this.#manifestHandle = opened
			this.#ownsDB = true
		}

		this.#cacheCap = opts.cacheCap ?? DEFAULT_POLYGON_CACHE_CAP

		if (!this.#hasTable("polygons")) {
			if (this.#ownsDB) {
				this.#db.destroy()
			}

			throw new Error(
				"WOFPolygonStore: the polygon DB has no `polygons` table. Expected a `wof-polygons.db` " +
					"built by `mailwoman gazetteer build polygons`."
			)
		}

		this.#selectGeomStmt = this.#db.prepare("SELECT geom FROM polygons WHERE id = ?")
		this.#hasGeomStmt = this.#db.prepare("SELECT 1 FROM polygons WHERE id = ? LIMIT 1")
	}

	/**
	 * Returns the parsed GeoJSON geometry for `id`, or `null` when absent or malformed.
	 */
	getGeometry(id: number): ParsedGeometry | null {
		return this.#loadEntry(id)?.geometry ?? null
	}

	/**
	 * Returns the cached spherical area in square meters for `id`, or `null` when absent.
	 */
	getAreaM2(id: number): number | null {
		const entry = this.#loadEntry(id)

		if (!entry) return null

		entry.areaM2 ??= polygonAreaM2(entry.geometry)

		return entry.areaM2
	}

	/**
	 * Reports whether `polygons` holds a row for `id` without parsing its JSON.
	 */
	hasPolygon(id: number): boolean {
		if (this.#cache.has(id)) {
			return this.#cache.get(id) !== null
		}

		return this.#hasGeomStmt.get(id) != null
	}

	/**
	 * Tests whether `(lon, lat)` falls inside the polygon for `id`.
	 *
	 * Returns `null` when `id` has no polygon row or its geometry is unparseable.
	 */
	containsPoint(id: number, lon: number, lat: number): boolean | null {
		return geometryContains(this.getGeometry(id), lon, lat)
	}

	/**
	 * Reads the optional `layer_manifest` row from the sidecar, or `null` on legacy sidecars.
	 */
	async readManifest(): Promise<LayerManifest | null> {
		if (!this.#manifestHandle || !this.#hasTable("layer_manifest")) return null

		return readLayerManifest(this.#manifestHandle)
	}

	#hasTable(name: string): boolean {
		return this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(name) != null
	}

	/**
	 * Number of entries currently held in the parsed-geometry cache.
	 */
	get cacheSize(): number {
		return this.#cache.size
	}

	/**
	 * Drops every cached parsed geometry and area reading.
	 */
	clearCache(): void {
		this.#cache.clear()
	}

	#loadEntry(id: number): CachedPolygonEntry | null {
		if (this.#cache.has(id)) {
			return this.#cache.get(id) ?? null
		}

		if (this.#cache.size >= this.#cacheCap) {
			this.#cache.clear()
		}

		const row = this.#selectGeomStmt.get(id) as { geom: string } | undefined
		// Malformed rows parse to null and read as no-polygon so one bad row never aborts a query.
		const geometry = row ? tryParsingJSON<ParsedGeometry>(row.geom) : null
		const entry: CachedPolygonEntry | null = geometry ? { geometry, areaM2: null } : null

		this.#cache.set(id, entry)

		return entry
	}

	[Symbol.dispose](): void {
		this.#cache.clear()

		if (this.#ownsDB) {
			this.#db.destroy()
		}
	}
}

/**
 * Resolves the default WOF polygon sidecar (`wof-polygons.db` or the newest `wof-polygons-*.db`)
 * under `<dataRoot>/db/wof/`, returning `null` when absent.
 *
 * When `explicit` is provided, returns it directly as a `PathBuilder`.
 *
 * @public
 */
export async function resolveDefaultPolygonsDatabasePath(
	explicit?: PathBuilderLike | null,
	dataRoot: PathBuilderLike = dataRootPath()
): Promise<PathBuilder | null> {
	if (explicit != null && String(explicit).length) {
		return PathBuilder.from(explicit)
	}

	const root = wofDatabaseRoot(dataRoot)
	const canonical = root("wof-polygons.db")

	if (await pathExists(canonical)) return canonical

	if (!(await pathExists(root))) return null

	const matches = await sortedGlob(root, "wof-polygons-*.db")
	const latest = matches.at(-1)

	return latest ? PathBuilder.from(latest) : null
}
