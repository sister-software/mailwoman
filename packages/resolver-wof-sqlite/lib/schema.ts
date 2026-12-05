// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Kysely table types for the subset of the Who's On First SQLite schema this package touches.
 *
 *   The full upstream distribution at data.geocode.earth/wof/dist/sqlite/ ships about seven tables.
 *   This file models only the tables we read.
 *
 *   The others are outside the resolver interface.
 *   Their shapes remain unverified.
 *
 *   Authoritative schema docs:
 *
 *   - Whosonfirst SQLite readme: https://github.com/whosonfirst/go-whosonfirst-sqlite
 *   - Per-table sources under https://github.com/whosonfirst/go-whosonfirst-sqlite-features
 */

import type { KeyValueMetaTable } from "@mailwoman/sqlite/database-schema"

/**
 * The FTS5 virtual table this package builds on first open.
 * It is local to this repository.
 *
 * `content` is unindexed and is there so we can roundtrip the original name
 * back to the caller without a second select.
 * The actual FTS rebuild happens in `fts.ts::buildPlaceSearchFTS`.
 */
export interface PlaceSearchTable {
	rowid: number
	wof_id: number
	name: string
	alt_names: string | null
}

/**
 * `spr`, the Who's On First "Standard Places Response": a denormalized lightweight
 * summary of one row per place.
 *
 * The resolver's main lookup table.
 *
 * Lifecycle flags use two conventions, both meaning "currently valid": `is_current = -1`
 * for modern Who's On First and `is_current = 1` for the legacy Mapzen era.
 * Only `is_current = 0` means "not current".
 *
 * Filters in `lookup.ts` and `fts.ts` use `is_current != 0 and is_deprecated = 0`.
 *
 * Lat/lon live directly on this row, so centroid resolution needs no GeoJSON extraction.
 * `min_*` and `max_*` form a bounding box if callers want one.
 */
export interface SprTable {
	id: number
	parent_id: number | null
	name: string | null
	placetype: string | null
	country: string | null
	latitude: number
	longitude: number
	min_latitude: number
	min_longitude: number
	max_latitude: number
	max_longitude: number
	is_current: number
	is_deprecated: number
	is_ceased: number
	is_superseded: number
	is_superseding: number
	superseded_by: string | null
	supersedes: string | null
	lastmodified: number
}

/**
 * Alternate names per place, keyed by language tag subfields (BCP-47 components).
 *
 * Joins back to `spr.id` via `id`.
 * The real WOF schema uses the same column name as the spr primary key, so this is
 * a normal join across two tables with the same FK column name.
 *
 * No `kind` column in real WOF.
 * The FTS build concatenates all names per id.
 *
 * `official` marks a preferred-form name in an official language of the place's country.
 * This column appears only in unified builds.
 *
 * Real WOF dumps omit it.
 * These are the aliases eligible to join the name-exact tier.
 * See `schema/unified.ts` for the full interface.
 */
export interface NamesTable {
	id: number
	placetype: string | null
	country: string | null
	language: string | null // ISO-639 alpha-3
	extlang: string | null
	script: string | null
	region: string | null
	variant: string | null
	extension: string | null
	privateuse: string | null
	official: number | null
	name: string
	lastmodified: number
	/**
	 * The dataset the row came from, one of `ROW_SOURCES` in `schema/unified.ts`.
	 *
	 * Databases built before the column existed have no such column.
	 */
	source?: string
	/**
	 * How this name relates to the place (values from `NameKind` in `@mailwoman/evidence`).
	 *
	 * Databases built before this column existed omit it.
	 */
	kind?: string | null
	/**
	 * Epistemic attestation of this name on the `@mailwoman/evidence` `EpistemicStatus` axis.
	 *
	 * Values are `designated`, `observed`, or `derived`.
	 * Databases built before this column existed omit it.
	 */
	attestation?: string | null
}

/**
 * Per-place GeoJSON blob.
 *
 * Centroid lat/lon are already exposed via `spr.{latitude,longitude}`,
 * so the resolver doesn't need to parse this.
 * The table stays modeled so a caller that wants the full geometry for bbox or polygon work can read it.
 */
export interface GeojsonTable {
	id: number
	body: string
	source: string | null
	alt_label: string | null
	is_alt: number
	lastmodified: number
}

/**
 * Adjacency table for ancestor relationships.
 *
 * One row per (place, ancestor) pair, including transitive ancestors.
 * Used to implement `FindPlaceQuery.parentID` (descendant lookup).
 */
export interface AncestorsTable {
	id: number
	ancestor_id: number
	ancestor_placetype: string | null
	lastmodified: number
}

/**
 * `place_population` — `id → wof:population`, split off `spr` so a population-rank
 * join is a single indexed probe.
 *
 * Written by the build/augment ingest + the GeoNames backfill.
 * Read by the candidate build's `neg_rank`.
 *
 * WOF records population for ~15% of localities.
 * Absent = unknown rather than zero.
 */
export interface PlacePopulationTable {
	id: number
	population: number
}

/**
 * `place_abbr` — `id → abbreviation` (e.g. `IL → Illinois`), derived from
 * `names` rows whose `language = 'abbr'`.
 *
 * Lets the resolver accept a 2-letter region abbreviation as an exact match.
 */
export interface PlaceAbbrTable {
	id: number
	abbr: string
}

/**
 * `concordances` — external-id cross-references per place (`id → (other_source, other_id)`),
 * e.g. a GeoNames or Overture gers id.
 *
 * Metadata only.
 * Not part of the resolve path.
 */
export interface ConcordancesTable {
	id: number
	other_id: string
	other_source: string
	lastmodified: number
	/**
	 * The dataset the row came from, one of `ROW_SOURCES` in `schema/unified.ts`.
	 *
	 * Databases built before the column existed have no such column.
	 */
	source?: string
}

/**
 * The full schema we hand to `Kysely<WOFDatabase>` / `new DatabaseClient<WOFDatabase>(...)`.
 *
 * Tables not listed here will fail type-checked queries, by design.
 * The reader ({@link WOFSQLitePlaceLookup}) already consumes this.
 *
 * The build and augment writers adopt it so a column rename is a compile error on both sides.
 */
export interface WOFDatabase {
	meta: KeyValueMetaTable
	place_search: PlaceSearchTable
	spr: SprTable
	names: NamesTable
	geojson: GeojsonTable
	ancestors: AncestorsTable
	place_population: PlacePopulationTable
	place_abbr: PlaceAbbrTable
	concordances: ConcordancesTable
}
