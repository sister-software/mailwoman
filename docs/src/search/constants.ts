// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The file name of the gzip SQLite index the docs build writes at the site root.
 */
export const SEARCH_INDEX_FILENAME = "search-index.db.gz"
/**
 * The URL path at which the browser fetches the local fallback search index.
 */
export const SEARCH_INDEX_PATH = `/${SEARCH_INDEX_FILENAME}`
/**
 * Where the `runtime-assets` plugin stages the sqlite-wasm worker and runtime.
 */
export const SQLITE_RUNTIME_PATH = "/mailwoman/sqlite/"
/**
 * Public origin of the hosted knowledge-base search Worker (`mailwoman-kb`).
 */
export const KB_WORKER_ORIGIN = "https://kb.mailwoman.post"
/**
 * Search endpoint path on the hosted knowledge-base Worker.
 */
export const KB_SEARCH_PATH = "/v1/search"
