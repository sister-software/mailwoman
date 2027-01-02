// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reversible MapLibre style-layer suppression for 2D bridge decks beneath loaded 3D bridges,
 * arbitrated through {@linkcode RuntimeStyleCoordinator} so bridge corridor exclusions
 * compose with `LayerToggleControl` filters instead of overwriting them.
 */

import {
	type BridgeCorridorRing,
	buildBridgeCorridorExclusionFilter,
	isBridgeDeckStyleLayer,
} from "@mailwoman/cartographer/base/bridge-suppression"
import type { FilterSpecification, Map as MapLibreMap } from "maplibre-gl"

import { getRuntimeStyleCoordinator } from "../runtime-style-coordinator.ts"

/**
 * Owner key used for bridge-corridor filter clauses on {@linkcode RuntimeStyleCoordinator}.
 */
export const BRIDGE_SUPPRESSION_FILTER_OWNER = "bridge-suppression"

/**
 * Saved original filters keyed by `roads_bridges_*` style layer ID so 404 or unload restores them.
 */
export type SavedBridgeLayerFilters = Map<string, FilterSpecification | undefined>

const LAST_CORRIDOR_KEYS = new WeakMap<MapLibreMap, string>()

function bridgeCorridorKey(corridors: readonly BridgeCorridorRing[]): string {
	return corridors
		.map((ring) => ring.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(";"))
		.toSorted()
		.join("|")
}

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
	if (!corridors.length) {
		if (!savedFilters.size && !LAST_CORRIDOR_KEYS.has(map)) return
		restoreBridgeCorridorSuppression(map, savedFilters)

		return
	}

	const nextKey = bridgeCorridorKey(corridors)

	if (savedFilters.size && LAST_CORRIDOR_KEYS.get(map) === nextKey) return

	const style = map.getStyle()

	if (!style?.layers?.length) return

	const coordinator = getRuntimeStyleCoordinator(map)
	const exclusionClause = buildBridgeCorridorExclusionFilter(undefined, corridors)

	for (const layer of style.layers) {
		if (!("source" in layer) || !isBridgeDeckStyleLayer(layer.id) || !map.getLayer(layer.id)) continue

		if (!savedFilters.has(layer.id)) {
			savedFilters.set(layer.id, map.getFilter(layer.id) as FilterSpecification | undefined)
		}

		coordinator.setFilterClause(BRIDGE_SUPPRESSION_FILTER_OWNER, layer.id, exclusionClause)
	}

	LAST_CORRIDOR_KEYS.set(map, nextKey)
}

/**
 * Restores every modified `roads_bridges_*` style layer to its pre-suppression filter.
 */
export function restoreBridgeCorridorSuppression(map: MapLibreMap, savedFilters: SavedBridgeLayerFilters): void {
	const coordinator = getRuntimeStyleCoordinator(map)
	coordinator.clearOwnerFilters(BRIDGE_SUPPRESSION_FILTER_OWNER)
	savedFilters.clear()
	LAST_CORRIDOR_KEYS.delete(map)
}
