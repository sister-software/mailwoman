// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { type Kysely, sql } from "kysely"

import { addressPostcodeKey } from "#address/keys/postcode"
import { canonicalStreetKey } from "#labels/street/canonical"
import {
	type NameKey,
	type RouteKey,
	type StreetKey,
	streetKeyRulesOf,
	type StreetLocale,
} from "#labels/street/normalize"

/**
 * One rooftop address point; `(street_norm, number)` within a `postcode`
 * or `locality_norm` scope is the lookup.
 */
export interface AddressPointTable {
	/**
	 * Shared {@link normalizeStreetForKey} of the street — the build/query-consistent probe key.
	 */
	street_norm: StreetKey
	/**
	 * `canonicalizeRouteKey(street_norm)` — the route-fold key, branded
	 * so it cannot be interchanged with `street_norm`.
	 */
	street_key: RouteKey
	/**
	 * House number, normalized lower-case (kept text — "123-A", "12 1/2" must survive).
	 */
	number: string
	unit: string | null
	postcode: string | null
	/**
	 * Shared {@link normalizeLocalityForKey} of the locality — the fallback scope.
	 */
	locality_norm: NameKey | null

	street_raw: string
	lat: number
	lon: number
	/**
	 * Provenance: the dataset this point came from (e.g. `overture:us`, `openaddresses`).
	 */
	source: string

	release: string
	/**
	 * The source register's stable administrative key for the point's commune or municipality —
	 * BAN's `code_insee`; the coverage basis is computed per this key.
	 */
	admin_code: string | null
	/**
	 * The register's own certification flag for the point
	 * (BAN `certification_commune`: 1 certified, 0 not), never inferred from a share.
	 */
	certified: number | null
	/**
	 * Publisher canonical record identifier (for example an Ordnance Survey `UPRN` or customer record ID),
	 * present on address-point tables built with external ID columns.
	 */
	source_record_id?: string | null
	/**
	 * JSON-encoded map of structured publisher external identifiers
	 * (for example `{"uprn":"...","usrn":"...","toid":"..."}`), present on address-point
	 * tables built with external ID columns.
	 */
	external_ids?: string | null
}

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
 * The address-point database schema for `new DatabaseClient<AddressPointDatabase>(...)`.
 */
export interface AddressPointDatabase {
	address_point: AddressPointTable
	street_scope_index?: StreetScopeIndexTable
}

/**
 * The subset of a Kysely handle the DDL touches, narrowed to `schema`
 * because Kysely is invariant in its schema parameter.
 */
export type AddressPointSchemaHandle = Pick<Kysely<AddressPointDatabase>, "schema">

/**
 * The subset of a `DatabaseClient` needed to create and populate `street_scope_index`.
 */
export type StreetScopeIndexHandle = Pick<DatabaseClient<AddressPointDatabase>, "schema" | "exec" | "prepare">

/**
 * Default number of rows written per transaction when streaming into `street_scope_index`.
 *
 * Keeps WAL growth bounded on 50M–100M+ row builds while amortizing commit overhead.
 */
const DEFAULT_SCOPE_INDEX_BATCH_SIZE = 100_000

/**
 * The `address_point` columns in insert order, from which the builder derives its positional placeholders.
 */
export const ADDRESS_POINT_COLUMNS = [
	"street_norm",
	"street_key",
	"number",
	"unit",
	"postcode",
	"locality_norm",
	"street_raw",
	"lat",
	"lon",
	"source",
	"release",
	"admin_code",
	"certified",
] as const

/**
 * Create the `address_point` table — called before the streaming bulk load.
 */
export async function createAddressPointTable(db: AddressPointSchemaHandle): Promise<void> {
	await db.schema
		.createTable("address_point")
		.addColumn("street_norm", "text", (c) => c.notNull())

		.addColumn("street_key", "text", (c) => c.notNull())
		.addColumn("number", "text", (c) => c.notNull())
		.addColumn("unit", "text")
		.addColumn("postcode", "text")
		.addColumn("locality_norm", "text")
		.addColumn("street_raw", "text", (c) => c.notNull())
		.addColumn("lat", "real", (c) => c.notNull())
		.addColumn("lon", "real", (c) => c.notNull())
		.addColumn("source", "text", (c) => c.notNull())
		.addColumn("release", "text", (c) => c.notNull())
		.addColumn("admin_code", "text")
		.addColumn("certified", "integer")
		.execute()
}

