// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createBaseLayers } from "@mailwoman/cartographer/base/layers"
import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { describe, expect, it, vi } from "vitest"

import { applyAsphaltModeToLayers, ASPHALT_OVERLAY_SUFFIX, STATIC_PATH_LABEL_SUFFIX } from "#scene/look/asphalt-mode"
import { applyLookStyleDiff } from "#scene/look/style-diff"
import { DEFAULT_THRESHOLD_TRANSITION_MS } from "#scene/threshold-transition"

describe("applyAsphaltModeToLayers", () => {
	it("expands data-driven road fills into static guide layers plus constant-opacity asphalt overlays", () => {
		const baseLayers = createBaseLayers("en")

		const guideLayers = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: false,
		})

		const asphaltLayers = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: true,
		})

		const minorIndex = guideLayers.findIndex((layer) => layer.id === "roads_minor")
		expect(minorIndex).toBeGreaterThanOrEqual(0)
		expect(guideLayers[minorIndex + 1]?.id).toBe(`roads_minor${ASPHALT_OVERLAY_SUFFIX}`)

		const overlayGuide = guideLayers[minorIndex + 1] as { paint?: Record<string, unknown> }
		const overlayAsphalt = asphaltLayers[minorIndex + 1] as { paint?: Record<string, unknown> }

		expect(overlayGuide.paint?.["line-opacity"]).toBe(0)
		expect(overlayAsphalt.paint?.["line-opacity"]).toBe(1)

		expect(overlayAsphalt.paint?.["line-opacity-transition"]).toEqual({
			duration: DEFAULT_THRESHOLD_TRANSITION_MS,
			delay: 0,
		})
	})

	it("splits minor road labels into constant-painted street labels and static path labels", () => {
		const baseLayers = createBaseLayers("en")

		const guideLayers = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: false,
		})

		const asphaltLayers = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: true,
		})

		const streetGuide = guideLayers.find((layer) => layer.id === "roads_labels_minor") as {
			paint?: Record<string, unknown>
		}

		const streetAsphalt = asphaltLayers.find((layer) => layer.id === "roads_labels_minor") as {
			paint?: Record<string, unknown>
		}

		const pathAsphalt = asphaltLayers.find((layer) => layer.id === `roads_labels_minor${STATIC_PATH_LABEL_SUFFIX}`) as {
			paint?: Record<string, unknown>
		}

		expect(streetGuide.paint?.["text-color"]).toBe("#444444")
		expect(streetAsphalt.paint?.["text-color"]).toBe("#ffffff")
		expect(streetGuide.paint?.["text-halo-color"]).toBe("#ffffff")
		expect(streetAsphalt.paint?.["text-halo-color"]).toBe("rgba(32, 38, 44, 0.92)")

		expect(streetAsphalt.paint?.["text-color-transition"]).toEqual({
			duration: DEFAULT_THRESHOLD_TRANSITION_MS,
			delay: 0,
		})

		expect(pathAsphalt.paint?.["text-color"]).toBe("#444444")
		expect(pathAsphalt.paint?.["text-halo-color"]).toBe("#ffffff")
	})

	it("triggers zero layout, zoom-range, or data-driven paint mutations when switching guide to asphalt", () => {
		const baseLayers = createBaseLayers("en")

		const guideLayers = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: false,
		})

		const asphaltLayers = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
			asphaltActive: true,
		})

		const layerIDs = new Set(guideLayers.map((layer) => layer.id))
		const setPaintProperty = vi.fn()
		const setLayoutProperty = vi.fn()
		const setLayerZoomRange = vi.fn()
		const triggerRepaint = vi.fn()

		const diff = applyLookStyleDiff(
			{
				getLayer: (id) => (layerIDs.has(id) ? { id } : undefined),
				setPaintProperty,
				setLayoutProperty,
				setLayerZoomRange,
				triggerRepaint,
			},
			guideLayers,
			asphaltLayers
		)

		expect(diff.paintUpdates).toBeGreaterThan(0)
		expect(diff.layoutUpdates).toBe(0)
		expect(diff.zoomRangeUpdates).toBe(0)
		expect(setLayoutProperty).not.toHaveBeenCalled()
		expect(setLayerZoomRange).not.toHaveBeenCalled()

		for (const call of setPaintProperty.mock.calls) {
			const value = call[2]
			expect(Array.isArray(value)).toBe(false)
		}
	})
})
