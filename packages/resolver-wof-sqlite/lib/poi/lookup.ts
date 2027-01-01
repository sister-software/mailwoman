// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Node reader for `poi.db` (spec §3.4), the res-9 k-ring reader over the clustered
 *   `poi` `without rowid` B-tree `poi-schema.ts` builds.
 *
 *   Category, brand and name searches share one artifact.
 *   Each path has a method that returns its details.
 *
 *   `latLngToCell` and `gridDisk` come from `@sister.software/h3`.
 *   The 48-bit short-cell packing that turns a raw H3 cell into the integer `poi.h3_cell` stores
 *   is `@mailwoman/spatial`'s `shortCellToInt`, and that math is never reimplemented here.
 */

import type { POISearchScope } from "@mailwoman/core/pipeline"
import type { NameMatch } from "@mailwoman/evidence"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { haversine, shortCellToInt } from "@mailwoman/spatial"
import { latLonBoundsContain, type LatLonBounds } from "@mailwoman/spatial/bbox"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { SQLiteLookup, type SQLiteLookupOptions } from "@mailwoman/sqlite/lookup"
import { gridDisk, latLngToCell, polygonToCells } from "@sister.software/h3"

import { normalizeLocalityForKey } from "#labels/street/normalize"
import { POI_NAME_TABLE, type POICategoryCodeTable, type POIDatabase, type POITable } from "#poi/schema"
import { parseStoredNameMatch } from "#schema/name-variant"
import { hasTable } from "#sqlite-utils"
/**
 * Resolution the `poi` table's `h3_cell` column is keyed at, matching the builder (spec §3.4).
 */
export const POI_H3_RESOLUTION = 9

/**
 * Ring budget default: 16 res-9 k-rings, about 5.4 km at the corner and 4.3 km worst-case.
 *
 * Category path only, since the brand path ignores rings entirely.
 * Dense categories never reach this ceiling, because the loop breaks once a ring accumulates `limit` rows.
 *
 * Sparse-but-present categories that never reach `limit` scan the fuller budget.
 * The extra rings keep the radius stable across small DB rebuilds.
 * The browser reader passes its own smaller `maxRings`.
 */
const DEFAULT_MAX_RINGS = 16

/**
 * Brand sanity radius (km).
 *
 * The brand-wide fetch returns the global nearest at any distance, so this drops
 * hits far enough away to be certainly on another continent.
 * "Applebee's near Marseille" comes back empty instead of with a 5,700 km hit.
 *
 * This is a product bound, since the index already makes the fetch cheap regardless of distance.
 */
const BRAND_MAX_DISTANCE_KM = 500

/**
 * Row-count default when a query doesn't specify `limit`.
 */
const DEFAULT_LIMIT = 20

/**
 * Maximum res-9 H3 rings a caller-supplied `radiusM` expands into (~21 km).
 */
const MAX_RADIUS_RINGS = 64

/**
 * Approximate res-9 hex ring spacing in meters (edge-to-edge ~340 m).
 */
const RES9_RING_STEP_M = 340

/**
 * Maximum res-9 H3 cells scanned for an area bounding-box query.
 *
 * Greater London's full bounding box covers ~28,000 cells.
 * Country-scale boxes exceed this cap and fall back to radial search around the anchor.
 */
const MAX_BBOX_CELLS = 60_000

/**
 * Coarse cosine-corrected square-degree ceiling corresponding to roughly 18,000 km²,
 * preventing huge bounding boxes from allocating millions of cells in `polygonToCells`.
 */
const MAX_BBOX_SQ_DEG = 1.5

/**
 * Minimum candidate rows fetched from FTS5 before country filtering, distance sorting, and final slicing.
 */
const FTS_NAME_CANDIDATE_FLOOR = 250

/**
 * Multiplier applied to `limit` for FTS5 candidate fetches.
 *
 * Keeps local hits from large chains and cross-country namesakes before sorting.
 */
const FTS_NAME_CANDIDATE_FACTOR = 8

/**
 * Maximum `name_key` values bound in one `IN (...)` hydration statement.
 */
const HYDRATE_KEY_CHUNK_SIZE = 400

/**
 * Maximum entries retained in the per-reader name-search row cache.
 *
 * Repeated namesake-anchor probes ask for the same name and country across several centers,
 * differing only in in-memory haversine sorting.
 */
const NAME_SEARCH_CACHE_MAX_ENTRIES = 8

/**
 * Maximum hydrated rows cached under one name-search key to keep memory bounded.
 */
