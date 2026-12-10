// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Typed schema for `poi-rollups.db`, the sealed spatial aggregation sidecar beside `poi.db`.
 *
 *   Stores precomputed country and disjoint admin-place POI counts rolled up across
 *   `@mailwoman/poi-taxonomy` hierarchies so multi-city and multi-country queries
 *   run in milliseconds instead of scanning `poi.db`.
 *
 *   Embeds `layer_manifest` and `layer_coverage` from `@mailwoman/core/layers`
 *   so `defaultLayerCoverageProvider` and `mailwoman_layer_manifest` inspect it directly.
 */

import type { layerschemadatabase } from "@mailwoman/core/layers"
import type { CoverageBasis } from "@mailwoman/evidence"
import { sql, type Kysely } from "kysely"
import type { PathBuilder, PathBuilderLike } from "path-ts"

import { poiDatabasePath, poiDatabaseRoot } from "#paths"

/**
 * Default filename for the sealed POI rollup sidecar under `<dataRoot>/db/poi/`.
 */
export const POI_ROLLUPS_FILENAME = "poi-rollups.db"

/**
 * How a place rollup row assigned POIs to its administrative unit.
 */
export const POIContainmentBasis = {
	Polygon: "polygon",
	BBox: "bbox",
} as const

export type POIContainmentBasis = (typeof POIContainmentBasis)[keyof typeof POIContainmentBasis]

/**
 * Placetypes precomputed in `poi_rollup_place`.
 */
export const POI_ROLLUP_PLACETYPES = ["locality", "region"] as const

export type POIRollupPlacetype = (typeof POI_ROLLUP_PLACETYPES)[number]

/**
 * Country-level category rollup row.
 *
 * Primary key: `(category_id, country)`.
 */
export interface POIRollupCountryTable {
	category_id: string
	country: string
	poi_count: number
	parent_category_id: string | null
	parent_category_poi_count: number
	all_poi_count: number
	occupied_h3_r6_cells: number
	coverage_basis: CoverageBasis
}

/**
 * Country-level total POI volume across all categories.
 *
 * Retains baseline mapped POI volume and occupied H3 res-6 cells for countries
 * that hold zero rows in a queried category.
 */
export interface POIRollupCountryTotalsTable {
	country: string
	all_poi_count: number
	occupied_h3_r6_cells: number
	coverage_basis: CoverageBasis
}

/**
 * Disjoint admin-place category rollup row (`locality` or `region`).
 *
 * Primary key: `(category_id, wof_id, placetype)`.
 */
export interface POIRollupPlaceTable {
	category_id: string
	wof_id: number
	placetype: POIRollupPlacetype
	country: string
	name: string
	containment_basis: POIContainmentBasis
	poi_count: number
	parent_category_id: string | null
	parent_category_poi_count: number
	all_poi_count: number
	occupied_h3_r6_cells: number
	coverage_basis: CoverageBasis
}

/**
 * Admin-place total POI volume across all categories.
 *
 * Retains baseline mapped POI volume for places that hold zero rows in a queried category.
 */
export interface POIRollupPlaceTotalsTable {
	wof_id: number
	placetype: POIRollupPlacetype
	country: string
	name: string
	containment_basis: POIContainmentBasis
	all_poi_count: number
	occupied_h3_r6_cells: number
	coverage_basis: CoverageBasis
}

/**
 * Full Kysely database schema for `poi-rollups.db`.
 */
export interface POIRollupDatabase extends layerschemadatabase {
	poi_rollup_country: POIRollupCountryTable
	poi_rollup_country_totals: POIRollupCountryTotalsTable
	poi_rollup_place: POIRollupPlaceTable
	poi_rollup_place_totals: POIRollupPlaceTotalsTable
}

/**
 * Resolves `<dataRoot>/db/poi/poi-rollups.db` for a given data root or the active `$MAILWOMAN_DATA_ROOT`.
 */
export function poiRollupsDatabasePath(dataRoot?: PathBuilderLike): PathBuilder {
	return dataRoot ? poiDatabaseRoot(dataRoot)(POI_ROLLUPS_FILENAME) : poiDatabasePath(POI_ROLLUPS_FILENAME)
}

/**
 * Creates the four POI rollup tables in `poi-rollups.db`.
 */
export async function createPOIRollupTables(db: Kysely<POIRollupDatabase>): Promise<void> {
	await db.schema
		.createTable("poi_rollup_country")
		.addColumn("category_id", "text", (c) => c.notNull())
		.addColumn("country", "text", (c) => c.notNull())
		.addColumn("poi_count", "integer", (c) => c.notNull())
		.addColumn("parent_category_id", "text")
		.addColumn("parent_category_poi_count", "integer", (c) => c.notNull())
		.addColumn("all_poi_count", "integer", (c) => c.notNull())
		.addColumn("occupied_h3_r6_cells", "integer", (c) => c.notNull())
		.addColumn("coverage_basis", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("poi_rollup_country_pk", ["category_id", "country"])
		.modifyEnd(sql`without rowid`)
		.execute()

	await db.schema
		.createTable("poi_rollup_country_totals")
		.addColumn("country", "text", (c) => c.primaryKey())
		.addColumn("all_poi_count", "integer", (c) => c.notNull())
		.addColumn("occupied_h3_r6_cells", "integer", (c) => c.notNull())
		.addColumn("coverage_basis", "text", (c) => c.notNull())
		.modifyEnd(sql`without rowid`)
		.execute()

	await db.schema
		.createTable("poi_rollup_place")
		.addColumn("category_id", "text", (c) => c.notNull())
		.addColumn("wof_id", "integer", (c) => c.notNull())
		.addColumn("placetype", "text", (c) => c.notNull())
		.addColumn("country", "text", (c) => c.notNull())
		.addColumn("name", "text", (c) => c.notNull())
		.addColumn("containment_basis", "text", (c) => c.notNull())
		.addColumn("poi_count", "integer", (c) => c.notNull())
		.addColumn("parent_category_id", "text")
		.addColumn("parent_category_poi_count", "integer", (c) => c.notNull())
		.addColumn("all_poi_count", "integer", (c) => c.notNull())
		.addColumn("occupied_h3_r6_cells", "integer", (c) => c.notNull())
		.addColumn("coverage_basis", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("poi_rollup_place_pk", ["category_id", "wof_id", "placetype"])
		.modifyEnd(sql`without rowid`)
		.execute()

	await db.schema
		.createTable("poi_rollup_place_totals")
		.addColumn("wof_id", "integer", (c) => c.notNull())
		.addColumn("placetype", "text", (c) => c.notNull())
		.addColumn("country", "text", (c) => c.notNull())
		.addColumn("name", "text", (c) => c.notNull())
		.addColumn("containment_basis", "text", (c) => c.notNull())
		.addColumn("all_poi_count", "integer", (c) => c.notNull())
		.addColumn("occupied_h3_r6_cells", "integer", (c) => c.notNull())
		.addColumn("coverage_basis", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("poi_rollup_place_totals_pk", ["wof_id", "placetype"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

/**
 * Creates secondary query indexes after bulk rollup materialization.
 */
export async function createPOIRollupIndexes(db: Kysely<POIRollupDatabase>): Promise<void> {
	await db.schema
		.createIndex("poi_rollup_place_cat_pt_country")
		.on("poi_rollup_place")
		.columns(["category_id", "placetype", "country", "poi_count"])
		.execute()

	await db.schema
		.createIndex("poi_rollup_place_totals_pt_country")
		.on("poi_rollup_place_totals")
		.columns(["placetype", "country", "all_poi_count"])
		.execute()
}
