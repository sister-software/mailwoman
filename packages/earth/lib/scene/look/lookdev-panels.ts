// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy chunk 2 for Look Dev sessions (`?lookdev=1` or `?panels=buildings|foliage|transitions`):
 * Buildings, Foliage (with browser `.glb` normalization), and Transitions headless panel bodies.
 */

import "@mailwoman/maplibre-scene-controls/styles.css"
import { mountBuildingsPanel } from "@mailwoman/maplibre-scene-controls/buildings-control"
import { mountFoliagePanel } from "@mailwoman/maplibre-scene-controls/foliage-control"
import { mountTransitionsPanel } from "@mailwoman/maplibre-scene-controls/transitions-control"
import type { MapPanelProps } from "@mailwoman/react/map"
import { createElement, type ReactNode, useCallback } from "react"

import { ARCHETYPE_NATURAL_ASPECT, TREE_FOLIAGE_PALETTE_HEX, TREE_FOLIAGE_SWATCH_LABELS } from "../trees/archetypes.ts"
import {
	expandFoliageModelToGeometry,
	FOLIAGE_ARCHETYPE_SLUGS,
	type FoliageArchetypeID,
} from "../trees/foliage-pack.ts"
import { normalizeFoliageGLB } from "../trees/glb-normalize.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./bridge.tsx"
import { ImperativePanelHost } from "./ImperativePanelHost.tsx"

const FOLIAGE_ARCHETYPES = FOLIAGE_ARCHETYPE_SLUGS.map((slug, id) => ({
	id,
	slug,
	naturalAspect: ARCHETYPE_NATURAL_ASPECT[id as FoliageArchetypeID] ?? 0.75,
}))

/**
 * Buildings Look Dev panel body mounted inside `<MapSheet>`.
 */
export function BuildingsPanelBody(_props: MapPanelProps): ReactNode {
	const store = useSceneLookStore()
	const mount = useCallback(() => mountBuildingsPanel({ store }), [store])

	return createElement(ImperativePanelHost, { mount })
}

/**
 * Foliage Look Dev panel body with palette tuning, 24-tree lineup, and `.glb` hot-swap.
 */
export function FoliagePanelBody({ map }: MapPanelProps): ReactNode {
	const store = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()

	const mount = useCallback(
		() =>
			mountFoliagePanel({
				store,
				map,
				archetypes: FOLIAGE_ARCHETYPES,
				defaultPaletteHex: TREE_FOLIAGE_PALETTE_HEX,
				swatchLabels: TREE_FOLIAGE_SWATCH_LABELS,
				getLineupEnabled: () => layerHandles.trees?.isLineupPreview() ?? false,
				onDropGLB: async (archetypeID, bytes) => {
					const slug = FOLIAGE_ARCHETYPE_SLUGS[archetypeID] ?? `archetype-${archetypeID}`
					const { model, stats } = normalizeFoliageGLB(archetypeID as FoliageArchetypeID, slug, bytes)
					const geometry = expandFoliageModelToGeometry(model)
					layerHandles.trees?.replaceArchetypeMesh(archetypeID as FoliageArchetypeID, geometry)

					return stats
				},
				onResetArchetype: (archetypeID) => {
					layerHandles.trees?.resetArchetypeMesh(archetypeID as FoliageArchetypeID)
				},
				onLineupToggle: (enabled) => {
					layerHandles.trees?.setLineupPreview(enabled)
				},
			}),
		[store, map, layerHandles]
	)

	return createElement(ImperativePanelHost, { mount })
}

/**
 * Roads and zoom/pitch transitions Look Dev panel body mounted inside `<MapSheet>`.
 */
export function TransitionsPanelBody({ map }: MapPanelProps): ReactNode {
	const store = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()

	const mount = useCallback(
		() =>
			mountTransitionsPanel({
				store,
				map,
				sweep: layerHandles.transitionsSweep ?? undefined,
			}),
		[store, map, layerHandles]
	)

	return createElement(ImperativePanelHost, { mount })
}
