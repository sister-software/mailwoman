// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LAND_TEXTURE_LAYER_ID, LAND_TEXTURE_OPACITY } from "@mailwoman/cartographer/base/landuse"
import { MailwomanBaseTileSetID } from "@mailwoman/cartographer/base/theme"
import { describe, expect, test } from "vitest"

import {
	attachLandTextureReveal,
	type BaseSourceDataEvent,
	isBaseOceanMaskReady,
	type LandTextureRevealMap,
} from "#scene/land-texture-reveal"

type MapListener = (event: BaseSourceDataEvent) => void

class FakeLandTextureMap implements LandTextureRevealMap {
	hasLayer = true
	baseLoaded = false
	waterFeatures = 0
	earthFeatures = 0
	paintCalls: Array<{ layerID: string; name: string; value: unknown }> = []
	#listeners = new Map<string, Set<MapListener>>()

	getLayer(id: string): unknown {
		return this.hasLayer && id === LAND_TEXTURE_LAYER_ID ? { id } : undefined
	}

	isSourceLoaded(id: string): boolean {
		return id === MailwomanBaseTileSetID && this.baseLoaded
	}

	querySourceFeatures(sourceID: string, parameters?: { sourceLayer?: string }): readonly unknown[] {
		if (sourceID !== MailwomanBaseTileSetID) return []

		if (parameters?.sourceLayer === "water") return Array.from({ length: this.waterFeatures })

		if (parameters?.sourceLayer === "earth") return Array.from({ length: this.earthFeatures })

		return []
	}

	setPaintProperty(layerID: string, name: string, value: unknown): void {
		this.paintCalls.push({ layerID, name, value })
	}

	on(type: "sourcedata", listener: (event: BaseSourceDataEvent) => void): void
	on(type: "idle" | "style.load", listener: () => void): void
	on(type: string, listener: MapListener): void {
		const set = this.#listeners.get(type) ?? new Set()
		set.add(listener)
		this.#listeners.set(type, set)
	}

	off(type: "sourcedata", listener: (event: BaseSourceDataEvent) => void): void
	off(type: "idle" | "style.load", listener: () => void): void
	off(type: string, listener: MapListener): void {
		this.#listeners.get(type)?.delete(listener)
	}

	emit(type: string, event: BaseSourceDataEvent = { sourceId: "" }): void {
		for (const listener of this.#listeners.get(type) ?? []) {
			listener(event)
		}
	}

	listenerCount(): number {
		return [...this.#listeners.values()].reduce((sum, set) => sum + set.size, 0)
	}
}

describe("attachLandTextureReveal", () => {
	test("keeps land_texture hidden until the base source loads water or earth features", () => {
		const map = new FakeLandTextureMap()
		const detach = attachLandTextureReveal(map)

		expect(isBaseOceanMaskReady(map)).toBe(false)
		expect(map.paintCalls).toEqual([])

		// A freshly loaded empty source cache without decoded tiles must not reveal early.
		map.baseLoaded = true
		map.emit("sourcedata", { sourceId: MailwomanBaseTileSetID })
		expect(map.paintCalls).toEqual([])

		// Once ocean-fill or earth polygons arrive, land_texture fades in with its zoom ramp.
		map.waterFeatures = 1
		map.emit("sourcedata", { sourceId: MailwomanBaseTileSetID })

		expect(map.paintCalls).toEqual([
			{ layerID: LAND_TEXTURE_LAYER_ID, name: "raster-opacity-transition", value: { duration: 200, delay: 0 } },
			{ layerID: LAND_TEXTURE_LAYER_ID, name: "raster-opacity", value: LAND_TEXTURE_OPACITY },
		])

		// Further sourcedata events do not reapply paint properties.
		map.emit("sourcedata", { sourceId: MailwomanBaseTileSetID })
		expect(map.paintCalls).toHaveLength(2)

		detach()
		expect(map.listenerCount()).toBe(0)
	})

	test("re-hides land_texture on style.load and reveals again when the new style loads", () => {
		const map = new FakeLandTextureMap()
		map.baseLoaded = true
		map.earthFeatures = 2
		const detach = attachLandTextureReveal(map)

		expect(map.paintCalls).toHaveLength(2)

		map.baseLoaded = false
		map.earthFeatures = 0
		map.emit("style.load")

		expect(map.paintCalls.at(-1)).toEqual({
			layerID: LAND_TEXTURE_LAYER_ID,
			name: "raster-opacity",
			value: 0,
		})

		map.baseLoaded = true
		map.waterFeatures = 3
		map.emit("idle")

		expect(map.paintCalls.at(-1)).toEqual({
			layerID: LAND_TEXTURE_LAYER_ID,
			name: "raster-opacity",
			value: LAND_TEXTURE_OPACITY,
		})

		detach()
	})
})
