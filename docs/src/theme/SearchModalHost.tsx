// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy-loaded search modal host.
 *
 * Queries the hosted knowledge-base Worker (`kb.mailwoman.post`) on production origins
 * so visitors do not download the full SQLite index on modal open.
 * Automatically falls back to the local in-browser SQLite index when running on localhost,
 * when `?search=local` is set, or when the remote Worker is unavailable.
 */

import "@mailwoman/react/styles.css"
import { useHistory } from "@docusaurus/router"
import useBaseUrl from "@docusaurus/useBaseUrl"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { searchKnowledgeBase } from "@mailwoman/kb-worker/search"
import { SearchModal } from "@mailwoman/react/search/SearchModal"
import type { SearchResponse } from "@mailwoman/react/search/types"
import { openWholeDatabase, type RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { useCallback, useEffect, useRef } from "react"

import { KB_SEARCH_PATH, KB_WORKER_ORIGIN, SEARCH_INDEX_PATH, SQLITE_RUNTIME_PATH } from "../search/constants.ts"

/**
 * Recent queries are kept per viewer under this `localStorage` key prefix.
 */
const RECENT_KEY = "mailwoman.docs-search.recent"

export interface SearchModalHostProps {
	open: boolean
	onClose: () => void
}

function shouldUseRemoteWorker(): boolean {
	if (globalThis.location === undefined) return false

	const override = new URLSearchParams(globalThis.location.search).get("search")

	if (override === "local") return false

	if (override === "remote") return true

	const host = globalThis.location.hostname

	return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]"
}

export default function SearchModalHost({ open, onClose }: SearchModalHostProps) {
	const history = useHistory()

	const {
		i18n: { currentLocale, defaultLocale },
	} = useDocusaurusContext()

	const indexURL = useBaseUrl(SEARCH_INDEX_PATH)
	const recentKey = currentLocale === defaultLocale ? RECENT_KEY : `${RECENT_KEY}.${currentLocale}`
	const database = useRef<Promise<RangeDatabase> | null>(null)
	const remotePreferred = shouldUseRemoteWorker()

	const openDatabase = useCallback((): Promise<RangeDatabase> => {
		// A failed open clears the memo so the next open retries.
		database.current ??= openWholeDatabase(indexURL, SQLITE_RUNTIME_PATH).catch((error: unknown) => {
			database.current = null
			throw error
		})

		return database.current
	}, [indexURL])

	// Preload the local SQLite archive only when local mode is active.
	useEffect(() => {
		if (open && !remotePreferred) {
			openDatabase().catch(() => {})
		}
	}, [open, openDatabase, remotePreferred])

	const runLocalSearch = useCallback(
		async (q: string, signal: AbortSignal): Promise<SearchResponse> => {
			const db = await openDatabase()

			if (signal.aborted) throw new DOMException("aborted", "AbortError")

			return searchKnowledgeBase(db, q)
		},
		[openDatabase]
	)

	const runSearch = useCallback(
		async (q: string, signal: AbortSignal): Promise<SearchResponse> => {
			if (!remotePreferred) {
				return runLocalSearch(q, signal)
			}

			const url = new URL(KB_SEARCH_PATH, KB_WORKER_ORIGIN)

			url.searchParams.set("q", q)
			url.searchParams.set("locale", currentLocale)

			try {
				const response = await fetch(url.toString(), {
					signal,
					headers: { Accept: "application/json" },
				})

				if (!response.ok) {
					return await runLocalSearch(q, signal)
				}

				return (await response.json()) as SearchResponse
			} catch (error) {
				if (signal.aborted) throw error

				return runLocalSearch(q, signal)
			}
		},
		[currentLocale, remotePreferred, runLocalSearch]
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