const NAME_SEARCH_CACHE_MAX_ROWS = 2000

/**
 * Paginated POI search result with total-count and truncation metadata.
 */
export interface POISearchPage {
	hits: POISearchHit[]
	totalMatched: number
	truncated: boolean
	scope: POISearchScope
	offset: number
	limit: number
}

export interface POISearchQuery {
	/**
	 * Poi-taxonomy category ids (string side of the dictionary) to search.
	 *
	 * A single category is a one-element list.
	 * A canonical Overture `taxonomy.primary` category passes every leaf it rolls up into,
	 * as in `supermarket` → `grocery_store`, `organic_grocery_store`, ….
	 *
	 * The k-ring walk probes every resolvable leaf per cell and unions the rows.
	 * Unknown leaves are skipped.
	 *
	 * Ignored when `brandWikidata` is set, since brand wins.
	 */
	categoryIDs?: readonly string[]
	/**
	 * Wikidata QID for brand-exact search.
	 */
	brandWikidata?: string
	/**
	 * Free-text name (exact `name_key` index plus FTS5 fallback).
	 */
	name?: string
	/**
	 * Skip the FTS5 fallback and read only exact `name_key` and variant-table rows.
	 */
	exactOnly?: boolean
	/**
	 * ISO 3166-1 alpha-2 country code filter applied before sorting and slicing.
	 */
	country?: string | null
	/**
	 * Search center.
	 *
	 * Required for category/brand queries (k-ring expansion), and used for distance sorting on bbox queries.
	 */
	center?: { latitude: number; longitude: number } | null
	/**
	 * The bounding box for an area-scoped category search (such as `"Chinese restaurants in London"`).
	 *
	 * When within {@link MAX_BBOX_CELLS}, scans every res-9 cell covering the box
	 * instead of stopping at a radial k-ring.
	 */
	bbox?: LatLonBounds | null
	/**
	 * Optional search radius in meters for radial category search.
	 */
	radiusM?: number | null
	/**
	 * Ring budget: the count of res-9 k-rings to expand before giving up.
	 *
	 * Counts ring 0, so k reaches `maxRings - 1`.
	 *
	 * @defaultValue `16` ≈ ~5.4 km
	 */
	maxRings?: number
	limit?: number | null
	/**
	 * Zero-based offset into the sorted result set.
	 */
	offset?: number | null
}

export interface POISearchHit {
	name: string | null
	categoryID: string | null
	brandWikidata: string | null
	latitude: number
	longitude: number
	country: string
	confidence: number
	/**
	 * Overture gers id.
	 *
	 * Nullable metadata, never a key.
	 * See `POITable.gers_id`.
	 */
	gersID: string | null
	distanceM: number | null
	/**
	 * Stored street name when the POI layer includes a street column.
	 */
	street?: string | null
	/**
	 * The alternate name surface that matched when the hit came from `poi_name`
	 * rather than the primary `poi.name` column.
	 */
	matchedName?: string | null
	/**
	 * Name-variant provenance (`kind`, `attestation`, `script`) when matched through `poi_name`.
	 */
	match?: NameMatch | null
	/**
	 * Layer manifest `source` identifier recorded on the answering POI database, when present.
	 */
	source?: string | null
	/**
	 * Layer manifest SPDX or `LicenseRef-` license expression recorded on the answering POI database.
	 */
	license?: string | null
}

/**
 * Where a {@link POILookup} reads from.
 *
 * The source is a `poi.db` built by the POI builder, opened read-only,
 * or a connection the caller already holds.
 */
export type POILookupOpts<DB extends POIDatabase = POIDatabase> = SQLiteLookupOptions<DB>

/**
 * The `poi` columns every search mode hydrates, a typed projection of the shared {@link POITable}.
 */
type POIRow = Pick<
	POITable,
	| "name"
	| "category_id"
	| "brand_wikidata"
	| "latitude"
	| "longitude"
	| "country"
	| "confidence"
	| "name_key"
	| "gers_id"
> & {
	street?: string | null
	matched_name?: string | null
	variant_script?: string | null
	variant_kind?: string | null
	variant_attestation?: string | null
}

/**
 * Node reader over `poi.db`.
 */
export class POILookup<DB extends POIDatabase = POIDatabase> extends SQLiteLookup<DB> {
	readonly #categoryToID = new Map<string, number>()
	readonly #idToCategory = new Map<number, string>()
	readonly #hasStreet: boolean
	readonly #hasPOINameTable: boolean
	readonly #columns: string
	readonly #qualifiedColumns: string

