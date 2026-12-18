// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy-loaded search modal and SQLite runtime host.
 *
 * Keeps the modal component and SQLite worker bindings out of the navbar's initial bundle.
 * Pages load this chunk only when a reader opens search.
 */

import "@mailwoman/react/styles.css"
import { useHistory } from "@docusaurus/router"
import useBaseUrl from "@docusaurus/useBaseUrl"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { SearchModal } from "@mailwoman/react/search/SearchModal"
import type { SearchResponse } from "@mailwoman/react/search/types"
import { openWholeDatabase, type RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { useCallback, useEffect, useRef } from "react"

import { SEARCH_INDEX_PATH, SQLITE_RUNTIME_PATH } from "../search/constants.ts"
import { search } from "../search/search.ts"

/**
 * Recent queries are kept per viewer under this `localStorage` key prefix.
 */
const RECENT_KEY = "mailwoman.docs-search.recent"

export interface SearchModalHostProps {
	open: boolean
	onClose: () => void
}

export default function SearchModalHost({ open, onClose }: SearchModalHostProps) {
	const history = useHistory()

	const {
		i18n: { currentLocale, defaultLocale },
	} = useDocusaurusContext()

	const indexURL = useBaseUrl(SEARCH_INDEX_PATH)
	const recentKey = currentLocale === defaultLocale ? RECENT_KEY : `${RECENT_KEY}.${currentLocale}`
	const database = useRef<Promise<RangeDatabase> | null>(null)

	const openDatabase = useCallback((): Promise<RangeDatabase> => {
		// A failed open clears the memo so the next open retries.
		database.current ??= openWholeDatabase(indexURL, SQLITE_RUNTIME_PATH).catch((error: unknown) => {
			database.current = null
			throw error
		})

		return database.current
	}, [indexURL])

	// The index download starts when the modal opens, so the first query need not wait for all of it.
	useEffect(() => {
		if (open) {
			openDatabase().catch(() => {})
		}
	}, [open, openDatabase])

	const runSearch = useCallback(
		async (q: string, signal: AbortSignal): Promise<SearchResponse> => {
			const db = await openDatabase()

			if (signal.aborted) throw new DOMException("aborted", "AbortError")

			return search(db, q)
		},
		[openDatabase]
	)

	return (
		<SearchModal
			open={open}
			onClose={onClose}
			onNavigate={(href) => history.push(href)}
			search={runSearch}
			recentKey={recentKey}
		/>
	)
}
