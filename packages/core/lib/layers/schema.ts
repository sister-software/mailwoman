// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Typed schema for the spatial-layer interface — the two tables every layer
 *   database embeds, regardless of tier.
 *
 *   `layer_manifest` records identity, provenance and licensing in one row.
 *   `layer_coverage` stores per-H3-cell survey completeness.
 *
 *   Shipped, build-local and private layers share one query surface through this interface.
 *
 *   Coverage defines the meaning-of-zero rule: a missing coverage row means
 *   "unmapped/unknown", never "surveyed and empty".
 *   Consumers must treat absence as absence of evidence.
 */

import type { CoverageBasis } from "@mailwoman/evidence"
import { sql, type Kysely } from "kysely"

/**
 * Distribution tier of a layer.
 *
 * Shipped = permissive-license, published by us.
 */
export const LayerTier = {
	Shipped: "shipped",
	/**
	 * Share-alike sources (ODbL): we ship the builder CLI, the user builds locally.
	 */
	BuildLocal: "build-local",
	/**
	 * The user's own data, conforming to the interface, never distributed.
	 */
	Private: "private",
} as const

export type LayerTier = (typeof LayerTier)[keyof typeof LayerTier]

/**
 * How a layer is kept current.
 */
export const LayerFreshnessPolicy = {
	/**
	 * Immutable artifact.
	 * Updates are full rebuilds (the gazetteer discipline).
	 */
	Sealed: "sealed",
	/**
	 * Periodically re-issued under the same name (e.g. Registries of people/programs).
	 */
	VersionedRefresh: "versioned-refresh",
} as const

export type LayerFreshnessPolicy = (typeof LayerFreshnessPolicy)[keyof typeof LayerFreshnessPolicy]

/**
 * The single-row layer identity record.
 *
 * See {@link LayerManifest} for the parsed form.
 */
export interface LayerManifestTable {
	name: string
	version: string
	schema_version: number
	/**
	 * One of {@link LayerTier}.
	 */
	tier: string
	/**
	 * Spdx-ish license expression, e.g. `cdla-Permissive-2.0`, `ODbL-1.0`.
	 */
	license: string
	attribution: string | null
	source: string
	source_vintage: string
	build_cmd: string
	build_sha: string
	/**
	 * One of {@link LayerFreshnessPolicy}.
	 */
	freshness_policy: string
	/**
	 * JSON-encoded spine-key declaration (see `SpineKeys` in `manifest.ts`).
	 */
	spine_keys: string
	/**
	 * ISO-8601, supplied by the build script (never generated in-library).
	 */
	created_at: string
	/**
	 * JSON object of publisher name to input record count, or NULL when the build recorded none.
	 *
	 * `NULL` means the build didn't record a count.
	 * `{}` means the build counted records and found no publishers.
	 * See `LayerManifest.sourceRecords` in `manifest.ts`.
	 */
	source_records?: string | null
	/**
	 * The URL the build's input file was downloaded from, or NULL when the build didn't record it.
	 * See `LayerManifest.sourceURL` in `manifest.ts`.
	 */
	source_url?: string | null
	/**
	 * The SHA-256 of the build's input file as lowercase hex, or NULL when the build didn't record it.
	 * See `LayerManifest.sourceSHA256` in `manifest.ts`.
	 */
	source_sha256?: string | null
	/**
	 * The basename of the build's input file (such as `great-britain-261016.osm.pbf`),
	 * or NULL when the build didn't record it.
	 * See `LayerManifest.sourceFilename` in `manifest.ts`.
	 */
	source_filename?: string | null
	/**
	 * The `YYYY-MM-DD` date of the input snapshot from its receipt, or NULL when unrecorded.
	 * See `LayerManifest.sourceSnapshotDate` in `manifest.ts`.
	 */
	source_snapshot_date?: string | null
	/**
	 * JSON array of strings describing the transformations the build applied to its input,
	 * or NULL when the build recorded none.
	 * See `LayerManifest.transformations` in `manifest.ts`.
	 */
	transformations?: string | null
	/**
	 * JSON array of ISO 3166-1 alpha-2 country codes this layer covers, or NULL when global or unstated.
	 * See `LayerManifest.countries` in `manifest.ts`.
	 */
	countries?: string | null
	/**
	 * Locality granularity stored in `locality_norm` (`"place"` or `"finest"`), or NULL when unstated.
	 * See `LayerManifest.localityLevel` in `manifest.ts`.
	 */
	locality_level?: string | null
}

/**
 * The authority's own statement of what it mapped, one row per statement.
 *
 * A layer reads its mapped extent from this statement rather than from the union of its polygons,
 * because the union of the areas it holds differs from the area the authority surveyed.
 */
