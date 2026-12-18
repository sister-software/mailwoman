// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The navbar search control. It opens the search modal on a click, on Ctrl+K or Cmd+K, and on `/`
 *   pressed outside a text field. The modal component and SQLite worker bindings load on first open
 *   and stay mounted for the page's lifetime so the opened index stays warm.
 */

import Translate from "@docusaurus/Translate"
import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from "react"

const SearchModalHost = lazy(() => import("#theme/SearchModalHost"))

function isEditable(target: EventTarget | null): boolean {
	return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
}

export default function SearchBar() {
	const [open, setOpen] = useState(false)
	const [mounted, setMounted] = useState(false)

	const openSearch = useCallback(() => {
		setMounted(true)
		setOpen(true)
	}, [])

	// The server render shows the Control key.
	// The browser snapshot reads the platform after hydration.
	const modifier = useSyncExternalStore(
		() => () => {},
		() => (/Mac|iPhone|iPad/.test(globalThis.navigator.platform) ? "⌘" : "Ctrl"),
		() => "Ctrl"
	)

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			const shortcut =
				(event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) ||
				(event.key === "/" && !isEditable(event.target))

			if (!shortcut) return

			event.preventDefault()
			openSearch()
		}

		globalThis.addEventListener("keydown", onKeyDown)

		return () => globalThis.removeEventListener("keydown", onKeyDown)
	}, [openSearch])

	return (
		<>
			<button
				type="button"
				className="navbar__search-button"
				aria-keyshortcuts="Control+K Meta+K /"
				onClick={openSearch}
			>
				<svg className="navbar__search-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
					<circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
					<path d="M13 13l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
				</svg>
				<span className="navbar__search-label">
					<Translate id="theme.SearchBar.label">Search</Translate>
				</span>
				<kbd className="navbar__search-keys" aria-hidden="true">
					{modifier} K
				</kbd>
			</button>
			{mounted ? (
				<Suspense fallback={null}>
					<SearchModalHost open={open} onClose={() => setOpen(false)} />
				</Suspense>
			) : null}
		</>
	)
}
