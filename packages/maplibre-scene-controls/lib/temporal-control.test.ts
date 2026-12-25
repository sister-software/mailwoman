// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LOOK_PRESETS, LookPresetName, LookTemporalMode, SceneLookStore } from "@mailwoman/cartographer/look"
import { describe, expect, test } from "vitest"

import type { SceneControlMap } from "#shell"
import { applySolarToMapLibre } from "#temporal-control"

describe("applySolarToMapLibre", () => {
	test("scales zoom-interpolated and step hillshade-exaggeration stops in place", () => {
		const paintUpdates: Array<{ layerID: string; name: string; value: unknown }> = []

		const interpolateExag = ["interpolate", ["linear"], ["zoom"], 6, 0.18, 13, 0.3, 16, 0]
		const stepExag = ["step", ["zoom"], 0.4, 12, 0.2]

		const fakeMap: SceneControlMap = {
			getCenter: () => ({ lat: 40.75, lng: -73.98 }),
			getZoom: () => 12,
			getPitch: () => 45,
			getBearing: () => 0,
			getLayer: () => undefined,
			getStyle: () => ({
				layers: [
					{
						id: "hillshade/hills",
						type: "hillshade",
						paint: {
							"hillshade-method": "multidirectional",
							"hillshade-exaggeration": interpolateExag,
						},
					},
					{
						id: "hillshade/hills-slope",
						type: "hillshade",
						paint: {
							"hillshade-method": "combined",
							"hillshade-exaggeration": stepExag,
						},
					},
					{
						id: "hillshade/scalar",
						type: "hillshade",
						paint: {
							"hillshade-method": "standard",
							"hillshade-exaggeration": 0.6,
						},
					},
				],
			}),
			getPaintProperty: (layerID, name) => {
				if (name !== "hillshade-exaggeration") return undefined

				if (layerID === "hillshade/hills") return interpolateExag

				if (layerID === "hillshade/hills-slope") return stepExag

				return 0.6
			},
			setPaintProperty: (layerID, name, value) => {
				paintUpdates.push({ layerID, name, value })
			},
			on: () => {},
			off: () => {},
			triggerRepaint: () => {},
		}

		const store = new SceneLookStore({
			...LOOK_PRESETS[LookPresetName.GuideDay],
			temporal: {
				mode: LookTemporalMode.Manual,
				manualAzimuthDeg: 210,
				manualElevationDeg: 3,
			},
		})

		const weight = store.resolved.solar.hillshadeWeight
		expect(weight).toBeGreaterThan(0)
		expect(weight).toBeLessThan(1)

		const baselines = new Map<string, unknown>()
		applySolarToMapLibre(fakeMap, store.resolved, baselines)

		const hillsExag = paintUpdates.find(
			(u) => u.layerID === "hillshade/hills" && u.name === "hillshade-exaggeration"
		)?.value

		expect(hillsExag).toEqual(["interpolate", ["linear"], ["zoom"], 6, 0.18 * weight, 13, 0.3 * weight, 16, 0])

		const slopeExag = paintUpdates.find(
			(u) => u.layerID === "hillshade/hills-slope" && u.name === "hillshade-exaggeration"
		)?.value

		expect(slopeExag).toEqual(["step", ["zoom"], 0.4 * weight, 12, 0.2 * weight])

		const scalarExag = paintUpdates.find(
			(u) => u.layerID === "hillshade/scalar" && u.name === "hillshade-exaggeration"
		)?.value

		expect(scalarExag).toBeCloseTo(0.6 * weight, 6)
	})
})
