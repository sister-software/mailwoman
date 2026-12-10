// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds and seals `poi-rollups.db`, the precomputed spatial aggregation sidecar beside `poi.db`.
 *
 *   Scans `poi.db` once in clustered res-9 H3 order, assigns every POI to at most
 *   one disjoint `locality` and one disjoint `region` using `WOFPolygonStore`
 *   (falling back to smallest admin bounding box when no polygon row exists),
 *   expands category counts across `@mailwoman/poi-taxonomy` ancestry hierarchies,
 *   and stamps input md5 digests in `layer_manifest`.
 */

import { md5File } from "@mailwoman/core/crypto/hash"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	LayerTier,
	readLayerManifest,
	writeLayerCoverage,
	writeLayerManifest,
	type CoverageCell,
} from "@mailwoman/core/layers"
import { allRows, isoDate } from "@mailwoman/core/utils"
import { CoverageBasis } from "@mailwoman/evidence"
import {
	buildOvertureRollupAncestry,
	getAllCategories,
	POI_TAXONOMY_VERSION,
	selectDomainParentCategory,
} from "@mailwoman/poi-taxonomy"
import { poiDatabasePath, wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import {
	createPOIRollupIndexes,
	createPOIRollupTables,
	POI_H3_RESOLUTION,
	POIContainmentBasis,
	type POIDatabase,
	type POIRollupDatabase,
	type POIRollupPlacetype,
} from "@mailwoman/resolver-wof-sqlite/poi"
import { WOFPolygonStore } from "@mailwoman/resolver-wof-sqlite/polygon-store"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { shortCellToParentInt } from "@mailwoman/spatial/h3/cell"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	prepareAdminCandidateStatement,
	queryAdminCandidatesForCell,
	selectDisjointPlace,
	type AdminPlaceCandidate,
	type AssignedAdminPlace,
} from "./rollups/assign.ts"
import { defaultPOIRollupsOutPath, resolveDefaultPolygonsDBPath } from "./rollups/freshness.ts"

export type { AssignedAdminPlace } from "./rollups/assign.ts"

export {
	checkPOIRollupsFreshness,
	defaultPOIRollupsOutPath,
	resolveDefaultPolygonsDBPath,
	type POIRollupsFreshness,
} from "./rollups/freshness.ts"

/**
 * H3 resolution used to count occupied coverage cells per country and admin place.
 */
const ROLLUP_COVERAGE_H3_RESOLUTION = 6

/**
 * Maximum parsed polygon geometries retained by `WOFPolygonStore` during a global rollup scan.
 */
const ROLLUP_POLYGON_CACHE_CAP = 16_384

/**
 * Buffered `(category_id, wof_id, placetype)` delta count before flushing to SQLite staging tables.
 */
const ROLLUP_STAGE_FLUSH_THRESHOLD = 250_000

/**
 * Number of res-6 H3 cells scanned between progress callbacks.
 */
const PROGRESS_CELL_INTERVAL = 25_000

/**
 * Bit divisor (`2 ** 27`) separating the res-6 H3 prefix (base cell + 6 digits) from finer digits 7..15.
 *
 * Two res-9 short cell integers share a res-6 parent if and only if
 * `Math.floor(cell / RES6_PREFIX_DIVISOR)` matches.
 */
const RES6_PREFIX_DIVISOR = 2 ** 27

/**
 * Row shape streamed sequentially from `poi.db`.
 */
interface StreamedPOIRow {
	h3_cell: number
	category_id: number
	latitude: number
	longitude: number
	country: string
}

/**
 * Buffered count and occupied res-6 H3 cell delta prior to SQLite staging flush.
 */
interface CountDelta {
	count: number
	occupiedH3R6: number
}

/**
 * Buffered total-POI delta for one admin place prior to SQLite staging flush.
 */
interface PlaceTotalDelta {
	wofID: number
	placetype: POIRollupPlacetype
	country: string
	name: string
	containmentBasis: POIContainmentBasis
	count: number
	occupiedH3R6: number
}

/**
 * Options for {@link buildPOIRollupsDatabase}.
 */
