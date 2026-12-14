// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { useEffect, useState } from "react"

/**
 * Tracks a CSS media query on the client, defaulting to `false` during server rendering.
 */
export function useMediaQuery(mediaQuery: string): boolean {
	const [matches, setMatches] = useState(false)

	useEffect(() => {
		const query = globalThis.matchMedia?.(mediaQuery)

		if (!query) {
			return
		}

		const update = () => setMatches(query.matches)

		update()
		query.addEventListener("change", update)

		return () => query.removeEventListener("change", update)
	}, [mediaQuery])

	return matches
}