export interface MappedExtentTable {
	extent_id: string
	/**
	 * Which published product this footprint came from.
	 */
	source: string
	/**
	 * The coverage statement, verbatim.
	 */
	statement: string
	statement_url: string
	effective_date: string | null
	min_lat: number
	min_lon: number
	max_lat: number
	max_lon: number
}

// Owned by @mailwoman/evidence so bdc, resolver and filer can check on the same function
// rather than on matching copies of the same three strings.
// The layer_coverage schema and its IO stay here.

export interface LayerCoverageTable {
	/**
	 * 48-bit short H3 cell at the resolution declared by the manifest's spine keys.
	 */
	h3_cell: number
	/**
	 * Estimated completeness of the source survey in this cell, 0..1.
	 *
	 * Never read this without reading {@link LayerCoverageTable.basis} — see {@link CoverageBasis}.
	 */
	completeness: number
	/**
	 * What the `completeness` value rests on.
	 *
	 * One of {@link CoverageBasis}.
	 *
	 * NULL means the row predates this column.
	 * Read it as {@link CoverageBasis.SourcePresent}.
	 *
	 * The weakest reading, because that's what every layer built before the column was writing.
	 */
	basis: CoverageBasis | null
	/**
	 * Rows this layer stores in the cell.
	 */
	observed_rows: number
}

/**
 * Pass to `new DatabaseClient<layerschemadatabase>(...)`
 *
 * (or intersect into a layer's own schema).
 */
export interface layerschemadatabase {
	layer_manifest: LayerManifestTable
	layer_coverage: LayerCoverageTable
}

/**
 * The subset of a Kysely handle the interface helpers touch.
 * The parameter type every one of them takes.
 *
 * Kysely is invariant in its schema parameter, so a `Kysely<POIDatabase>` isn't assignable
 * to `Kysely<layerschemadatabase>` even when `POIDatabase extends layerschemadatabase`.
 * The incompatibility comes from `transaction()` and `with()`.
 * The interface never calls those methods.
 *
 * A layer can pass its own handle directly when it declares only the members it calls.
 * The alternative — a cast at every call site — doesn't merely skip one check: it disarms
 * every column-level guarantee these two tables provide, including any added later.
 */
export type layerschemahandle = Pick<Kysely<layerschemadatabase>, "insertInto" | "schema" | "selectFrom">

/**
 * Create `layer_manifest`.
 *
 * Single row enforced by `name` PK + the writer's insert-once discipline.
 */
export async function createLayerManifestTable(db: layerschemahandle): Promise<void> {
	await db.schema
		.createTable("layer_manifest")
		.addColumn("name", "text", (c) => c.primaryKey())
		.addColumn("version", "text", (c) => c.notNull())
		.addColumn("schema_version", "integer", (c) => c.notNull())
		.addColumn("tier", "text", (c) => c.notNull())
		.addColumn("license", "text", (c) => c.notNull())
		.addColumn("attribution", "text")
		.addColumn("source", "text", (c) => c.notNull())
		.addColumn("source_vintage", "text", (c) => c.notNull())
		.addColumn("build_cmd", "text", (c) => c.notNull())
		.addColumn("build_sha", "text", (c) => c.notNull())
		.addColumn("freshness_policy", "text", (c) => c.notNull())
		.addColumn("spine_keys", "text", (c) => c.notNull())
		.addColumn("created_at", "text", (c) => c.notNull())
		// Keep the column nullable for artifacts built before it existed.
		// Those artifacts read NULL, and `readLayerManifest` returns `sourceRecords: null`.
		// A build that counted records and found no publishers writes `{}`.
		.addColumn("source_records", "text")
		// Older artifacts read NULL from these columns. NULL states
		// that the input file or transformation list was not recorded rather than empty.
		.addColumn("source_url", "text")
		.addColumn("source_sha256", "text")
		.addColumn("source_filename", "text")
		.addColumn("source_snapshot_date", "text")
		.addColumn("transformations", "text")
		.addColumn("countries", "text")
		.addColumn("locality_level", "text")
		.execute()
}

/**
 * Create `layer_coverage` — small fixed-width rows probed by PK, the without rowid sweet spot.
 */
export async function createLayerCoverageTable(db: layerschemahandle): Promise<void> {
	await db.schema
		.createTable("layer_coverage")
		.addColumn("h3_cell", "integer", (c) => c.primaryKey())
		.addColumn("completeness", "real", (c) => c.notNull())
		// Older artifacts predate this nullable column and read back as NULL. `readLayerCoverage` resolves NULL to `source_present`, the value those artifacts recorded.
		.addColumn("basis", "text")
		.addColumn("observed_rows", "integer", (c) => c.notNull())
		// `without rowid` has no first-class builder. The raw modifier is the idiomatic fallback.
		.modifyEnd(sql`without rowid`)
		.execute()
}