export interface BuildPOIRollupsOptions {
	/**
	 * Built `poi.db` to aggregate.
	 * Defaults to `$MAILWOMAN_DATA_ROOT/db/poi/poi.db`.
	 */
	poiDBPath?: PathBuilderLike
	/**
	 * Built WOF admin database holding `spr` and `place_bbox`.
	 *
	 * Defaults to `$MAILWOMAN_DATA_ROOT/db/wof/admin-global-priority.db`.
	 */
	adminDBPath?: PathBuilderLike
	/**
	 * Optional WOF polygon sidecar (`wof-polygons*.db`).
	 *
	 * When omitted, the builder checks `$MAILWOMAN_DATA_ROOT/db/wof/wof-polygons.db`
	 * and falls back to the newest `wof-polygons*.db` file present.
	 * Pass `null` to force bounding-box containment.
	 */
	polygonsDBPath?: PathBuilderLike | null
	/**
	 * Output path for the sealed `poi-rollups.db`.
	 * Defaults to `$MAILWOMAN_DATA_ROOT/db/poi/poi-rollups.db`.
	 */
	out?: PathBuilderLike
	/**
	 * Optional progress callback invoked during build stages.
	 */
	onProgress?: (stage: string, detail: string) => void
}

/**
 * Build metrics returned by {@link buildPOIRollupsDatabase}.
 */
export interface BuildPOIRollupsResult {
	out: PathBuilder
	poiRowsScanned: number
	distinctH3R9Cells: number
	distinctH3R6Cells: number
	countryRollupRows: number
	placeRollupRows: number
	countryCount: number
	placeCount: number
	polygonAssignedPOIs: number
	bboxFallbackPOIs: number
	poiMD5: string
	adminMD5: string
	polygonsMD5: string | null
}

function addCountDelta(map: Map<string, CountDelta>, key: string, count: number, occupiedH3R6: number): void {
	const existing = map.get(key)

	if (existing) {
		existing.count += count
		existing.occupiedH3R6 += occupiedH3R6
	} else {
		map.set(key, { count, occupiedH3R6 })
	}
}

function addPlaceTotalDelta(
	map: Map<string, PlaceTotalDelta>,
	key: string,
	place: AssignedAdminPlace,
	count: number,
	occupiedH3R6: number
): void {
	const existing = map.get(key)

	if (existing) {
		existing.count += count
		existing.occupiedH3R6 += occupiedH3R6

		if (place.containmentBasis === POIContainmentBasis.Polygon) {
			existing.containmentBasis = POIContainmentBasis.Polygon
		}
	} else {
		map.set(key, {
			wofID: place.id,
			placetype: place.placetype,
			country: place.country,
			name: place.name,
			containmentBasis: place.containmentBasis,
			count,
			occupiedH3R6,
		})
	}
}

/**
 * Builds and seals `poi-rollups.db` from `poi.db`, `admin-global-priority.db`, and `wof-polygons*.db`.
 */
