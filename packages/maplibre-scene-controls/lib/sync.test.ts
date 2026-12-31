// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LOOK_PRESETS, LookPresetName, LookTemporalMode, SceneLookStore } from "@mailwoman/cartographer/look"
import { describe, expect, test } from "vitest"

import {
	applyCameraElevation,
	applySolarToMapLibre,
	attachAtmosphereSync,
	attachTemporalSync,
	readCameraElevation,
	type SceneControlMap,
	type SceneControlMapEvent,
} from "#sync"

interface FakeMapHarness {
	readonly map: SceneControlMap
	readonly paintUpdates: Array<{ layerID: string; name: string; value: unknown }>
	readonly skyUpdates: Array<Record<string, unknown>>
	readonly fovUpdates: number[]
	readonly lightUpdates: unknown[]
	repaintCount: number
	emit(event: SceneControlMapEvent): void
	listenerCount(event: SceneControlMapEvent): number
}

function createFakeMap(options?: {
	readonly layers?: ReadonlyArray<{ id: string; type: string; paint?: Record<string, unknown> }>
}): FakeMapHarness {
	const listeners = new Map<SceneControlMapEvent, Set<() => void>>()
	const paintUpdates: Array<{ layerID: string; name: string; value: unknown }> = []
	const skyUpdates: Array<Record<string, unknown>> = []
	const fovUpdates: number[] = []
	const lightUpdates: unknown[] = []
	const layers = options?.layers ?? []

	const harness: FakeMapHarness = {
		paintUpdates,
		skyUpdates,
		fovUpdates,
		lightUpdates,
		repaintCount: 0,
		emit(event) {
			for (const listener of listeners.get(event) ?? []) {
				listener()
			}
		},
		listenerCount(event) {
			return listeners.get(event)?.size ?? 0
		},
		map: {
			getCenter: () => ({ lat: 40.75, lng: -73.98 }),
			getZoom: () => 12,
			getPitch: () => 45,
			getBearing: () => 0,
			getLayer: () => undefined,
			getStyle: () => ({ layers }),
			getPaintProperty: (layerID, name) => layers.find((l) => l.id === layerID)?.paint?.[name],
			setPaintProperty: (layerID, name, value) => {
				paintUpdates.push({ layerID, name, value })
			},
			setLight: (light) => {
				lightUpdates.push(light)
			},
			setSky: (sky) => {
				skyUpdates.push(sky)
			},
			setVerticalFieldOfView: (fov) => {
				fovUpdates.push(fov)
			},
			on: (event, listener) => {
				const set = listeners.get(event) ?? new Set()
				set.add(listener)
				listeners.set(event, set)
			},
			off: (event, listener) => {
				listeners.get(event)?.delete(listener)
			},
			triggerRepaint: () => {
				harness.repaintCount += 1
			},
		},
	}

	return harness
}

describe("applySolarToMapLibre", () => {
	test("scales zoom-interpolated and step hillshade-exaggeration stops in place", () => {
		const interpolateExag = ["interpolate", ["linear"], ["zoom"], 6, 0.18, 13, 0.3, 16, 0]
		const stepExag = ["step", ["zoom"], 0.4, 12, 0.2]

		const fake = createFakeMap({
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
		})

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
		applySolarToMapLibre(fake.map, store.resolved, baselines)

		const hillsExag = fake.paintUpdates.find(
			(u) => u.layerID === "hillshade/hills" && u.name === "hillshade-exaggeration"
		)?.value

		expect(hillsExag).toEqual(["interpolate", ["linear"], ["zoom"], 6, 0.18 * weight, 13, 0.3 * weight, 16, 0])

		const slopeExag = fake.paintUpdates.find(
			(u) => u.layerID === "hillshade/hills-slope" && u.name === "hillshade-exaggeration"
		)?.value

		expect(slopeExag).toEqual(["step", ["zoom"], 0.4 * weight, 12, 0.2 * weight])

		const scalarExag = fake.paintUpdates.find(
			(u) => u.layerID === "hillshade/scalar" && u.name === "hillshade-exaggeration"
		)?.value

		expect(scalarExag).toBeCloseTo(0.6 * weight, 6)
	})
})

describe("attachTemporalSync and attachAtmosphereSync", () => {
	test("leaves initial map defaults untouched until look state changes and re-applies on style.load", () => {
		const fake = createFakeMap({
			layers: [
				{
					id: "hillshade/scalar",
					type: "hillshade",
					paint: { "hillshade-method": "standard", "hillshade-exaggeration": 0.5 },
				},
			],
		})

		const store = new SceneLookStore()
		const temporalSync = attachTemporalSync(fake.map, store)
		const atmoSync = attachAtmosphereSync(fake.map, store)

		// Initial mount and early style.load don't overwrite GuideMapLight or default sky.
		expect(fake.lightUpdates).toHaveLength(0)
		expect(fake.skyUpdates).toHaveLength(0)
		fake.emit("style.load")
		expect(fake.lightUpdates).toHaveLength(0)
		expect(fake.skyUpdates).toHaveLength(0)

		// Once look state changes, both binders push updates and re-apply after style.load.
		store.applyPreset(LookPresetName.Twilight)
		expect(fake.lightUpdates).toHaveLength(1)
		expect(fake.skyUpdates).toHaveLength(1)
		expect(fake.fovUpdates).toHaveLength(1)

		fake.emit("style.load")
		expect(fake.lightUpdates).toHaveLength(2)
		expect(fake.skyUpdates).toHaveLength(2)
		expect(fake.fovUpdates).toHaveLength(2)

		temporalSync.dispose()
		atmoSync.dispose()
		expect(fake.listenerCount("move")).toBe(0)
		expect(fake.listenerCount("style.load")).toBe(0)
	})
})

describe("applyCameraElevation and readCameraElevation", () => {
	test("enforces MapLibre v6 call order when lifting and resetting camera elevation", () => {
		const calls: string[] = []
		let clamped = true
		let elevation = 0

		const map: SceneControlMap = {
			...createFakeMap().map,
			getCenterClampedToGround: () => clamped,
			setCenterClampedToGround: (next) => {
				clamped = next
				calls.push(`clamp:${next}`)
			},
			getCenterElevation: () => elevation,
			setCenterElevation: (next) => {
				elevation = next
				calls.push(`elev:${next}`)
			},
		}

		expect(readCameraElevation(map)).toBe(0)

		applyCameraElevation(map, 180)
		expect(calls).toEqual(["clamp:false", "elev:180"])
		expect(readCameraElevation(map)).toBe(180)

		calls.length = 0
		applyCameraElevation(map, 0)
		expect(calls).toEqual(["clamp:true", "elev:0"])
		expect(readCameraElevation(map)).toBe(0)
	})
})
