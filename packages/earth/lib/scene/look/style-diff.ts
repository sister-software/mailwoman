// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Non-destructive in-place MapLibre style diffing for Look Dev road and zoom-transition updates.
 *
 * Updates only changed paint, layout, and zoom-range properties on existing layers via
 * `setPaintProperty`, `setLayoutProperty`, and `setLayerZoomRange` so MapLibre never
 * invokes `map.setStyle` or detaches imperative custom WebGL2 layers.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { LayerSpecification } from "maplibre-gl"

/**
 * Minimal MapLibre map surface required by {@link applyLookStyleDiff}.
 */
export interface StyleDiffTargetMap {
	getLayer(id: string): unknown
	setPaintProperty(layerID: string, name: string, value: unknown): unknown
	setLayoutProperty(layerID: string, name: string, value: unknown): unknown
	setLayerZoomRange(layerID: string, minzoom: number, maxzoom: number): unknown
	triggerRepaint(): void
}

/**
 * Paint and layout keys managed by live Earth runtime controllers
 * (`AdaptiveBackground`, `attachLandTextureReveal`, `LayerToggleControl`, and muted WebGL2 overlays)
 * that style diffs must leave untouched.
 */
export const RUNTIME_OWNED_PAINT_KEYS: ReadonlySet<string> = new Set(["background-color", "raster-opacity"])

/**
 * Layout keys managed by `LayerToggleControl` and muted WebGL2 overlays that
 * style diffs must leave untouched.
 */
export const RUNTIME_OWNED_LAYOUT_KEYS: ReadonlySet<string> = new Set(["visibility"])

const MAX_STYLE_ZOOM = 24

/**
 * Counts of in-place MapLibre mutations applied by {@link applyLookStyleDiff}.
 */
export interface LookStyleDiffResult {
	readonly paintUpdates: number
	readonly layoutUpdates: number
	readonly zoomRangeUpdates: number
}

function isRuntimeClampedZoomLayer(layer: LayerSpecification): boolean {
	return layer.type === "fill-extrusion" && "source-layer" in layer && layer["source-layer"] === "buildings"
}

/**
 * Diffs `prevLayers` against `nextLayers` by layer id and applies only changed paint,
 * layout, and zoom-range properties in place on `map`.
 */
export function applyLookStyleDiff(
	map: StyleDiffTargetMap,
	prevLayers: readonly LayerSpecification[],
	nextLayers: readonly LayerSpecification[]
): LookStyleDiffResult {
	const prevByID = new Map<string, LayerSpecification>()

	for (const layer of prevLayers) {
		prevByID.set(layer.id, layer)
	}

	let paintUpdates = 0
	let layoutUpdates = 0
	let zoomRangeUpdates = 0

	for (const next of nextLayers) {
		if (!map.getLayer(next.id)) continue

		const prev = prevByID.get(next.id)

		if (!prev || prev.type !== next.type) continue

		const prevPaint = ("paint" in prev && prev.paint ? prev.paint : {}) as Record<string, unknown>
		const nextPaint = ("paint" in next && next.paint ? next.paint : {}) as Record<string, unknown>
		const paintKeys = new Set([...Object.keys(prevPaint), ...Object.keys(nextPaint)])

		for (const key of paintKeys) {
			if (RUNTIME_OWNED_PAINT_KEYS.has(key)) continue

			const before = prevPaint[key]
			const after = nextPaint[key]

			if (stringifyJSON(before ?? null) === stringifyJSON(after ?? null)) continue

			map.setPaintProperty(next.id, key, after ?? null)

			paintUpdates++
		}

		const prevLayout = ("layout" in prev && prev.layout ? prev.layout : {}) as Record<string, unknown>
		const nextLayout = ("layout" in next && next.layout ? next.layout : {}) as Record<string, unknown>
		const layoutKeys = new Set([...Object.keys(prevLayout), ...Object.keys(nextLayout)])

		for (const key of layoutKeys) {
			if (RUNTIME_OWNED_LAYOUT_KEYS.has(key)) continue

			const before = prevLayout[key]
			const after = nextLayout[key]

			if (stringifyJSON(before ?? null) === stringifyJSON(after ?? null)) continue

			map.setLayoutProperty(next.id, key, after ?? null)

			layoutUpdates++
		}

		if (!isRuntimeClampedZoomLayer(next)) {
			const prevMin = "minzoom" in prev ? (prev.minzoom ?? 0) : 0
			const prevMax = "maxzoom" in prev ? (prev.maxzoom ?? MAX_STYLE_ZOOM) : MAX_STYLE_ZOOM
			const nextMin = "minzoom" in next ? (next.minzoom ?? 0) : 0
			const nextMax = "maxzoom" in next ? (next.maxzoom ?? MAX_STYLE_ZOOM) : MAX_STYLE_ZOOM

			if (prevMin !== nextMin || prevMax !== nextMax) {
				map.setLayerZoomRange(next.id, nextMin, nextMax)

				zoomRangeUpdates++
			}
		}
	}

	if (paintUpdates || layoutUpdates || zoomRangeUpdates) {
		map.triggerRepaint()
	}

	return { paintUpdates, layoutUpdates, zoomRangeUpdates }
}