export async function buildPOIRollupsDatabase(opts: BuildPOIRollupsOptions = {}): Promise<BuildPOIRollupsResult> {
	const progress = opts.onProgress ?? (() => {})
	const poiDBPath = PathBuilder.from(opts.poiDBPath ?? poiDatabasePath("poi.db"))
	const adminDBPath = PathBuilder.from(opts.adminDBPath ?? wofExtractPathsByName().adminGlobalPriority)
	const out = PathBuilder.from(opts.out ?? defaultPOIRollupsOutPath())

	const resolvedPolygonsPath =
		opts.polygonsDBPath === undefined
			? await resolveDefaultPolygonsDBPath()
			: opts.polygonsDBPath === null
				? null
				: PathBuilder.from(opts.polygonsDBPath)

	if (!(await pathExists(poiDBPath))) {
		throw new Error(`buildPOIRollupsDatabase: poi.db not found at ${poiDBPath}`)
	}

	if (!(await pathExists(adminDBPath))) {
		throw new Error(`buildPOIRollupsDatabase: admin database not found at ${adminDBPath}`)
	}

	if (resolvedPolygonsPath && !(await pathExists(resolvedPolygonsPath))) {
		throw new Error(`buildPOIRollupsDatabase: polygon database not found at ${resolvedPolygonsPath}`)
	}

	progress("hash", "computing source md5 digests")

	const [poiMD5, adminMD5, polygonsMD5] = await Promise.all([
		md5File(poiDBPath),
		md5File(adminDBPath),
		resolvedPolygonsPath ? md5File(resolvedPolygonsPath) : Promise.resolve(null),
	])

	const allCategories = getAllCategories()
	const overtureAncestry = buildOvertureRollupAncestry(allCategories)
	const parentMap = new Map<string, string | null>()

	for (const category of allCategories) {
		parentMap.set(category.id, selectDomainParentCategory(category))
	}

	interface StreamStats {
		poiRowsScanned: number
		distinctH3R9Cells: number
		distinctH3R6Cells: number
		polygonAssignedPOIs: number
		bboxFallbackPOIs: number
		h3R6ObservedRows: Map<number, number>
		sourceManifest: {
			source: string
			sourceVintage: string
			license: string
			attribution: string
			version: string
		}
	}

	return buildSealedArtifact<POIRollupDatabase, StreamStats, BuildPOIRollupsResult>({
		out,
		createTables: async (db) => {
			db.exec("PRAGMA page_size = 8192; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -1000000;")

			await createPOIRollupTables(db)
			await createLayerManifestTable(db)
			await createLayerCoverageTable(db)

			db.exec(`
				CREATE TABLE stage_parent_map (
					category_id TEXT PRIMARY KEY,
					parent_category_id TEXT
				) WITHOUT ROWID;

				CREATE TABLE stage_country_cat (
					category_id TEXT NOT NULL,
					country TEXT NOT NULL,
					poi_count INTEGER NOT NULL,
					occupied_h3_r6_cells INTEGER NOT NULL,
					PRIMARY KEY (category_id, country)
				) WITHOUT ROWID;

				CREATE TABLE stage_country_tot (
					country TEXT PRIMARY KEY,
					all_poi_count INTEGER NOT NULL,
					occupied_h3_r6_cells INTEGER NOT NULL
				) WITHOUT ROWID;

				CREATE TABLE stage_place_cat (
					category_id TEXT NOT NULL,
					wof_id INTEGER NOT NULL,
					placetype TEXT NOT NULL,
					poi_count INTEGER NOT NULL,
					occupied_h3_r6_cells INTEGER NOT NULL,
					PRIMARY KEY (category_id, wof_id, placetype)
				) WITHOUT ROWID;

				CREATE TABLE stage_place_tot (
					wof_id INTEGER NOT NULL,
					placetype TEXT NOT NULL,
					country TEXT NOT NULL,
					name TEXT NOT NULL,
					containment_basis TEXT NOT NULL,
					all_poi_count INTEGER NOT NULL,
					occupied_h3_r6_cells INTEGER NOT NULL,
					PRIMARY KEY (wof_id, placetype)
				) WITHOUT ROWID;
			`)
		},
		ingest: async (db) => {
			using poiDB = new DatabaseClient<POIDatabase>(poiDBPath, { readOnly: true })
			using adminDB = new DatabaseClient<WOFDatabase>(adminDBPath, { readOnly: true })

			using polygonStore = resolvedPolygonsPath
				? new WOFPolygonStore({ path: resolvedPolygonsPath, cacheCap: ROLLUP_POLYGON_CACHE_CAP })
				: null

			const poiManifest = tableExists(poiDB, "layer_manifest") ? await readLayerManifest(poiDB) : null

			const sourceManifest = {
				source: poiManifest?.source ?? "overture-places",
				sourceVintage: poiManifest?.sourceVintage ?? isoDate(new Date()),
				license: poiManifest?.license ?? "CDLA-Permissive-2.0",
				attribution: poiManifest?.attribution ?? "Overture Maps Foundation",
				version: poiManifest?.version ?? isoDate(new Date()),
			}

			const codeRows = allRows<{ id: number; category: string }>(
				poiDB.prepare("SELECT id, category FROM poi_category_codes")
			)

			const ancestryByCodeID = new Map<number, readonly string[]>()

			for (const row of codeRows) {
				const expanded = overtureAncestry.get(row.category) ?? [row.category]

				ancestryByCodeID.set(row.id, expanded)
			}

			const upsertCountryCat = db.prepare(`
				INSERT INTO stage_country_cat (category_id, country, poi_count, occupied_h3_r6_cells)
				VALUES (?, ?, ?, ?)
				ON CONFLICT (category_id, country) DO UPDATE SET
					poi_count = poi_count + excluded.poi_count,
					occupied_h3_r6_cells = occupied_h3_r6_cells + excluded.occupied_h3_r6_cells
			`)

			const upsertCountryTot = db.prepare(`
				INSERT INTO stage_country_tot (country, all_poi_count, occupied_h3_r6_cells)
				VALUES (?, ?, ?)
				ON CONFLICT (country) DO UPDATE SET
					all_poi_count = all_poi_count + excluded.all_poi_count,
					occupied_h3_r6_cells = occupied_h3_r6_cells + excluded.occupied_h3_r6_cells
			`)

			const upsertPlaceCat = db.prepare(`
				INSERT INTO stage_place_cat (category_id, wof_id, placetype, poi_count, occupied_h3_r6_cells)
				VALUES (?, ?, ?, ?, ?)
				ON CONFLICT (category_id, wof_id, placetype) DO UPDATE SET
					poi_count = poi_count + excluded.poi_count,
					occupied_h3_r6_cells = occupied_h3_r6_cells + excluded.occupied_h3_r6_cells
			`)

			const upsertPlaceTot = db.prepare(`
				INSERT INTO stage_place_tot (wof_id, placetype, country, name, containment_basis, all_poi_count, occupied_h3_r6_cells)
				VALUES (?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT (wof_id, placetype) DO UPDATE SET
					all_poi_count = all_poi_count + excluded.all_poi_count,
					occupied_h3_r6_cells = occupied_h3_r6_cells + excluded.occupied_h3_r6_cells,
					containment_basis = CASE
						WHEN stage_place_tot.containment_basis = 'polygon' OR excluded.containment_basis = 'polygon'
						THEN 'polygon'
						ELSE 'bbox'
					END
			`)

			const candidateStmt = prepareAdminCandidateStatement(adminDB)

			const batchCountryCat = new Map<string, CountDelta>()
			const batchCountryTot = new Map<string, CountDelta>()
			const batchPlaceCat = new Map<string, CountDelta>()
			const batchPlaceTot = new Map<string, PlaceTotalDelta>()

			const flushBatches = () => {
				if (!batchCountryTot.size && !batchCountryCat.size && !batchPlaceTot.size && !batchPlaceCat.size) {
					return
				}

				db.exec("BEGIN")

				for (const [country, delta] of batchCountryTot) {
					upsertCountryTot.run(country, delta.count, delta.occupiedH3R6)
				}

				for (const [key, delta] of batchCountryCat) {
					const separator = key.indexOf("\t")
					const categoryID = key.slice(0, separator)
					const country = key.slice(separator + 1)

					upsertCountryCat.run(categoryID, country, delta.count, delta.occupiedH3R6)
				}

				for (const delta of batchPlaceTot.values()) {
					upsertPlaceTot.run(
						delta.wofID,
						delta.placetype,
						delta.country,
						delta.name,
						delta.containmentBasis,
						delta.count,
						delta.occupiedH3R6
					)
				}

				for (const [key, delta] of batchPlaceCat) {
					const first = key.indexOf("\t")
					const second = key.indexOf("\t", first + 1)
					const categoryID = key.slice(0, first)
					const wofID = Number(key.slice(first + 1, second))
					const placetype = key.slice(second + 1)

					upsertPlaceCat.run(categoryID, wofID, placetype, delta.count, delta.occupiedH3R6)
				}

				db.exec("COMMIT")

				batchCountryTot.clear()
				batchCountryCat.clear()
				batchPlaceTot.clear()
				batchPlaceCat.clear()
			}

			// Per-res-6-cell accumulators merge into batches when `currentH3R6` advances.
			// Because `poi.db` clusters by ascending res-9 `h3_cell`, all res-9 children
			// of one res-6 parent are contiguous.
			let r6CountryTot = new Map<string, number>()
			let r6CountryCat = new Map<string, number>()
			let r6PlaceTot = new Map<string, { place: AssignedAdminPlace; count: number }>()
			let r6PlaceCat = new Map<string, number>()

			const commitR6Cell = () => {
				for (const [country, count] of r6CountryTot) {
					addCountDelta(batchCountryTot, country, count, 1)
				}

				for (const [key, count] of r6CountryCat) {
					addCountDelta(batchCountryCat, key, count, 1)
				}

				for (const [key, entry] of r6PlaceTot) {
					addPlaceTotalDelta(batchPlaceTot, key, entry.place, entry.count, 1)
				}

				for (const [key, count] of r6PlaceCat) {
					addCountDelta(batchPlaceCat, key, count, 1)
				}

				r6CountryTot = new Map()
				r6CountryCat = new Map()
				r6PlaceTot = new Map()
				r6PlaceCat = new Map()

				if (batchPlaceCat.size >= ROLLUP_STAGE_FLUSH_THRESHOLD) {
					flushBatches()
				}
			}

			let poiRowsScanned = 0
			let distinctH3R9Cells = 0
			let distinctH3R6CellsSeen = 0
			let polygonAssignedPOIs = 0
			let bboxFallbackPOIs = 0

			const h3R6ObservedRows = new Map<number, number>()

			let currentH3R9 = -1
			let currentR6Prefix = -1
			let currentH3R6 = -1

			let currentCandidates: { localities: AdminPlaceCandidate[]; regions: AdminPlaceCandidate[] } = {
				localities: [],
				regions: [],
			}

			progress("scan", `streaming rows from ${poiDBPath}`)

			const scanStmt = poiDB.prepare("SELECT h3_cell, category_id, latitude, longitude, country FROM poi")

			for (const rawRow of scanStmt.iterate()) {
				const record = rawRow as Record<string, unknown>

				const row: StreamedPOIRow = {
					h3_cell: Number(record["h3_cell"]),
					category_id: Number(record["category_id"]),
					latitude: Number(record["latitude"]),
					longitude: Number(record["longitude"]),
					country: typeof record["country"] === "string" ? record["country"] : "",
				}

				poiRowsScanned += 1

				if (row.h3_cell !== currentH3R9) {
					currentH3R9 = row.h3_cell
					distinctH3R9Cells += 1

					const nextPrefix = Math.floor(currentH3R9 / RES6_PREFIX_DIVISOR)

					if (nextPrefix !== currentR6Prefix) {
						currentR6Prefix = nextPrefix

						const nextR6 = shortCellToParentInt(currentH3R9, POI_H3_RESOLUTION, ROLLUP_COVERAGE_H3_RESOLUTION)

						if (currentH3R6 !== -1) {
							commitR6Cell()
						}

						currentH3R6 = nextR6
						distinctH3R6CellsSeen += 1

						currentCandidates = queryAdminCandidatesForCell(
							candidateStmt,
							currentH3R6,
							ROLLUP_COVERAGE_H3_RESOLUTION,
							polygonStore
						)

						if (distinctH3R6CellsSeen % PROGRESS_CELL_INTERVAL === 0) {
							progress(
								"scan",
								`${poiRowsScanned.toLocaleString("en-US")} POIs across ${distinctH3R6CellsSeen.toLocaleString("en-US")} res-6 cells (${distinctH3R9Cells.toLocaleString("en-US")} res-9 cells)`
							)
						}
					}
				}

				h3R6ObservedRows.set(currentH3R6, (h3R6ObservedRows.get(currentH3R6) ?? 0) + 1)

				const country = (row.country ?? "").trim().toUpperCase()
				const categories = ancestryByCodeID.get(row.category_id) ?? []

				if (country.length) {
					r6CountryTot.set(country, (r6CountryTot.get(country) ?? 0) + 1)

					for (const categoryID of categories) {
						const key = `${categoryID}\t${country}`

						r6CountryCat.set(key, (r6CountryCat.get(key) ?? 0) + 1)
					}
				}

				const locality = selectDisjointPlace(
					row.latitude,
					row.longitude,
					country,
					currentCandidates.localities,
					polygonStore
				)

				const region = selectDisjointPlace(
					row.latitude,
					row.longitude,
					country,
					currentCandidates.regions,
					polygonStore
				)

				for (const assigned of [locality, region]) {
					if (!assigned) continue

					if (assigned.containmentBasis === POIContainmentBasis.Polygon) {
						polygonAssignedPOIs += 1
					} else {
						bboxFallbackPOIs += 1
					}

					const placeKey = `${assigned.id}\t${assigned.placetype}`
					const existingPlace = r6PlaceTot.get(placeKey)

					if (existingPlace) {
						existingPlace.count += 1
					} else {
						r6PlaceTot.set(placeKey, { place: assigned, count: 1 })
					}

					for (const categoryID of categories) {
						const catKey = `${categoryID}\t${assigned.id}\t${assigned.placetype}`

						r6PlaceCat.set(catKey, (r6PlaceCat.get(catKey) ?? 0) + 1)
					}
				}
			}

			if (currentH3R6 !== -1) {
				commitR6Cell()
			}

			flushBatches()

			return {
				poiRowsScanned,
				distinctH3R9Cells,
				distinctH3R6Cells: h3R6ObservedRows.size,
				polygonAssignedPOIs,
				bboxFallbackPOIs,
				h3R6ObservedRows,
				sourceManifest,
			}
		},
		finish: async (db, streamed) => {
			progress("materialize", "materializing rollup tables and parent-category denominators")

			const insertParent = db.prepare(
				"INSERT OR REPLACE INTO stage_parent_map (category_id, parent_category_id) VALUES (?, ?)"
			)

			db.exec("BEGIN")

			for (const [categoryID, parentCategoryID] of parentMap) {
				insertParent.run(categoryID, parentCategoryID)
			}

			db.exec("COMMIT")

			const basis = CoverageBasis.SourcePresent

			db.exec(`
				INSERT INTO poi_rollup_country_totals (country, all_poi_count, occupied_h3_r6_cells, coverage_basis)
				SELECT country, all_poi_count, occupied_h3_r6_cells, '${basis}'
				FROM stage_country_tot;

				INSERT INTO poi_rollup_country (
					category_id, country, poi_count, parent_category_id,
					parent_category_poi_count, all_poi_count, occupied_h3_r6_cells, coverage_basis
				)
				SELECT
					c.category_id,
					c.country,
					c.poi_count,
					pm.parent_category_id,
					CASE
						WHEN pm.parent_category_id IS NOT NULL THEN COALESCE(p.poi_count, c.poi_count)
						ELSE t.all_poi_count
					END AS parent_category_poi_count,
					t.all_poi_count,
					c.occupied_h3_r6_cells,
					'${basis}'
				FROM stage_country_cat c
				JOIN stage_country_tot t ON t.country = c.country
				LEFT JOIN stage_parent_map pm ON pm.category_id = c.category_id
				LEFT JOIN stage_country_cat p
					ON p.category_id = pm.parent_category_id
					AND p.country = c.country;

				INSERT INTO poi_rollup_place_totals (
					wof_id, placetype, country, name, containment_basis,
					all_poi_count, occupied_h3_r6_cells, coverage_basis
				)
				SELECT
					wof_id, placetype, country, name, containment_basis,
					all_poi_count, occupied_h3_r6_cells, '${basis}'
				FROM stage_place_tot;

				INSERT INTO poi_rollup_place (
					category_id, wof_id, placetype, country, name, containment_basis,
					poi_count, parent_category_id, parent_category_poi_count,
					all_poi_count, occupied_h3_r6_cells, coverage_basis
				)
				SELECT
					c.category_id,
					c.wof_id,
					c.placetype,
					t.country,
					t.name,
					t.containment_basis,
					c.poi_count,
					pm.parent_category_id,
					CASE
						WHEN pm.parent_category_id IS NOT NULL THEN COALESCE(p.poi_count, c.poi_count)
						ELSE t.all_poi_count
					END AS parent_category_poi_count,
					t.all_poi_count,
					c.occupied_h3_r6_cells,
					'${basis}'
				FROM stage_place_cat c
				JOIN stage_place_tot t
					ON t.wof_id = c.wof_id
					AND t.placetype = c.placetype
				LEFT JOIN stage_parent_map pm ON pm.category_id = c.category_id
				LEFT JOIN stage_place_cat p
					ON p.category_id = pm.parent_category_id
					AND p.wof_id = c.wof_id
					AND p.placetype = c.placetype;

				DROP TABLE stage_parent_map;
				DROP TABLE stage_country_cat;
				DROP TABLE stage_country_tot;
				DROP TABLE stage_place_cat;
				DROP TABLE stage_place_tot;
			`)

			progress("index", "building query indexes, coverage table, and layer manifest")

			await createPOIRollupIndexes(db)

			const coverageCells: CoverageCell[] = []

			for (const [h3Cell, observedRows] of streamed.h3R6ObservedRows) {
				coverageCells.push({
					h3Cell,
					completeness: 1,
					observedRows,
					basis: CoverageBasis.SourcePresent,
				})
			}

			await writeLayerCoverage(db, coverageCells)

			const countryCount = Number(
				(db.prepare("SELECT COUNT(*) AS n FROM poi_rollup_country_totals").get() as { n: number }).n
			)

			const placeCount = Number(
				(db.prepare("SELECT COUNT(*) AS n FROM poi_rollup_place_totals").get() as { n: number }).n
			)

			const countryRollupRows = Number(
				(db.prepare("SELECT COUNT(*) AS n FROM poi_rollup_country").get() as { n: number }).n
			)

			const placeRollupRows = Number(
				(db.prepare("SELECT COUNT(*) AS n FROM poi_rollup_place").get() as { n: number }).n
			)

			const today = isoDate(new Date())

			const transformations = [
				`poi_md5:${poiMD5}`,
				`admin_md5:${adminMD5}`,
				...(polygonsMD5 ? [`polygons_md5:${polygonsMD5}`] : ["polygons_md5:none"]),
				`poi_source_vintage:${streamed.sourceManifest.sourceVintage}`,
				`taxonomy_version:${POI_TAXONOMY_VERSION}`,
			]

			await writeLayerManifest(db, {
				name: "poi-rollups",
				version: today,
				schemaVersion: 1,
				tier: LayerTier.Shipped,
				license: streamed.sourceManifest.license,
				attribution: `${streamed.sourceManifest.attribution}; Who's On First contributors`,
				source: streamed.sourceManifest.source,
				sourceVintage: streamed.sourceManifest.sourceVintage,
				buildCmd: "mailwoman gazetteer build poi rollups",
				buildSHA: poiMD5,
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				spineKeys: {
					wofID: "poi_rollup_place.wof_id",
					h3: { column: "layer_coverage.h3_cell", resolution: ROLLUP_COVERAGE_H3_RESOLUTION },
				},
				createdAt: new Date().toISOString(),
				sourceRecords: {
					poiRowsScanned: streamed.poiRowsScanned,
					countryRollupRows,
					placeRollupRows,
					countryCount,
					placeCount,
					polygonAssignedPOIs: streamed.polygonAssignedPOIs,
					bboxFallbackPOIs: streamed.bboxFallbackPOIs,
				},
				transformations,
			})

			return {
				out,
				poiRowsScanned: streamed.poiRowsScanned,
				distinctH3R9Cells: streamed.distinctH3R9Cells,
				distinctH3R6Cells: streamed.distinctH3R6Cells,
				countryRollupRows,
				placeRollupRows,
				countryCount,
				placeCount,
				polygonAssignedPOIs: streamed.polygonAssignedPOIs,
				bboxFallbackPOIs: streamed.bboxFallbackPOIs,
				poiMD5,
				adminMD5,
				polygonsMD5,
			}
		},
	})
}
