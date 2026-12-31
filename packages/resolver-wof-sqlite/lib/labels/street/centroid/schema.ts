// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Schema for the street-centroid extract.
 *   It groups address-point rows by street.
 */

import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { type Kysely, sql } from "kysely"

import { addressPostcodeKey } from "#address/keys/postcode"
import { canonicalStreetKey } from "#labels/street/canonical"
import { type NameKey, type StreetKey, streetKeyRulesOf, type StreetLocale } from "#labels/street/normalize"

/**
 * Compact `WITHOUT ROWID` scope-to-street index for `canonical-alias` and scoped `fuzzy-edit1` lookup.
 *
 * Clustered on `(scope_kind, scope, street_canon, street_norm)` so a canonical alias probe is
 * one B-tree seek and a scoped 1-edit scan reads contiguous pages for one postcode or locality.
 */
export interface StreetScopeIndexTable {
	scope_kind: "postcode" | "locality"
	scope: string
	street_canon: string
	street_norm: StreetKey
}

/**
 * The subset of a `DatabaseClient` needed to create and populate `street_scope_index`.
 */
export type StreetScopeIndexHandle = Pick<DatabaseClient<StreetCentroidDatabase>, "schema" | "exec" | "prepare">

const DEFAULT_SCOPE_INDEX_BATCH_SIZE = 100_000

/**
 * One row per street, postcode and commune.
 *
 * The tuple `(street_norm, postcode, locality_base)` is unique.
 * The reader combines rows by `SUM(lat * point_count) / SUM(point_count)` to get a
 * street's centroid across every postcode and arrondissement it spans.
 *
 * It converts the bounding-box diagonal from the `min_*` and `max_*` columns into `uncertainty_m`.
 */
export interface StreetCentroidTable {
	/**
	 * The street key from `normalizeStreetForKeyLocale`, which both the builder and the reader use.
	 */
	street_norm: StreetKey
	/**
	 * The postcode of this group, or null when the source row has none.
	 */
	postcode: string | null
	/**
	 * The commune key with any arrondissement removed.
	 *
	 * BAN stores Paris, Lyon and Marseille per arrondissement, but a query can give only the base commune.
	 * The reader uses this column when the query has no postcode.
	 */
	locality_base: NameKey
	/**
	 * The mean latitude of the group's member address points.
	 */
	lat: number
	/**
	 * The mean longitude of the group's member address points.
	 */
	lon: number
	min_lat: number
	max_lat: number
	min_lon: number
	max_lon: number
	/**
	 * The number of member address points.
	 * This value weights the cross-row centroid.
	 */
	point_count: number
	/**
	 * One street name as it appeared in the source, kept for display and debugging.
	 */
	street_raw: string
	/**
	 * The source register, such as `ban:fr`.
	 */
	source: string
	/**
	 * The data release that the member points came from.
	 */
	release: string
	/**
	 * The value of `foldStreetSurface(street_raw)`, used by {@link StreetLocalityEvidence}
	 * to check that a street name exists.
	 *
	 * The name-evidence rerank folds the model's street text with the same function, so this
	 * column must use `foldStreetSurface` and must not follow the `street_norm` normalizer.
	 * The type is a plain string because `foldStreetSurface` differs from the
	 * {@link NameKey} fold that other `name_key` columns use.
	 *
	 * A `NameKey` type would allow a probe with the wrong fold.
	 */
	name_key: string
}

/**
 * The street-centroid database schema for `new DatabaseClient<StreetCentroidDatabase>(...)`.
 */
export interface StreetCentroidDatabase {
	street_centroid: StreetCentroidTable
	street_scope_index?: StreetScopeIndexTable
}

/**
 * The `street_centroid` columns in insert order.
 *
 * The builder derives the placeholders of its positional insert from this list.
 */
export const STREET_CENTROID_COLUMNS = [
	"street_norm",
	"postcode",
	"locality_base",
	"lat",
	"lon",
	"min_lat",
	"max_lat",
	"min_lon",
	"max_lon",
	"point_count",
	"street_raw",
	"source",
	"release",
	"name_key",
] as const

/**
 * Creates the `street_centroid` table before the bulk load.
 */
export async function createStreetCentroidTable(db: Kysely<StreetCentroidDatabase>): Promise<void> {
	await db.schema
		.createTable("street_centroid")
		.addColumn("street_norm", "text", (c) => c.notNull())
		.addColumn("postcode", "text")
		.addColumn("locality_base", "text", (c) => c.notNull())
		.addColumn("lat", "real", (c) => c.notNull())
		.addColumn("lon", "real", (c) => c.notNull())
		.addColumn("min_lat", "real", (c) => c.notNull())
		.addColumn("max_lat", "real", (c) => c.notNull())
		.addColumn("min_lon", "real", (c) => c.notNull())
		.addColumn("max_lon", "real", (c) => c.notNull())
		.addColumn("point_count", "integer", (c) => c.notNull())
		.addColumn("street_raw", "text", (c) => c.notNull())
		.addColumn("source", "text", (c) => c.notNull())
		.addColumn("release", "text", (c) => c.notNull())
		.addColumn("name_key", "text", (c) => c.notNull())
		.execute()
}

