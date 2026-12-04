// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<OverlayLayers>` — renders the host-supplied {@link OverlaySpec}s
 *   (coverage "fog of war", race-dots, …) as declarative `<Source>` + `<Layer>`s.
 *
 *   This replaces the demo's imperative `map.addSource` / `map.addLayer` overlay loops
 *   (and their `isStyleLoaded()` / `styledata` guards): the host composes the specs,
 *   the package renders them, react-map-gl owns the add/remove lifecycle.
 *
 *   Each overlay's `visible` flag flips the layers' `visibility` layout property —
 *   the declarative control a layer-toggle control drives in a later phase.
 *   Node-import safety: imports `react-map-gl/maplibre` — reachable only via `@mailwoman/react/map`.
 */

import { Fragment, type ReactNode } from "react"
import { Layer, Source } from "react-map-gl/maplibre"

import type { OverlaySpec } from "#map/types"

export interface OverlayLayersProps {
	/**
	 * The overlays to render, in draw order (first is drawn first / lowest).
	 */
	overlays?: OverlaySpec[]
	/**
	 * The basemap layer every overlay layer is inserted beneath, such as the first
	 * label layer, so labels stay readable over a fill.
	 * Omitted, the layers go on top of the style.
	 */
	beforeID?: string
}

/**
 * Render each visible overlay as one `<Source>` and its `<Layer>`s.
 *
 * Overlays with `visible === false` mount neither `<Source>` nor `<Layer>` so hidden
 * overlays never fetch TileJSON or tiles until the host activates them.
 */
export function OverlayLayers({ overlays, beforeID }: OverlayLayersProps): ReactNode {
	if (!overlays || !overlays.length) return null

	return (
		<>
			{overlays.map((overlay) => {
				if (overlay.visible === false) return null

				return (
					<Fragment key={overlay.id}>
						<Source id={overlay.id} {...overlay.source} />
						{overlay.layers.map((layer) => (
							<Layer
								key={layer.id}
								{...layer}
								{...(beforeID ? { beforeId: beforeID } : {})}
								layout={{ visibility: "visible", ...layer.layout }}
							/>
						))}
					</Fragment>
				)
			})}
		</>
	)
}
