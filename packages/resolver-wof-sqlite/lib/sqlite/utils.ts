// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Shared helpers for the SQLite-backed lookups.
 */

import { allRows, getRow } from "@mailwoman/platform-node/utils/sqlite-rows"
import type { DatabaseClient, SQLInputValue } from "@mailwoman/sqlite/client"
import { hasColumn as columnExists, tableExists } from "@mailwoman/sqlite/introspection"

/**
 * A prepared single-row query whose parameter tuple stays visible to TypeScript.
 *
 * `StatementSync` accepts any `SQLInputValue[]`, which would erase tagged key types at the call site.
 */
export type PreparedGet<Parameters extends SQLInputValue[], Row> = (...parameters: Parameters) => Row | null

/**
 * Prepares a single-row query with a typed parameter tuple.
 */
export function prepareGet<Parameters extends SQLInputValue[], Row, DB>(
	db: DatabaseClient<DB>,
	sql: string
): PreparedGet<Parameters, Row> {
	const statement = db.prepare(sql)

	return (...parameters) => getRow<Row>(statement, ...parameters)
}

/**
 * The multi-row counterpart to {@link PreparedGet}.
 */
export type PreparedAll<Parameters extends SQLInputValue[], Row> = (...parameters: Parameters) => Row[]

/**
 * Prepares a multi-row query with a typed parameter tuple.
 */
export function prepareAll<Parameters extends SQLInputValue[], Row, DB>(
	db: DatabaseClient<DB>,
	sql: string
): PreparedAll<Parameters, Row> {
	const statement = db.prepare(sql)

	return (...parameters) => allRows<Row>(statement, ...parameters)
}

/**
 * Returns true when `name` is a table in the open database.
 * Returns false when the check itself fails.
 *
 * The street-level lookups call it so that an empty extract, such as an interrupted build
 * or a zero-byte file, makes every lookup miss instead of throwing `no such table`.
 */
export function hasTable<DB>(db: DatabaseClient<DB>, name: string): boolean {
	try {
		return tableExists(db, name)
	} catch {
		return false
	}
}

/**
 * Returns true when `table` exists in the open database and has `column`.
 *
 * An artifact built before a column was added is still valid, so readers call this once
 * at construction and leave the column out of their queries when it is missing.
 * Avoid calling it per query, because it runs a pragma.
 *
 * The pragma doesn't accept bound parameters, so `table` is interpolated into the SQL.
 * Pass only constants.
 */
export function hasColumn<DB>(db: DatabaseClient<DB>, table: string, column: string): boolean {
	try {
		return columnExists(db, table, column)
	} catch {
		return false
	}
}

/**
 * Reads `layer_manifest.source_snapshot_date` once at open time, returning `null`
 * when the database lacks `layer_manifest`, lacks the column, or leaves it unset.
 */
export function layerSnapshotDate<DB>(db: DatabaseClient<DB>): string | null {
	if (!hasTable(db, "layer_manifest") || !hasColumn(db, "layer_manifest", "source_snapshot_date")) {
		return null
	}

	const row = db.prepare("SELECT source_snapshot_date FROM layer_manifest LIMIT 1").get() as
		| { source_snapshot_date?: unknown }
		| undefined

	return typeof row?.source_snapshot_date === "string" && row.source_snapshot_date.trim().length
		? row.source_snapshot_date.trim()
		: null
}

/**
 * Reads `source`, `release` (falling back to `source_snapshot_date`, then `source_vintage`),
 * and `source_snapshot_date` from `layer_manifest` once at open time.
 */
export function readArtifactMeta<DB>(
	db: DatabaseClient<DB>,
	defaults?: { readonly source?: string; readonly release?: string }
): { source: string; release: string; sourceSnapshotDate: string | null } {
	const fallbackSource = defaults?.source ?? ""
	const fallbackRelease = defaults?.release ?? ""

	if (!hasTable(db, "layer_manifest")) {
		return { source: fallbackSource, release: fallbackRelease, sourceSnapshotDate: null }
	}

	const row = db.prepare("SELECT * FROM layer_manifest LIMIT 1").get() as
		| {
				source?: string | null
				version?: string | null
				source_snapshot_date?: string | null
				source_vintage?: string | null
		  }
		| undefined

	const source = typeof row?.source === "string" && row.source.trim().length ? row.source.trim() : fallbackSource

	const sourceSnapshotDate =
		typeof row?.source_snapshot_date === "string" && row.source_snapshot_date.trim().length
			? row.source_snapshot_date.trim()
			: null

	const release =
		typeof row?.version === "string" && row.version.trim().length
			? row.version.trim()
			: sourceSnapshotDate != null
				? sourceSnapshotDate
				: typeof row?.source_vintage === "string" && row.source_vintage.trim().length
					? row.source_vintage.trim()
					: fallbackRelease

	return { source, release, sourceSnapshotDate }
}