/**
 * Creates the postcode and locality indexes that the reader probes, plus `idx_sc_name`.
 *
 * The `idx_sc_name` index serves the unscoped `name_key = ?` lookup.
 * Without it, SQLite would skip-scan `idx_sc_postcode`.
 */
export async function createStreetCentroidIndexes(db: Kysely<StreetCentroidDatabase>): Promise<void> {
	await db.schema.createIndex("idx_sc_postcode").on("street_centroid").columns(["postcode", "street_norm"]).execute()

	await db.schema
		.createIndex("idx_sc_locality")
		.on("street_centroid")
		.columns(["locality_base", "street_norm"])
		.execute()

	await db.schema.createIndex("idx_sc_name").on("street_centroid").columns(["name_key"]).execute()
}

/**
 * Creates the empty `street_scope_index` `WITHOUT ROWID` table.
 */
export async function createStreetScopeIndexTable(db: Pick<Kysely<StreetCentroidDatabase>, "schema">): Promise<void> {
	await db.schema
		.createTable("street_scope_index")
		.addColumn("scope_kind", "text", (c) => c.notNull())
		.addColumn("scope", "text", (c) => c.notNull())
		.addColumn("street_canon", "text", (c) => c.notNull())
		.addColumn("street_norm", "text", (c) => c.notNull())
		.addPrimaryKeyConstraint("street_scope_index_pk", ["scope_kind", "scope", "street_canon", "street_norm"])
		.modifyEnd(sql`without rowid`)
		.execute()
}

function streamScopeRows(params: {
	db: StreetScopeIndexHandle
	selectSQL: string
	scopeKind: "postcode" | "locality"
	streetLocale: StreetLocale
	batchSize: number
	formatScope: (raw: unknown) => string
}): void {
	const { db, selectSQL, scopeKind, streetLocale, batchSize, formatScope } = params
	const select = db.prepare(selectSQL)

	const insert = db.prepare(
		"INSERT OR IGNORE INTO street_scope_index (scope_kind, scope, street_canon, street_norm) VALUES (?, ?, ?, ?)"
	)

	let inTransaction = false
	let inBatch = 0

	try {
		db.exec("BEGIN")
		inTransaction = true

		for (const row of select.iterate()) {
			const scope = formatScope(row["scope_raw"])

			if (!scope) continue

			const streetRaw = typeof row["street_raw"] === "string" ? row["street_raw"] : ""

			if (!streetRaw) continue

			const canon = canonicalStreetKey(streetRaw, streetLocale).key

			if (!canon) continue

			const streetNorm = typeof row["street_norm"] === "string" ? row["street_norm"] : ""

			if (!streetNorm) continue

			insert.run(scopeKind, scope, canon, streetNorm)

			inBatch++

			if (inBatch >= batchSize) {
				db.exec("COMMIT")
				inTransaction = false
				db.exec("BEGIN")
				inTransaction = true
				inBatch = 0
			}
		}

		db.exec("COMMIT")
		inTransaction = false
	} catch (error) {
		if (inTransaction) {
			db.exec("ROLLBACK")
		}

		throw error
	}
}

/**
 * Creates and populates `street_scope_index` from `street_centroid`, keying postcode
 * scopes with `addressPostcodeKey` and locality scopes from `locality_base`.
 */
export async function createStreetCentroidScopeIndex(
	db: StreetScopeIndexHandle,
	streetLocale: StreetLocale,
	options?: { country?: string; batchSize?: number }
): Promise<void> {
	const batchSize = options?.batchSize ?? DEFAULT_SCOPE_INDEX_BATCH_SIZE

	if (!Number.isInteger(batchSize) || batchSize < 1) {
		throw new RangeError(`createStreetCentroidScopeIndex: batchSize must be a positive integer, got ${batchSize}`)
	}

	await createStreetScopeIndexTable(db)

	const rules = streetKeyRulesOf(streetLocale)
	const country = options?.country

	streamScopeRows({
		db,
		selectSQL: `
			SELECT DISTINCT postcode AS scope_raw, street_raw, street_norm
			FROM street_centroid
			WHERE postcode IS NOT NULL AND postcode != ''
		`,
		scopeKind: "postcode",
		streetLocale,
		batchSize,
		formatScope: (raw) => {
			if (typeof raw !== "string") return ""

			return (country ? addressPostcodeKey(country, raw) : rules.postcodeKey(raw)) ?? ""
		},
	})

	streamScopeRows({
		db,
		selectSQL: `
			SELECT DISTINCT locality_base AS scope_raw, street_raw, street_norm
			FROM street_centroid
			WHERE locality_base IS NOT NULL AND locality_base != ''
		`,
		scopeKind: "locality",
		streetLocale,
		batchSize,
		formatScope: (raw) => (typeof raw === "string" ? raw : ""),
	})
}
