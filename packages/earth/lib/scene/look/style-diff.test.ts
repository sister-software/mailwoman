// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { LayerSpecification } from "maplibre-gl"
import { describe, expect, test, vi } from "vitest"

import { applyLookStyleDiff } from "#scene/look/style-diff"

describe("applyLookStyleDiff", () => {
	test("mutates only changed paint/layout/zoom-range properties and skips runtime-owned keys", () => {
		const prev: LayerSpecification[] = [
			{
				id: "background",
				type: "background",
				paint: { "background-color": "#2396de" },
			},
			{
				id: "roads_highway",
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "roads",
				minzoom: 12,
				layout: { visibility: "visible", "line-cap": "round" },
				paint: { "line-color": "#e59273", "line-width": 4 },
			},
			{
				id: "buildings/buildings-extruded",
				type: "fill-extrusion",
				source: "mailwoman-buildings",
				"source-layer": "buildings",
				minzoom: 11,
				paint: { "fill-extrusion-opacity": 0.9 },
			},
		]

		const next: LayerSpecification[] = [
			{
				id: "background",
				type: "background",
				paint: { "background-color": "#111111" },
			},
			{
				id: "roads_highway",
				type: "line",
				source: "mailwoman-streets",
				"source-layer": "roads",
				minzoom: 12.5,
				layout: { visibility: "none", "line-cap": "butt" },
				paint: { "line-color": "#404850", "line-width": 4 },
			},
			{
				id: "buildings/buildings-extruded",
				type: "fill-extrusion",
				source: "mailwoman-buildings",
				"source-layer": "buildings",
				minzoom: 12,
				paint: { "fill-extrusion-opacity": 1 },
			},
		]

		const setPaintProperty = vi.fn()
		const setLayoutProperty = vi.fn()
		const setLayerZoomRange = vi.fn()
		const triggerRepaint = vi.fn()

		const result = applyLookStyleDiff(
			{
				getLayer: (id) => ({ id }),
				setPaintProperty,
				setLayoutProperty,
				setLayerZoomRange,
				triggerRepaint,
			},
			prev,
			next
		)

		// background-color, visibility, and clamped fill-extrusion zoom range are skipped.
		expect(result).toEqual({ paintUpdates: 2, layoutUpdates: 1, zoomRangeUpdates: 1 })
		expect(setPaintProperty).toHaveBeenCalledWith("roads_highway", "line-color", "#404850")
		expect(setPaintProperty).toHaveBeenCalledWith("buildings/buildings-extruded", "fill-extrusion-opacity", 1)
		expect(setPaintProperty).not.toHaveBeenCalledWith("background", "background-color", expect.anything())
		expect(setLayoutProperty).toHaveBeenCalledWith("roads_highway", "line-cap", "butt")
		expect(setLayoutProperty).not.toHaveBeenCalledWith("roads_highway", "visibility", expect.anything())
		expect(setLayerZoomRange).toHaveBeenCalledWith("roads_highway", 12.5, 24)

		expect(setLayerZoomRange).not.toHaveBeenCalledWith(
			"buildings/buildings-extruded",
			expect.anything(),
			expect.anything()
		)

		expect(triggerRepaint).toHaveBeenCalledTimes(1)
	})
})
