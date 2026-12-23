// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The read-only query interface the knowledge-base search engine needs.
 *
 * Cloudflare Workers pass an R2 `wa-sqlite` reader, browsers pass `RangeDatabase`,
 * and Node tests pass an adapter over `DatabaseClient`.
 */

export type SQLValue = string | number | Uint8Array | null

/**
 * Minimal parameterized `SELECT` runner shared across Node, Workers, and browsers.
 */
export interface SearchDatabase {
	query<Row = Record<string, SQLValue>>(sql: string, parameters?: readonly SQLValue[]): Promise<Row[]>
}