	/**
	 * `(h3_cell, category_id)` → the cell's category-clustered range, most-confident-first.
	 */
	readonly #categoryCellProbe: ReturnType<DatabaseClient["prepare"]>
	/**
	 * Unbounded `(h3_cell, category_id)` probe for area bounding-box scans.
	 */
	readonly #categoryCellAllProbe: ReturnType<DatabaseClient["prepare"]>
	/**
	 * `brand_wikidata` → all of a brand's rows globally (partial-index range-scan).
	 * The sort happens in JS.
	 */
	readonly #brandProbe: ReturnType<DatabaseClient["prepare"]>
	/**
	 * Exact `name_key` lookup over the `poi_name_key` B-tree index.
	 */
	readonly #exactNameProbe: ReturnType<DatabaseClient["prepare"]>
	/**
	 * Exact `name_key` lookup scoped to one ISO country code.
	 */
	readonly #exactNameCountryProbe: ReturnType<DatabaseClient["prepare"]>
	/**
	 * Exact `name_key` lookup over the `poi_name` variant sidecar, present only on artifacts built with it.
	 */
	readonly #exactVariantProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	/**
	 * Exact `name_key` variant lookup scoped to one ISO country code.
	 */
	readonly #exactVariantCountryProbe: ReturnType<DatabaseClient["prepare"]> | undefined
	/**
	 * FTS5 `match` over `poi_search`, returning candidate `name_key`s to hydrate.
	 */
	readonly #nameFTSProbe: ReturnType<DatabaseClient["prepare"]>
	/**
	 * Bounded LRU cache of pre-sort hydrated name-search rows keyed by query parameters excluding `center`.
	 */
	readonly #nameSearchCache = new Map<string, POIRow[]>()

	/**
	 * Release tag read from `layer_manifest` (`version` or `source_snapshot_date`), or `null` when absent.
	 */
	readonly release: string | null

	/**
	 * Source identifier read from `layer_manifest.source`, or `null` when absent.
	 */
	readonly source: string | null

	/**
	 * SPDX or `LicenseRef-` license expression read from `layer_manifest.license`, or `null` when absent.
	 */
	readonly license: string | null

	constructor(opts: POILookupOpts<DB>) {
		super(opts)

		const hasManifest = Boolean(
			this.database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'layer_manifest'").get()
		)

		if (hasManifest) {
			const row = this.database.prepare("SELECT * FROM layer_manifest LIMIT 1").get() as
				| {
						version?: string | null
						source_snapshot_date?: string | null
						source_vintage?: string | null
						source?: string | null
						license?: string | null
				  }
				| undefined

			this.release =
				typeof row?.version === "string" && row.version.trim().length
					? row.version.trim()
					: typeof row?.source_snapshot_date === "string" && row.source_snapshot_date.trim().length
						? row.source_snapshot_date.trim()
						: typeof row?.source_vintage === "string" && row.source_vintage.trim().length
							? row.source_vintage.trim()
							: null

			this.source = typeof row?.source === "string" && row.source.trim().length ? row.source.trim() : null
			this.license = typeof row?.license === "string" && row.license.trim().length ? row.license.trim() : null
		} else {
			this.release = null
			this.source = null
			this.license = null
		}

		// The category dictionary is tiny (poi-taxonomy's category count), so load it once
		// at construction and keep `search` from round-tripping to it.
		for (const r of allRows<POICategoryCodeTable>(
			this.database.prepare("SELECT id, category FROM poi_category_codes")
		)) {
			this.#categoryToID.set(String(r.category), Number(r.id))
			this.#idToCategory.set(Number(r.id), String(r.category))
		}

		// Older sealed `poi.db` artifacts predate `street` and `poi_name`.
		// Detect both once at open time.
		const tableColumns = allRows<{ name: string }>(this.database.prepare("PRAGMA table_info(poi)"))
		this.#hasStreet = tableColumns.some((column) => column.name === "street")
		this.#hasPOINameTable = hasTable(this.database, POI_NAME_TABLE)

		const colList = this.#hasStreet
			? [
					"name",
					"category_id",
					"brand_wikidata",
					"latitude",
					"longitude",
					"country",
					"confidence",
					"name_key",
					"gers_id",
					"street",
				]
			: [
					"name",
					"category_id",
					"brand_wikidata",
					"latitude",
					"longitude",
					"country",
					"confidence",
					"name_key",
					"gers_id",
				]

		this.#columns = colList.join(", ")
		this.#qualifiedColumns = colList.map((col) => `p.${col}`).join(", ")

		this.#categoryCellProbe = this.database.prepare(
			`SELECT ${this.#columns} FROM poi WHERE h3_cell = ? AND category_id = ? ORDER BY neg_rank ASC LIMIT ?`
		)

