// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AttributionControl, type Map } from "maplibre-gl"
import { useControl } from "react-map-gl/maplibre"

/**
 * MapLibre attribution control that starts collapsed to the compact info button.
 *
 * Stock `AttributionControl({ compact: true })` expands when source metadata loads.
 * Pre-marking `maplibregl-compact` skips auto-expansion while preserving toggle behavior.
 */
class CollapsedAttributionControl extends AttributionControl {
	override onAdd(map: Map): HTMLElement {
		const container = super.onAdd(map)

		container.classList.add("maplibregl-compact")
		container.classList.remove("maplibregl-compact-show")
		container.removeAttribute("open")

		return container
	}
}

/**
 * React MapLibre control that renders attribution minimized to the compact info icon.
 */
export function CompactAttributionControl(): null {
	useControl(() => new CollapsedAttributionControl({ compact: true }), { position: "bottom-right" })

	return null
}
