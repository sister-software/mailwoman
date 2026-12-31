// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reversible MapLibre style-layer suppression for 2D bridge decks beneath loaded 3D bridges.
 */

import {
	type BridgeCorridorRing,
	buildBridgeCorridorExclusionFilter,
	isBridgeDeckStyleLayer,
} from "@mailwoman/cartographer/base/bridge-suppression"
import type { FilterSpecification, Map as MapLibreMap } from "maplibre-gl"

/**
 * Saved original filters keyed by `roads_bridges_*` style layer ID so 404 or unload restores them.
 */
export type SavedBridgeLayerFilters = Map<string, FilterSpecification | undefined>

/**
 * Applies loaded-only corridor exclusion filters to every `roads_bridges_*` style layer.
 *
 * When `corridors` is empty, restores every saved filter so 2D bridge decks draw again.
 */
export function applyLoadedBridgeCorridorSuppression(
	map: MapLibreMap,
	corridors: readonly BridgeCorridorRing[],
	savedFilters: SavedBridgeLayerFilters
): void {
	const style = map.getStyle()

	if (!style?.layers?.length) return

	if (!corridors.length) {
		restoreBridgeCorridorSuppression(map, savedFilters)

		return
	}

	for (const layer of style.layers) {
		if (!("source" in layer) || !isBridgeDeckStyleLayer(layer.id) || !map.getLayer(layer.id)) continue

		if (!savedFilters.has(layer.id)) {
			savedFilters.set(layer.id, map.getFilter(layer.id) as FilterSpecification | undefined)
		}

		const original = savedFilters.get(layer.id)
		const combined = buildBridgeCorridorExclusionFilter(original, corridors)

		map.setFilter(layer.id, combined ?? null)
	}
}

/**
 * Restores every modified `roads_bridges_*` style layer to its saved pre-suppression filter.
 */
export function restoreBridgeCorridorSuppression(map: MapLibreMap, savedFilters: SavedBridgeLayerFilters): void {
	for (const [layerID, original] of savedFilters) {
		try {
			if (map.getLayer(layerID)) {
				map.setFilter(layerID, original ?? null)
			}
		} catch {
			// Skip filter restoration while MapLibre tears down a style.
		}
	}

	savedFilters.clear()
}
