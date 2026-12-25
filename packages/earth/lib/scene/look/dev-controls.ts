// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lazy-loaded MapLibre `IControl` mount for Earth's Temporal, Atmosphere, and Look Dev controls.
 *
 * Loaded asynchronously so `@mailwoman/maplibre-scene-controls`, its CSS, and browser
 * `.glb` normalization stay outside Earth's initial entry chunk and PWA precache.
 */

import "@mailwoman/maplibre-scene-controls/styles.css"
import { createBaseLayers } from "@mailwoman/cartographer/base/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	AtmosphereControl,
	BuildingsControl,
	FoliageControl,
	TemporalControl,
	TransitionsControl,
} from "@mailwoman/maplibre-scene-controls"
import { useEffect } from "react"
import { useMap } from "react-map-gl/maplibre"

import { ARCHETYPE_NATURAL_ASPECT, TREE_FOLIAGE_PALETTE_HEX, TREE_FOLIAGE_SWATCH_LABELS } from "../trees/archetypes.ts"
import {
	expandFoliageModelToGeometry,
	FOLIAGE_ARCHETYPE_SLUGS,
	type FoliageArchetypeID,
} from "../trees/foliage-pack.ts"
import { normalizeFoliageGLB } from "../trees/glb-normalize.ts"
import { useSceneLayerHandles, useSceneLookStore } from "./bridge.tsx"
import { applyLookStyleDiff } from "./style-diff.ts"

/**
 * Mounts Temporal, Atmosphere, and (when `lookDev` is true) Look Dev controls onto `<Map>`.
 */
export function LookDevControls({ lookDev }: { readonly lookDev: boolean }): null {
	const { current: mapRef } = useMap()
	const map = mapRef?.getMap() ?? null
	const store = useSceneLookStore()
	const layerHandles = useSceneLayerHandles()

	useEffect(() => {
		if (!map) return

		const mounted: Array<Parameters<typeof map.addControl>[0]> = []

		const add = (control: Parameters<typeof map.addControl>[0]) => {
			map.addControl(control, "top-right")
			mounted.push(control)
		}

		add(new TemporalControl({ store, lookDev }))
		add(new AtmosphereControl({ store, lookDev }))

		if (lookDev) {
			add(new BuildingsControl({ store }))
			add(new TransitionsControl({ store }))

			const archetypes = FOLIAGE_ARCHETYPE_SLUGS.map((slug, id) => ({
				id,
				slug,
				naturalAspect: ARCHETYPE_NATURAL_ASPECT[id as FoliageArchetypeID] ?? 0.75,
			}))

			add(
				new FoliageControl({
					store,
					archetypes,
					defaultPaletteHex: TREE_FOLIAGE_PALETTE_HEX,
					swatchLabels: TREE_FOLIAGE_SWATCH_LABELS,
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
				})
			)
		}

		return () => {
			for (let i = mounted.length - 1; i >= 0; i--) {
				map.removeControl(mounted[i]!)
			}
		}
	}, [map, store, layerHandles, lookDev])

	// Keep the store's initial viewport center aligned on mount and apply non-destructive
	// base-layer property diffs when roads or zoom-transition parameters change.
	useEffect(() => {
		if (!map) return
		const center = map.getCenter()
		store.setCenter(center.lat, center.lng)

		let prevSignature = stringifyJSON({
			roads: store.config.roads ?? null,
			transitions: store.config.transitions ?? null,
		})

		let prevLayers = createBaseLayers("en", store.config)

		return store.subscribe((resolved) => {
			const nextSignature = stringifyJSON({
				roads: resolved.config.roads ?? null,
				transitions: resolved.config.transitions ?? null,
			})

			if (nextSignature === prevSignature) return
			prevSignature = nextSignature

			const nextLayers = createBaseLayers("en", resolved.config)
			applyLookStyleDiff(map, prevLayers, nextLayers)
			prevLayers = nextLayers
		})
	}, [map, store])

	return null
}
