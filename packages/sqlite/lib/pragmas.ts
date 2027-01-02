// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared SQLite PRAGMA presets for bulk artifact builds and WAL writers,
 * plus safe double-quoted SQL identifier escaping.
 */

/**
 * Minimal synchronous SQLite handle accepted by the PRAGMA helpers.
 */
export interface SQLiteExecHandle {
	exec(sql: string): unknown
}

/**
 * Optional tuning parameters for {@link applyBulkWritePragmas}.
 */
export interface BulkWritePragmaOptions {
	/**
	 * Database page size in bytes. Must run before creating tables.
	 */
	pageSize?: number
	/**
	 * Page cache size in SQLite syntax (negative values are KiB, e.g. `-2_000_000`).
	 */
	cacheSize?: number
	/**
	 * When true, sets `temp_store = MEMORY`.
	 */
	memoryTempStore?: boolean
}

/**
 * Optional tuning parameters for {@link applyWALPragmas}.
 */
export interface WALPragmaOptions {
	/**
	 * Durability mode paired with WAL. Defaults to `"NORMAL"`.
	 */
	synchronous?: "OFF" | "NORMAL" | "FULL"
	/**
	 * Database page size in bytes. Must run before creating tables.
	 */
	pageSize?: number
	/**
	 * Busy timeout in milliseconds.
	 */
	busyTimeoutMs?: number
	/**
	 * Page cache size in SQLite syntax (negative values are KiB, e.g. `-200_000`).
	 */
	cacheSize?: number
	/**
	 * When true, sets `temp_store = MEMORY`.
	 */
	memoryTempStore?: boolean
}

/**
 * Disables journaling and fsync for disposable or atomic-swap bulk artifact builds.
 */
export function applyBulkWritePragmas(db: SQLiteExecHandle, options: BulkWritePragmaOptions = {}): void {
	const statements: string[] = []

	if (options.pageSize !== undefined) {
		statements.push(`PRAGMA page_size = ${options.pageSize}`)
	}

	statements.push("PRAGMA journal_mode = OFF", "PRAGMA synchronous = OFF")

	if (options.memoryTempStore) {
		statements.push("PRAGMA temp_store = MEMORY")
	}

	if (options.cacheSize !== undefined) {
		statements.push(`PRAGMA cache_size = ${options.cacheSize}`)
	}

	db.exec(`${statements.join("; ")};`)
}

/**
 * Enables write-ahead logging for concurrent readers alongside a staging or mutable writer.
 */
export function applyWALPragmas(db: SQLiteExecHandle, options: WALPragmaOptions = {}): void {
	const statements: string[] = []

	if (options.pageSize !== undefined) {
		statements.push(`PRAGMA page_size = ${options.pageSize}`)
	}

	statements.push("PRAGMA journal_mode = WAL", `PRAGMA synchronous = ${options.synchronous ?? "NORMAL"}`)

	if (options.busyTimeoutMs !== undefined) {
		statements.push(`PRAGMA busy_timeout = ${options.busyTimeoutMs}`)
	}

	if (options.memoryTempStore) {
		statements.push("PRAGMA temp_store = MEMORY")
	}

	if (options.cacheSize !== undefined) {
		statements.push(`PRAGMA cache_size = ${options.cacheSize}`)
	}

	db.exec(`${statements.join("; ")};`)
}

/**
 * Quotes a SQLite table, column, or index identifier using doubled double-quotes.
 */
export function quoteSQLIdentifier(name: string): string {
	return `"${name.replaceAll('"', '""')}"`
}