/**
 * Create the three probe indexes the reader relies on (postcode-scope, locality-scope, route-key).
 */
export async function createAddressPointIndexes(db: AddressPointSchemaHandle): Promise<void> {
	await db.schema
		.createIndex("idx_ap_postcode")
		.on("address_point")
		.columns(["postcode", "street_norm", "number"])
		.execute()

	await db.schema
		.createIndex("idx_ap_locality")
		.on("address_point")
		.columns(["locality_norm", "street_norm", "number"])
		.execute()

	await db.schema.createIndex("idx_ap_streetkey").on("address_point").columns(["postcode", "street_key"]).execute()
	// Street-first index for the bbox scope: some OSM points have no postcode or locality,
	// so the reader scopes a `(street_norm, number)` probe by the resolved locality's bbox.
	await db.schema.createIndex("idx_ap_street").on("address_point").columns(["street_norm", "number"]).execute()
}

/**
 * Creates the empty `street_scope_index` `WITHOUT ROWID` table.
 */
export async function createStreetScopeIndexTable(db: AddressPointSchemaHandle): Promise<void> {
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

/**
 * Streams distinct scope rows from one query into `street_scope_index` in batched transactions.
 *
 * A single `db.exec()` call with JS SQLite user-defined functions retains V8 handles
 * across millions of invocations and exhausts an 8 GiB heap on 50M–100M+ row builds.
 * The `StatementSync.iterate()` cursor returns control to V8 on every row
 * so temporary keys are collected between batches.
 */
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
 * Creates and populates `street_scope_index` from a table holding `postcode`,
 * `street_raw`, `street_norm`, and `localityColumn`.
 *
 * Postcode scopes are normalized with {@link addressPostcodeKey} so spaced
 * and compact postcodes share one scope key in the index.
 */
export async function populateStreetScopeIndex(
	db: StreetScopeIndexHandle,
	streetLocale: StreetLocale,
	options: {
		sourceTable: "address_point" | "street_centroid"
		localityColumn: "locality_norm" | "locality_base"
		country?: string
		batchSize?: number
	}
): Promise<void> {
	const batchSize = options.batchSize ?? DEFAULT_SCOPE_INDEX_BATCH_SIZE

	if (!Number.isInteger(batchSize) || batchSize < 1) {
		throw new RangeError(`populateStreetScopeIndex: batchSize must be a positive integer, got ${batchSize}`)
	}

	await createStreetScopeIndexTable(db)

	const rules = streetKeyRulesOf(streetLocale)
	const { sourceTable, localityColumn, country } = options

	streamScopeRows({
		db,
		selectSQL: `
			SELECT DISTINCT postcode AS scope_raw, street_raw, street_norm
			FROM ${sourceTable}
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
			SELECT DISTINCT ${localityColumn} AS scope_raw, street_raw, street_norm
			FROM ${sourceTable}
			WHERE ${localityColumn} IS NOT NULL AND ${localityColumn} != ''
		`,
		scopeKind: "locality",
		streetLocale,
		batchSize,
		formatScope: (raw) => (typeof raw === "string" ? raw : ""),
	})
}

/**
 * Creates and populates `street_scope_index` from distinct `(postcode, street_raw, street_norm)`
 * and `(locality_norm, street_raw, street_norm)` tuples in `address_point`.
 */
export async function createStreetScopeIndex(
	db: StreetScopeIndexHandle,
	streetLocale: StreetLocale,
	options?: { country?: string; batchSize?: number }
): Promise<void> {
	await populateStreetScopeIndex(db, streetLocale, {
		sourceTable: "address_point",
		localityColumn: "locality_norm",
		...options,
	})
}
