// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OpenStreetMap infrastructure feature-collection SQLite consumer
 * (`power`, `telecom`, `pipeline`, `railway`, `aeroway`) under the spatial-layer interface.
 *
 * Clusters features on `(h3_cell, kind_tag, rowid_key)` at H3 resolution 9,
 * preserves pre-assigned `wof_ids` in `feature_place`, and embeds `layer_manifest`
 * (`ODbL-1.0`, `tier = build-local`) plus measured res-6 `layer_coverage`.
 */

import {
	createLayerCoverageTable,
	createLayerManifestTable,
	sourcePresentCoverageCells,
	writeLayerCoverage,
	writeLayerManifest,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import { readFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { shortCellToInt } from "@mailwoman/spatial"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { type Kysely, sql } from "kysely"
import type { PathBuilderLike } from "path-ts"

import { assertExtractProvenance, type ExtractProvenance } from "#sdk/extract/receipt"
import { osmDerivedLayerManifest } from "#tools/layer-manifest"
import {
	STAGING_COVERAGE_H3_RESOLUTION,
	STAGING_SPINE_H3_RESOLUTION,
	type StagingFeatureRow,
} from "#tools/staging/types"

/**
 * One feature row clustered on `(h3_cell, kind_tag, rowid_key)`.
 */
export interface FeatureRowTable {
	h3_cell: number
	kind_tag: string
	rowid_key: number
	element_type: string
	element_id: number
	geometry_kind: string
	collection: string
	name: string | null
	name_key: string | null
	country: string
	latitude: number
	longitude: number
	bbox_w: number
	bbox_s: number
	bbox_e: number
	bbox_n: number
	tags_json: string
}

/**
 * Unclustered staging table filled during streaming ingest before sorting into `feature`.
 */
export interface FeatureStageTable {
	h3_cell: number | null
	kind_tag: string | null
	rowid_key: number | null
	element_type: string | null
	element_id: number | null
	geometry_kind: string | null
	collection: string | null
	name: string | null
	name_key: string | null
	country: string | null
	latitude: number
	longitude: number
	bbox_w: number | null
	bbox_s: number | null
	bbox_e: number | null
	bbox_n: number | null
	tags_json: string | null
}

/**
 * Pre-assigned Who's On First place membership for one feature row.
 */
export interface FeaturePlaceTable {
	rowid_key: number
	place_id: number
}

/**
 * Complete typed database schema for a sealed feature-collection layer.
 */
export interface FeatureCollectionDatabase extends layerschemadatabase {
	feature: FeatureRowTable
	feature_stage: FeatureStageTable
	feature_place: FeaturePlaceTable
}

/**
 * Positional column order shared by staging inserts and the clustered materialize select.
 */
export const FEATURE_COLUMNS = [
	"h3_cell",
	"kind_tag",
	"rowid_key",
	"element_type",
	"element_id",
	"geometry_kind",
	"collection",
	"name",
	"name_key",
	"country",
	"latitude",
	"longitude",
	"bbox_w",
	"bbox_s",
	"bbox_e",
	"bbox_n",
	"tags_json",
] as const

/**
 * Options for {@link buildFeatureCollectionDatabase}.
 */
export interface BuildFeatureCollectionOptions {
	/**
	 * Feature collection identifier, such as `"power"`.
	 */
	collection: string
	rows: AsyncIterable<StagingFeatureRow>
	out: PathBuilderLike
	/**
	 * Source scope suffix after `openstreetmap:`, such as `"planet"` or a lowercase country code.
	 */
	sourceScope: string
	release: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	provenance: ExtractProvenance
	upstreamTransformations?: readonly string[]
	sourceRecords?: Readonly<Record<string, number>> | null
	signal?: AbortSignal
}

/**
 * Measured counts written by {@link buildFeatureCollectionDatabase}.
 */
export interface FeatureCollectionBuildResult {
	collection: string
	out: string
	rows: number
	skipped: number
	wofLinks: number
	coverageCells: number
	byKindTag: Record<string, number>
	countries: Record<string, number>
	bytes: number
	wallClockMS: number
}

async function createFeatureStagingTables(db: Kysely<FeatureCollectionDatabase>): Promise<void> {
	await db.schema
		.createTable("feature_stage")
		.addColumn("h3_cell", "integer")
		.addColumn("kind_tag", "text")
		.addColumn("rowid_key", "integer")
		.addColumn("element_type", "text")
		.addColumn("element_id", "integer")
		.addColumn("geometry_kind", "text")
		.addColumn("collection", "text")
		.addColumn("name", "text")
		.addColumn("name_key", "text")
		.addColumn("country", "text")
		.addColumn("latitude", "real")
		.addColumn("longitude", "real")
		.addColumn("bbox_w", "real")
		.addColumn("bbox_s", "real")
		.addColumn("bbox_e", "real")
		.addColumn("bbox_n", "real")
		.addColumn("tags_json", "text")
		.execute()

	await db.schema
		.createTable("feature_place")
		.addColumn("rowid_key", "integer", (column) => column.notNull())
		.addColumn("place_id", "integer", (column) => column.notNull())
		.addPrimaryKeyConstraint("feature_place_pk", ["rowid_key", "place_id"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

async function createClusteredFeatureTable(db: Kysely<FeatureCollectionDatabase>): Promise<void> {
	await db.schema
		.createTable("feature")
		.addColumn("h3_cell", "integer", (column) => column.notNull())
		.addColumn("kind_tag", "text", (column) => column.notNull())
		.addColumn("rowid_key", "integer", (column) => column.notNull())
		.addColumn("element_type", "text", (column) => column.notNull())
		.addColumn("element_id", "integer", (column) => column.notNull())
		.addColumn("geometry_kind", "text", (column) => column.notNull())
		.addColumn("collection", "text", (column) => column.notNull())
		.addColumn("name", "text")
		.addColumn("name_key", "text")
		.addColumn("country", "text", (column) => column.notNull())
		.addColumn("latitude", "real", (column) => column.notNull())
		.addColumn("longitude", "real", (column) => column.notNull())
		.addColumn("bbox_w", "real", (column) => column.notNull())
		.addColumn("bbox_s", "real", (column) => column.notNull())
		.addColumn("bbox_e", "real", (column) => column.notNull())
		.addColumn("bbox_n", "real", (column) => column.notNull())
		.addColumn("tags_json", "text", (column) => column.notNull())
		.addPrimaryKeyConstraint("feature_pk", ["h3_cell", "kind_tag", "rowid_key"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

function mergeTransformations(upstream: readonly string[] | undefined, local: readonly string[]): string[] {
	const seen = new Set<string>()
	const merged: string[] = []

	for (const step of [...(upstream ?? []), ...local]) {
		const trimmed = step.trim()

		if (!trimmed || seen.has(trimmed)) continue

		seen.add(trimmed)
		merged.push(trimmed)
	}

	return merged
}

/**
 * Builds and seals one infrastructure feature-collection database (`<collection>.db`)
 * under the spatial-layer interface.
 */
export async function buildFeatureCollectionDatabase(
	options: BuildFeatureCollectionOptions
): Promise<FeatureCollectionBuildResult> {
	const startedAt = Date.now()
	const collection = options.collection.trim().toLowerCase()

	if (!collection) {
		throw new Error("buildFeatureCollectionDatabase: collection must be a non-empty string")
	}

	const layerName = `osm-feature-${collection}`

	assertExtractProvenance(options.provenance, `${layerName} manifest`)

	const transformations = mergeTransformations(options.upstreamTransformations, [
		`filter kind=feature partitions to collection=${collection}`,
		"cluster feature rows on (h3_cell, kind_tag, rowid_key) at H3 resolution 9",
		"store pre-assigned Who's On First place IDs in feature_place",
		"compute res-6 layer_coverage from kept feature rows",
	])

	const manifest = osmDerivedLayerManifest({
		name: layerName,
		sourceScope: options.sourceScope,
		release: options.release,
		schemaVersion: 1,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		spineKeys: {
			h3: { column: "h3_cell", resolution: STAGING_SPINE_H3_RESOLUTION },
			wofID: "place_id",
		},
		provenance: options.provenance,
		transformations,
		sourceRecords: options.sourceRecords ?? null,
	})

	const byKindTag = new Map<string, number>()
	const countries = new Map<string, number>()
	const coverage = new Map<number, number>()
	let rowsWritten = 0
	let skipped = 0
	let wofLinks = 0
	let coverageCells = 0

	await buildSealedArtifact<FeatureCollectionDatabase, number, void>({
		out: String(options.out),
		createTables: async (db) => {
			db.exec("PRAGMA page_size = 8192")
			await createFeatureStagingTables(db)
			await createLayerManifestTable(db)
			await createLayerCoverageTable(db)
		},
		ingest: async (db) => {
			const insertStage = db.prepare(`INSERT INTO feature_stage VALUES (${FEATURE_COLUMNS.map(() => "?").join(", ")})`)

			const insertPlace = db.prepare("INSERT OR IGNORE INTO feature_place (rowid_key, place_id) VALUES (?, ?)")

			const BATCH = 25_000
			let inBatch = 0

			db.exec("BEGIN")

			for await (const row of options.rows) {
				options.signal?.throwIfAborted()

				if (row.collection !== collection) continue

				if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon)) {
					skipped++

					continue
				}

				const fullCell = latLngToCell(row.lat, row.lon, STAGING_SPINE_H3_RESOLUTION)
				const h3Cell = shortCellToInt(fullCell)
				const coverageCell = shortCellToInt(cellToParent(fullCell, STAGING_COVERAGE_H3_RESOLUTION))
				const country = row.country?.trim().toUpperCase() || "XX"
				const name = row.name?.trim() || null
				const nameKey = name ? normalizeLocalityForKey(name) : null
				const rowidKey = ++rowsWritten

				insertStage.run(
					h3Cell,
					row.kindTag,
					rowidKey,
					row.elementType,
					row.elementID,
					row.geometryKind,
					collection,
					name,
					nameKey,
					country,
					row.lat,
					row.lon,
					Number.isFinite(row.bboxW) ? row.bboxW : row.lon,
					Number.isFinite(row.bboxS) ? row.bboxS : row.lat,
					Number.isFinite(row.bboxE) ? row.bboxE : row.lon,
					Number.isFinite(row.bboxN) ? row.bboxN : row.lat,
					row.tagsJSON
				)

				for (const wofID of row.wofIDs) {
					insertPlace.run(rowidKey, wofID)

					wofLinks++
				}

				byKindTag.set(row.kindTag, (byKindTag.get(row.kindTag) ?? 0) + 1)
				countries.set(country, (countries.get(country) ?? 0) + 1)
				coverage.set(coverageCell, (coverage.get(coverageCell) ?? 0) + 1)

				inBatch++

				if (inBatch >= BATCH) {
					db.exec("COMMIT")
					db.exec("BEGIN")
					inBatch = 0
				}
			}

			db.exec("COMMIT")

			return rowsWritten
		},
		finish: async (db) => {
			await createClusteredFeatureTable(db)

			const cols = FEATURE_COLUMNS.join(", ")

			db.exec(`INSERT INTO feature (${cols}) SELECT ${cols} FROM feature_stage ORDER BY h3_cell, kind_tag, rowid_key`)
			await db.schema.dropTable("feature_stage").execute()

			await db.schema.createIndex("idx_feature_kind").on("feature").columns(["kind_tag", "h3_cell"]).execute()

			await db.schema
				.createIndex("idx_feature_name_key")
				.on("feature")
				.column("name_key")
				.where("name_key", "is not", null)
				.execute()

			await db.schema.createIndex("idx_feature_country").on("feature").column("country").execute()
			await db.schema.createIndex("idx_feature_place_id").on("feature_place").column("place_id").execute()

			await writeLayerManifest(db, manifest)

			const cells = sourcePresentCoverageCells(coverage)

			await writeLayerCoverage(db, cells)

			coverageCells = cells.length
		},
	})

	const bytes = await readFileSize(options.out)

	return {
		collection,
		out: String(options.out),
		rows: rowsWritten,
		skipped,
		wofLinks,
		coverageCells,
		byKindTag: Object.fromEntries([...byKindTag.entries()].toSorted(([a], [b]) => a.localeCompare(b))),
		countries: Object.fromEntries([...countries.entries()].toSorted(([a], [b]) => a.localeCompare(b))),
		bytes,
		wallClockMS: Date.now() - startedAt,
	}
}
