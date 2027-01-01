// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure URL parser selecting which Earth scene and Look Dev panels mount in `<MapControlStack>`.
 */

import { isLookDevMode } from "#routes"

/**
 * Identifiers for Earth's composable scene and Look Dev side-sheet panels.
 */
export type EarthPanelID = "temporal" | "atmosphere" | "buildings" | "foliage" | "landmarks" | "transitions"

const KNOWN_PANEL_IDS: ReadonlySet<string> = new Set<EarthPanelID>([
	"temporal",
	"atmosphere",
	"buildings",
	"foliage",
	"landmarks",
	"transitions",
])

const DEFAULT_EARTH_PANEL_IDS: readonly EarthPanelID[] = ["temporal", "atmosphere"]

const LOOKDEV_EARTH_PANEL_IDS: readonly EarthPanelID[] = [
	"temporal",
	"atmosphere",
	"buildings",
	"foliage",
	"landmarks",
	"transitions",
]

/**
 * Resolves the ordered list of Earth scene panels from a URL search string.
 *
 * Explicit `?panels=temporal,buildings` selects that subset (`?panels=none` mounts none).
 * Without `?panels=`, `?lookdev=1` selects all five panels and defaults select two.
 */
export function resolveEarthPanelIDs(search: string): readonly EarthPanelID[] {
	const params = new URLSearchParams(search)
	const explicit = params.get("panels")

	if (explicit !== null) {
		const trimmed = explicit.trim().toLowerCase()

		if (trimmed === "" || trimmed === "none") return []

		const seen = new Set<EarthPanelID>()
		const out: EarthPanelID[] = []

		for (const raw of trimmed.split(",")) {
			const token = raw.trim()

			if (!KNOWN_PANEL_IDS.has(token)) continue

			const id = token as EarthPanelID

			if (seen.has(id)) continue

			seen.add(id)
			out.push(id)
		}

		return out
	}

	return isLookDevMode(search) ? LOOKDEV_EARTH_PANEL_IDS : DEFAULT_EARTH_PANEL_IDS
}