		this.#categoryCellAllProbe = this.database.prepare(
			`SELECT ${this.#columns} FROM poi WHERE h3_cell = ? AND category_id = ? ORDER BY neg_rank ASC`
		)

		this.#brandProbe = this.database.prepare(`SELECT ${this.#columns} FROM poi WHERE brand_wikidata = ?`)

		this.#exactNameProbe = this.database.prepare(`SELECT ${this.#columns} FROM poi WHERE name_key = ?`)

		this.#exactNameCountryProbe = this.database.prepare(
			`SELECT ${this.#columns} FROM poi WHERE name_key = ? AND country = ?`
		)

		if (this.#hasPOINameTable) {
			const variantSelect =
				`SELECT ${this.#qualifiedColumns}, pn.name AS matched_name, pn.script AS variant_script, ` +
				`pn.kind AS variant_kind, pn.attestation AS variant_attestation ` +
				`FROM ${POI_NAME_TABLE} pn JOIN poi p ON p.h3_cell = pn.h3_cell AND p.category_id = pn.category_id ` +
				`AND p.neg_rank = pn.neg_rank AND p.rowid_key = pn.rowid_key`

			this.#exactVariantProbe = this.database.prepare(`${variantSelect} WHERE pn.name_key = ?`)
			this.#exactVariantCountryProbe = this.database.prepare(`${variantSelect} WHERE pn.name_key = ? AND p.country = ?`)
		}

		this.#nameFTSProbe = this.database.prepare(
			"SELECT name_key FROM poi_search WHERE poi_search MATCH ? ORDER BY bm25(poi_search) LIMIT ?"
		)
	}

	search(query: POISearchQuery): POISearchHit[] {
		return this.searchDetailed(query).hits
	}

	/**
	 * Runs a POI search and returns the paginated hits alongside total match count and truncation metadata.
	 */
	searchDetailed(query: POISearchQuery): POISearchPage {
		const limit = Math.max(1, query.limit ?? DEFAULT_LIMIT)
		const offset = Math.max(0, query.offset ?? 0)
		const country = query.country?.trim() ? query.country.trim().toUpperCase() : null

		if (query.name) {
			return this.#searchByName(query.name, limit, offset, query.center ?? undefined, country, query.exactOnly === true)
		}

		if (query.categoryIDs?.length || query.brandWikidata) {
			if (query.brandWikidata) {
				if (!query.center) {
					throw new Error("POILookup.search: category/brand search requires a `center`")
				}

				return this.#searchBrand(query.brandWikidata, query.center, limit, offset, country, query.bbox ?? null)
			}

			if (query.bbox && query.radiusM == null) {
				const bboxPage = this.#searchBBox(query, query.bbox, limit, offset, country)

				if (bboxPage) return bboxPage
			}

			if (!query.center) {
				throw new Error("POILookup.search: category/brand search requires a `center`")
			}

			return this.#searchKRing(query, limit, offset, country)
		}

		return { hits: [], totalMatched: 0, truncated: false, scope: "name", offset, limit }
	}

	/**
	 * Brand path: a single brand-wide indexed fetch and no k-ring.
	 *
	 * The partial `poi_brand_wikidata` index turns the QID fetch into a range-scan
	 * instead of a 13.68M full scan.
	 * Rows are sorted by haversine distance from `center`.
	 *
	 * The lookup drops rows past {@link BRAND_MAX_DISTANCE_KM} (or outside `bbox` when supplied).
	 * It returns the requested page of rows.
	 */
	#layerProvenance(): { source: string | null; license: string | null } {
		return { source: this.source, license: this.license }
	}

	#searchBrand(
		brandWikidata: string,
		center: { latitude: number; longitude: number },
		limit: number,
		offset: number,
		country: string | null,
		bbox: LatLonBounds | null
	): POISearchPage {
		const rows = allRows<POIRow>(this.#brandProbe, brandWikidata)

		const filtered = sortByDistance(rows, center).filter(
			(row) =>
				(!country || row.country === country) &&
				(bbox
					? latLonBoundsContain(bbox, row.latitude, row.longitude)
					: haversine(center.latitude, center.longitude, row.latitude, row.longitude) <= BRAND_MAX_DISTANCE_KM)
		)

		const page = filtered.slice(offset, offset + limit)

		return {
			hits: page.map((row) => toHit(row, this.#idToCategory, center, this.#hasStreet, this.#layerProvenance())),
			totalMatched: filtered.length,
			truncated: offset + page.length < filtered.length,
			scope: bbox ? "bbox" : "brand",
			offset,
			limit,
		}
	}

	/**
	 * Area category path: scan every res-9 H3 cell overlapping `bbox`, filtering rows to the exact rectangle.
	 *
	 * Returns `null` when the box exceeds {@link MAX_BBOX_CELLS} so the caller falls back to radial search.
	 */
	#searchBBox(
		query: POISearchQuery,
		bbox: LatLonBounds,
		limit: number,
		offset: number,
		country: string | null
	): POISearchPage | null {
		const latSpan = bbox.maxLat - bbox.minLat
		const lonSpan = bbox.maxLon - bbox.minLon

		if (latSpan <= 0 || lonSpan <= 0) return null

		const midLatRad = (((bbox.minLat + bbox.maxLat) / 2) * Math.PI) / 180

		if (latSpan * lonSpan * Math.max(0.1, Math.cos(midLatRad)) > MAX_BBOX_SQ_DEG) {
			return null
		}

		const ring: Array<[number, number]> = [
			[bbox.minLat, bbox.minLon],
			[bbox.minLat, bbox.maxLon],
			[bbox.maxLat, bbox.maxLon],
			[bbox.maxLat, bbox.minLon],
			[bbox.minLat, bbox.minLon],
		]

		const cells = polygonToCells(ring, POI_H3_RESOLUTION)

		if (!cells.length || cells.length > MAX_BBOX_CELLS) return null

		const categoryIDs = this.#resolveCategoryIDs(query.categoryIDs ?? [])

		if (!categoryIDs.length) {
			return { hits: [], totalMatched: 0, truncated: false, scope: "bbox", offset, limit }
		}

		const rawRows: POIRow[] = []

		for (const cell of cells) {
			const shortCell = shortCellToInt(cell)

			for (const categoryID of categoryIDs) {
				const cellRows = allRows<POIRow>(this.#categoryCellAllProbe, shortCell, categoryID)

				for (const row of cellRows) {
					if ((!country || row.country === country) && latLonBoundsContain(bbox, row.latitude, row.longitude)) {
						rawRows.push(row)
					}
				}
			}
		}

		const deduped = dedupePOIRows(rawRows)
		const center = query.center ?? undefined

		const ordered = center
			? sortByDistance(deduped, center)
			: deduped.toSorted((a, b) => b.confidence - a.confidence || (a.name ?? "").localeCompare(b.name ?? ""))

		const page = ordered.slice(offset, offset + limit)

		return {
			hits: page.map((row) => toHit(row, this.#idToCategory, center, this.#hasStreet, this.#layerProvenance())),
			totalMatched: ordered.length,
			truncated: offset + page.length < ordered.length,
			scope: "bbox",
			offset,
			limit,
		}
	}

	#resolveCategoryIDs(ids: readonly string[]): number[] {
		const resolvedIDs: number[] = []

		// Each id resolves through the dictionary.
		// Unresolved ids are dropped to cover Overture taxonomy drift and identity ids with no rows.
		for (const id of ids) {
			const resolved = this.#categoryToID.get(id)

			if (resolved) {
				resolvedIDs.push(resolved)
			}
		}

		return resolvedIDs
	}

	/**
	 * Category path: k-ring expansion from `query.center`'s res-9 cell, probing each new ring's cells.
	 */
	#searchKRing(query: POISearchQuery, limit: number, offset: number, country: string | null): POISearchPage {
		const center = query.center!
		const radiusM = query.radiusM != null && query.radiusM > 0 ? query.radiusM : null

		const maxRings =
			query.maxRings ??
			(radiusM != null
				? Math.min(MAX_RADIUS_RINGS, Math.max(1, Math.ceil(radiusM / RES9_RING_STEP_M) + 1))
				: DEFAULT_MAX_RINGS)

		const categoryIDs = this.#resolveCategoryIDs(query.categoryIDs ?? [])

		// No resolvable leaf can have rows, since every id is unknown to the dictionary.
		// This is a clean miss instead of a throw.
		if (!categoryIDs.length) {
			return { hits: [], totalMatched: 0, truncated: false, scope: "radius", offset, limit }
		}

		const origin = latLngToCell(center.latitude, center.longitude, POI_H3_RESOLUTION)
		const seenCells = new Set<string>()
		const needed = offset + limit
		let rows: POIRow[] = []
		let stoppedEarly = false

		// `ring` starts at 0 (the origin cell itself), so this loop's k reaches `maxRings - 1`.
		for (let ring = 0; ring < maxRings; ring++) {
			// gridDisk(origin, ring) returns the whole disk out to `ring`, so diffing against
			// the already-probed set derives only this ring's new cells.
			const diskCells = gridDisk(origin, ring)
			const newCells = diskCells.filter((cell) => !seenCells.has(cell))

			for (const cell of newCells) {
				seenCells.add(cell)
				const shortCell = shortCellToInt(cell)

				for (const categoryID of categoryIDs) {
					const cellRows =
						radiusM != null
							? allRows<POIRow>(this.#categoryCellAllProbe, shortCell, categoryID)
							: allRows<POIRow>(this.#categoryCellProbe, shortCell, categoryID, needed)

					for (const row of cellRows) {
						if (country && row.country !== country) continue

						if (
							radiusM != null &&
							haversine(center.latitude, center.longitude, row.latitude, row.longitude) * 1000 > radiusM
						) {
							continue
						}

						rows.push(row)
					}
				}
			}

			rows = sortByDistance(rows, center)

			if (radiusM == null && rows.length >= needed) {
				stoppedEarly = ring < maxRings - 1

				break
			}
		}

		const deduped = dedupePOIRows(rows)
		const page = deduped.slice(offset, offset + limit)

		return {
			hits: page.map((row) => toHit(row, this.#idToCategory, center, this.#hasStreet, this.#layerProvenance())),
			totalMatched: deduped.length,
			truncated: offset + page.length < deduped.length || stoppedEarly,
			scope: "radius",
			offset,
			limit,
		}
	}

	/**
	 * Name path: exact `name_key` B-tree lookup plus expanded FTS5 match fallback.
	 *
	 * Exact rows hydrate directly over `poi_name_key` before any limit applies,
	 * so large chains and cross-country namesakes keep their local match.
	 * FTS5 adds decorated and partial-name candidates using an expanded candidate window.
	 *
	 * Country filtering and optional distance sorting run over the hydrated union before slicing to `limit`.
	 */
	#searchByName(
		name: string,
		limit: number,
		offset: number,
		center: { latitude: number; longitude: number } | undefined,
		country: string | null,
		exactOnly: boolean
	): POISearchPage {
		const exactKey = normalizeLocalityForKey(name)
		const storedKey = storedPOINameKey(name)
		const exactKeys = storedKey && storedKey !== exactKey ? [exactKey, storedKey] : exactKey ? [exactKey] : []
		const matchQuery = exactOnly ? "" : sanitizePOINameQuery(name)

		if (!exactKeys.length && !matchQuery) {
			return { hits: [], totalMatched: 0, truncated: false, scope: "name", offset, limit }
		}

		const needed = offset + limit
		const candidateLimit = Math.max(needed * FTS_NAME_CANDIDATE_FACTOR, FTS_NAME_CANDIDATE_FLOOR)
		const cacheKey = matchQuery ? `${exactKeys.join("|")}\0${matchQuery}\0${country ?? ""}\0${candidateLimit}` : null

		if (cacheKey) {
			const cached = this.#nameSearchCache.get(cacheKey)

			if (cached) {
				this.#nameSearchCache.delete(cacheKey)
				this.#nameSearchCache.set(cacheKey, cached)

				if (!cached.length) {
					return { hits: [], totalMatched: 0, truncated: false, scope: "name", offset, limit }
				}

				const ordered = center ? sortByDistance(cached, center) : cached
				const page = ordered.slice(offset, offset + limit)

				return {
					hits: page.map((row) => toHit(row, this.#idToCategory, center, this.#hasStreet, this.#layerProvenance())),
					totalMatched: ordered.length,
					truncated: offset + page.length < ordered.length,
					scope: "name",
					offset,
					limit,
				}
			}
		}

		const exactPrimaryRows: POIRow[] = []
		const exactVariantRows: POIRow[] = []

		for (const key of exactKeys) {
			exactPrimaryRows.push(
				...(country
					? allRows<POIRow>(this.#exactNameCountryProbe, key, country)
					: allRows<POIRow>(this.#exactNameProbe, key))
			)

			if (this.#hasPOINameTable) {
				exactVariantRows.push(
					...(country
						? allRows<POIRow>(this.#exactVariantCountryProbe!, key, country)
						: allRows<POIRow>(this.#exactVariantProbe!, key))
				)
			}
		}

		const exactRows = dedupePOIRows([...exactPrimaryRows, ...exactVariantRows])

		// Without a search center, exact rows appear ahead of FTS rows.
		// FTS rows are discarded once exact matches already fill `needed`.
		if (!center && exactRows.length >= needed) {
			const page = exactRows.slice(offset, offset + limit)

			return {
				hits: page.map((row) => toHit(row, this.#idToCategory, center, this.#hasStreet, this.#layerProvenance())),
				totalMatched: exactRows.length,
				truncated: offset + page.length < exactRows.length,
				scope: "name",
				offset,
				limit,
			}
		}

		const ftsRows: POIRow[] = []

		if (matchQuery) {
			const ftsHits = allRows<{ name_key: string | null }>(this.#nameFTSProbe, matchQuery, candidateLimit)
			const uniqueKeys: string[] = []
			const seenKeys = new Set<string>(exactKeys)

			for (const hit of ftsHits) {
				if (!hit.name_key || seenKeys.has(hit.name_key)) continue
				seenKeys.add(hit.name_key)
				uniqueKeys.push(hit.name_key)
			}

			if (uniqueKeys.length) {
				const hydrated = this.#hydrateByNameKeys(uniqueKeys, country)
				const rowsByKey = new Map<string, POIRow[]>()

				for (const row of hydrated) {
					const bucketKey = row.matched_name ? normalizeLocalityForKey(row.matched_name) : row.name_key

					if (bucketKey === null) continue
					const bucket = rowsByKey.get(bucketKey)

					if (bucket) {
						bucket.push(row)
					} else {
						rowsByKey.set(bucketKey, [row])
					}
				}

				for (const key of uniqueKeys) {
					ftsRows.push(...(rowsByKey.get(key) ?? []))
				}
			}
		}

		let rows: POIRow[] = [...exactRows, ...ftsRows]

		if (cacheKey && rows.length <= NAME_SEARCH_CACHE_MAX_ROWS) {
			if (this.#nameSearchCache.size >= NAME_SEARCH_CACHE_MAX_ENTRIES) {
				const oldest = this.#nameSearchCache.keys().next().value

				if (oldest != null) {
					this.#nameSearchCache.delete(oldest)
				}
			}

			this.#nameSearchCache.set(cacheKey, rows)
		}

		if (!rows.length) {
			return { hits: [], totalMatched: 0, truncated: false, scope: "name", offset, limit }
		}

		if (center) {
			rows = sortByDistance(rows, center)
		}

		const page = rows.slice(offset, offset + limit)

		return {
			hits: page.map((row) => toHit(row, this.#idToCategory, center, this.#hasStreet, this.#layerProvenance())),
			totalMatched: rows.length,
			truncated: offset + page.length < rows.length,
			scope: "name",
			offset,
			limit,
		}
	}

	override [Symbol.dispose](): void {
		this.#nameSearchCache.clear()
		super[Symbol.dispose]()
	}

	/**
	 * Batched hydration for the FTS name path: `where name_key IN (?, ?, …)`,
	 * one query per chunk instead of one probe per FTS hit.
	 *
	 * This is a cold path (name search only) with variable arity per call,
	 * so each statement is prepared fresh rather than cached.
	 */
	#hydrateByNameKeys(nameKeys: string[], country: string | null): POIRow[] {
		const results: POIRow[] = []

		for (let offset = 0; offset < nameKeys.length; offset += HYDRATE_KEY_CHUNK_SIZE) {
			const chunk = nameKeys.slice(offset, offset + HYDRATE_KEY_CHUNK_SIZE)
			const placeholders = chunk.map(() => "?").join(", ")

			if (country) {
				const stmt = this.database.prepare(
					`SELECT ${this.#columns} FROM poi WHERE name_key IN (${placeholders}) AND country = ?`
				)

				results.push(...allRows<POIRow>(stmt, ...chunk, country))

				if (this.#hasPOINameTable) {
					const variantStmt = this.database.prepare(
						`SELECT ${this.#qualifiedColumns}, pn.name AS matched_name, pn.script AS variant_script, ` +
							`pn.kind AS variant_kind, pn.attestation AS variant_attestation ` +
							`FROM ${POI_NAME_TABLE} pn JOIN poi p ON p.h3_cell = pn.h3_cell AND p.category_id = pn.category_id ` +
							`AND p.neg_rank = pn.neg_rank AND p.rowid_key = pn.rowid_key ` +
							`WHERE pn.name_key IN (${placeholders}) AND p.country = ?`
					)

					results.push(...allRows<POIRow>(variantStmt, ...chunk, country))
				}
			} else {
				const stmt = this.database.prepare(`SELECT ${this.#columns} FROM poi WHERE name_key IN (${placeholders})`)

				results.push(...allRows<POIRow>(stmt, ...chunk))

				if (this.#hasPOINameTable) {
					const variantStmt = this.database.prepare(
						`SELECT ${this.#qualifiedColumns}, pn.name AS matched_name, pn.script AS variant_script, ` +
							`pn.kind AS variant_kind, pn.attestation AS variant_attestation ` +
							`FROM ${POI_NAME_TABLE} pn JOIN poi p ON p.h3_cell = pn.h3_cell AND p.category_id = pn.category_id ` +
							`AND p.neg_rank = pn.neg_rank AND p.rowid_key = pn.rowid_key ` +
							`WHERE pn.name_key IN (${placeholders})`
					)

					results.push(...allRows<POIRow>(variantStmt, ...chunk))
				}
			}
		}

		return results
	}
}

function sortByDistance(rows: POIRow[], center: { latitude: number; longitude: number }): POIRow[] {
	return [...rows].toSorted(
		(a, b) =>
			haversine(center.latitude, center.longitude, a.latitude, a.longitude) -
			haversine(center.latitude, center.longitude, b.latitude, b.longitude)
	)
}

function dedupePOIRows(rows: readonly POIRow[]): POIRow[] {
	if (rows.length <= 1) return [...rows]

	const seen = new Set<string>()
	const out: POIRow[] = []

	for (const row of rows) {
		const identity = row.gers_id ? `g:${row.gers_id}` : `c:${row.latitude},${row.longitude},${row.name ?? ""}`

		if (seen.has(identity)) continue
		seen.add(identity)
		out.push(row)
	}

	return out
}

function toHit(
	row: POIRow,
	idToCategory: ReadonlyMap<number, string>,
	center: { latitude: number; longitude: number } | undefined,
	hasStreet: boolean,
	provenance?: { source: string | null; license: string | null }
): POISearchHit {
	const match = parseStoredNameMatch(row.variant_kind, row.variant_attestation, row.variant_script)

	return {
		name: row.name,
		categoryID: row.category_id !== 0 ? (idToCategory.get(row.category_id) ?? null) : null,
		brandWikidata: row.brand_wikidata,
		latitude: row.latitude,
		longitude: row.longitude,
		country: row.country,
		confidence: row.confidence,
		gersID: row.gers_id,
		distanceM: center ? haversine(center.latitude, center.longitude, row.latitude, row.longitude) * 1000 : null,
		...(hasStreet ? { street: row.street ?? null } : {}),
		...(typeof row.matched_name === "string" && row.matched_name.length ? { matchedName: row.matched_name } : {}),
		...(match ? { match } : {}),
		...(provenance?.source ? { source: provenance.source } : {}),
		...(provenance?.license ? { license: provenance.license } : {}),
	}
}

/**
 * Matches the stored `poi.name_key` normalization used in built `poi.db` and `poi-osm.db` artifacts.
 *
 * Those keys preserve hyphens and parentheses while eliding apostrophes without spaces.
 */
function storedPOINameKey(name: string): string {
	return name
		.normalize("NFD")
		.replaceAll(/[\u0300-\u036F]/gu, "")
		.toLowerCase()
		.replaceAll(/['’`]/gu, "")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Sanitize free text into an FTS5-safe `match` query: strip the characters FTS5 would otherwise
 * read as syntax (`"` phrase delimiters, `*` prefix wildcards, `:` column-filter separators),
 * then phrase-quote each whitespace-separated token (and-joined).
 *
 * `lookup.ts` already has this discipline in `sanitizeFTSQuery`, but that function is
 * module-private there and isn't re-exported from `fts.ts` or the package's `index.ts`.
 * This replicates the discipline locally rather than reach across the module boundary for a private helper.
 */
function sanitizePOINameQuery(text: string): string {
	return text
		.replaceAll(/["*:]/g, "")
		.trim()
		.split(/\s+/u)
		.filter((token) => token.length)
		.map((token) => `"${token.replaceAll('"', '""')}"`)
		.join(" ")
}
