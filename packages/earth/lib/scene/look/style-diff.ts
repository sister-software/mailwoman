// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Non-destructive in-place MapLibre style diffing powered by `@maplibre/maplibre-gl-style-spec`
 * `diff()`, filtered through {@linkcode RuntimeStyleCoordinator}'s per-property claim table.
 *
 * Applies only unclaimed paint, layout, zoom-range, filter, and guarded layer additions/removals
 * so MapLibre never invokes `map.setStyle`, resets `global-state`, or detaches custom WebGL2 layers.
 */

import {
	diff,
	type FilterSpecification,
	type LayerSpecification,
	type StyleSpecification,
} from "@maplibre/maplibre-gl-style-spec"

import { FLAT_POWER_LINES_LAYER_ID, FLAT_POWER_TOWERS_LAYER_ID } from "../power-lines.ts"
import {
	getRuntimeStyleCoordinator,
	type RuntimeStyleCoordinator,
	type RuntimeStyleMap,
} from "../runtime-style-coordinator.ts"

/**
 * Minimal MapLibre map surface required by {@linkcode applyLookStyleDiff}.
 */
export interface StyleDiffTargetMap extends RuntimeStyleMap {
	getLayer(id: string): unknown
	addLayer?(layer: LayerSpecification, beforeID?: string): unknown
	removeLayer?(id: string): unknown
	setPaintProperty(layerID: string, name: string, value: unknown): unknown
	setLayoutProperty(layerID: string, name: string, value: unknown): unknown
	setLayerZoomRange(layerID: string, minzoom: number, maxzoom: number): unknown
	triggerRepaint(): void
}

/**
 * Fallback paint keys owned by Earth runtime controllers even before their React mounts claim them.
 */
export const RUNTIME_OWNED_PAINT_KEYS: ReadonlySet<string> = new Set(["fill-extrusion-opacity"])

const FALLBACK_LAYER_PAINT_CLAIMS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["background", new Set(["background-color", "background-color-transition"])],
	["land_texture", new Set(["raster-opacity", "raster-opacity-transition"])],
	[FLAT_POWER_LINES_LAYER_ID, new Set(["line-opacity"])],
	[FLAT_POWER_TOWERS_LAYER_ID, new Set(["circle-opacity", "circle-stroke-opacity"])],
])

/**
 * Layout keys managed by `LayerToggleControl` and muted WebGL2 overlays that
 * style diffs must leave untouched.
 */
export const RUNTIME_OWNED_LAYOUT_KEYS: ReadonlySet<string> = new Set(["visibility"])

const MAX_STYLE_ZOOM = 24

/**
 * Counts of in-place MapLibre mutations applied by {@linkcode applyLookStyleDiff}.
 */
export interface LookStyleDiffResult {
	readonly paintUpdates: number
	readonly layoutUpdates: number
	readonly zoomRangeUpdates: number
	readonly filterUpdates: number
	readonly layerAdditions: number
	readonly layerRemovals: number
}

function isRuntimeClampedZoomLayer(layer: LayerSpecification | undefined): boolean {
	return (
		layer != null && layer.type === "fill-extrusion" && "source-layer" in layer && layer["source-layer"] === "buildings"
	)
}

function isFallbackPaintClaimed(layerID: string, property: string): boolean {
	if (RUNTIME_OWNED_PAINT_KEYS.has(property)) return true

	return FALLBACK_LAYER_PAINT_CLAIMS.get(layerID)?.has(property) ?? false
}

function toStyleStub(layers: readonly LayerSpecification[]): StyleSpecification {
	return {
		version: 8,
		sources: {},
		layers: [...layers],
	}
}

/**
 * Diffs `prevLayers` against `nextLayers` using `@maplibre/maplibre-gl-style-spec` `diff()`
 * and applies unclaimed mutations in place on `map`.
 *
 * Explicitly ignores `"setGlobalState"` commands (so Look Dev edits above `15.75z` never reset
 * `"asphaltActive"`), respects `RuntimeStyleCoordinator` property and zoom-range claims,
 * and guards `addLayer` / `removeLayer` against missing sources or runtime-only layers.
 */
export function applyLookStyleDiff(
	map: StyleDiffTargetMap,
	prevLayers: readonly LayerSpecification[],
	nextLayers: readonly LayerSpecification[],
	coordinator: RuntimeStyleCoordinator = getRuntimeStyleCoordinator(map)
): LookStyleDiffResult {
	const prevByID = new Map<string, LayerSpecification>()
	const nextByID = new Map<string, LayerSpecification>()

	for (const layer of prevLayers) {
		prevByID.set(layer.id, layer)
	}

	for (const layer of nextLayers) {
		nextByID.set(layer.id, layer)
	}

	const commands = diff(toStyleStub(prevLayers), toStyleStub(nextLayers))

	let paintUpdates = 0
	let layoutUpdates = 0
	let zoomRangeUpdates = 0
	let filterUpdates = 0
	let layerAdditions = 0
	let layerRemovals = 0

	for (const command of commands) {
		switch (command.command) {
			case "setGlobalState": {
				// Never reset live `global-state` (e.g. `asphaltActive`) during a Look Dev style diff.
				break
			}

			case "setPaintProperty": {
				const [layerID, property, value] = command.args

				if (!map.getLayer(layerID)) break

				if (coordinator.isPaintPropertyClaimed(layerID, property) || isFallbackPaintClaimed(layerID, property)) {
					break
				}

				map.setPaintProperty(layerID, property, value ?? null)

				paintUpdates++

				break
			}

			case "setLayoutProperty": {
				const [layerID, property, value] = command.args

				if (!map.getLayer(layerID)) break

				if (RUNTIME_OWNED_LAYOUT_KEYS.has(property) || coordinator.isLayoutPropertyClaimed(layerID, property)) {
					break
				}

				map.setLayoutProperty(layerID, property, value ?? null)

				layoutUpdates++

				break
			}

			case "setLayerZoomRange": {
				const [layerID, minzoom, maxzoom] = command.args

				if (!map.getLayer(layerID)) break

				if (coordinator.isZoomRangeClaimed(layerID) || isRuntimeClampedZoomLayer(nextByID.get(layerID))) {
					break
				}

				map.setLayerZoomRange(layerID, minzoom ?? 0, maxzoom ?? MAX_STYLE_ZOOM)

				zoomRangeUpdates++

				break
			}

			case "setFilter": {
				const [layerID, filter] = command.args

				if (!map.getLayer(layerID)) break

				coordinator.setBaseFilter(layerID, (filter as FilterSpecification | null | undefined) ?? undefined)

				filterUpdates++

				break
			}

			case "addLayer": {
				const [layer, beforeID] = command.args

				if (!map.addLayer || map.getLayer(layer.id)) break

				if ("source" in layer && typeof layer.source === "string" && map.getSource && !map.getSource(layer.source)) {
					break
				}

				const anchor = beforeID && map.getLayer(beforeID) ? beforeID : undefined

				map.addLayer(layer, anchor)

				layerAdditions++

				break
			}

			case "removeLayer": {
				const [layerID] = command.args

				if (!map.removeLayer || !prevByID.has(layerID) || !map.getLayer(layerID)) break

				map.removeLayer(layerID)

				layerRemovals++

				break
			}

			default:
				break
		}
	}

	if (paintUpdates || layoutUpdates || zoomRangeUpdates || filterUpdates || layerAdditions || layerRemovals) {
		map.triggerRepaint()
	}

	return {
		paintUpdates,
		layoutUpdates,
		zoomRangeUpdates,
		filterUpdates,
		layerAdditions,
		layerRemovals,
	}
}
