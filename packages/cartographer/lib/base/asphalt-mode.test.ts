// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type Feature, featureFilter, type FilterSpecification } from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, it } from "vitest"

import {
	applyAsphaltModeToLayers,
	ASPHALT_ACTIVE_STATE_KEY,
	ASPHALT_OVERLAY_SUFFIX,
	DEFAULT_ASPHALT_TRANSITION_MS,
	EARTH_INITIAL_STYLE_STATE,
	STATIC_PATH_LABEL_SUFFIX,
} from "#base/asphalt-mode"
import { composeEarthStyle } from "#base/composition"
import { createBaseLayers, EARTH_SLOT_METADATA_KEY } from "#base/layers"
import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "#base/road-width"
import { MailwomanBaseTileSetID } from "#base/theme"
import { composeToggleLayerFilter, hasToggleFilterBinding, resolveLayerToggle } from "#layer-toggles"

describe("applyAsphaltModeToLayers", () => {
	it("expands data-driven road fills into static guide layers plus global-state asphalt overlays", () => {
		const baseLayers = createBaseLayers("en")

		const compiled = applyAsphaltModeToLayers(baseLayers, {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
		})

		const minorIndex = compiled.findIndex((layer) => layer.id === "roads_minor")
		expect(minorIndex).toBeGreaterThanOrEqual(0)

		const overlay = compiled[minorIndex + 1] as {
			id?: string
			minzoom?: number
			metadata?: Record<string, unknown>
			paint?: Record<string, unknown>
		}

		expect(overlay.id).toBe(`roads_minor${ASPHALT_OVERLAY_SUFFIX}`)
		expect(overlay.minzoom).toBe(ASPHALT_START_ZOOM - 1)
		expect(overlay.paint?.["line-opacity"]).toEqual(["case", ["global-state", ASPHALT_ACTIVE_STATE_KEY], 1, 0])

		expect(overlay.paint?.["line-opacity-transition"]).toEqual({
			duration: DEFAULT_ASPHALT_TRANSITION_MS,
			delay: 0,
		})

		expect(resolveLayerToggle(overlay as { id: string; metadata?: unknown })).toMatchObject({ key: "roads" })
		expect(overlay.metadata?.[EARTH_SLOT_METADATA_KEY]).toBe("surface-roads")
	})

	it("skips dead asphalt overlays whose parent layer retires at or below overlayMinzoom", () => {
		const compiled = applyAsphaltModeToLayers(createBaseLayers("en"), {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
		})

		expect(compiled.some((layer) => layer.id === `roads_major_casing_early${ASPHALT_OVERLAY_SUFFIX}`)).toBe(false)

		for (const layer of compiled) {
			if ("minzoom" in layer && "maxzoom" in layer && layer.minzoom != null && layer.maxzoom != null) {
				expect(layer.minzoom).toBeLessThan(layer.maxzoom)
			}
		}
	})

	it("leaves data-driven zoom paint expressions like bikeLaneOpacity untouched", () => {
		const compiled = applyAsphaltModeToLayers(createBaseLayers("en"), {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
		})

		const bikeLane = compiled.find((layer) => layer.id.endsWith("bike-lanes")) as {
			paint?: Record<string, unknown>
		}

		expect(bikeLane?.paint?.["line-color"]).toEqual([
			"case",
			["global-state", ASPHALT_ACTIVE_STATE_KEY],
			expect.any(String),
			expect.any(String),
		])

		const opacity = bikeLane?.paint?.["line-opacity"]
		expect(Array.isArray(opacity)).toBe(true)
		expect(Array.isArray(opacity) ? opacity[0] : null).toBe("interpolate")
	})

	it("splits minor road labels into global-state street labels and metadata-preserving static path labels", () => {
		const compiled = applyAsphaltModeToLayers(createBaseLayers("en"), {
			asphaltStart: ASPHALT_START_ZOOM,
			asphaltEnd: ASPHALT_END_ZOOM,
		})

		const street = compiled.find((layer) => layer.id === "roads_labels_minor") as {
			id: string
			metadata?: unknown
			paint?: Record<string, unknown>
		}

		const path = compiled.find((layer) => layer.id === `roads_labels_minor${STATIC_PATH_LABEL_SUFFIX}`) as {
			id: string
			metadata?: unknown
			filter?: FilterSpecification
			paint?: Record<string, unknown>
		}

		const bridgePath = compiled.find(
			(layer) => layer.id === `roads_labels_minor--bridge${STATIC_PATH_LABEL_SUFFIX}`
		) as {
			id: string
			metadata?: unknown
			filter?: FilterSpecification
		}

		expect(street.paint?.["text-color"]).toEqual([
			"case",
			["global-state", ASPHALT_ACTIVE_STATE_KEY],
			"#ffffff",
			"#444444",
		])

		expect(street.paint?.["text-halo-color"]).toEqual([
			"case",
			["global-state", ASPHALT_ACTIVE_STATE_KEY],
			"rgba(32, 38, 44, 0.92)",
			"#ffffff",
		])

		expect(street.paint?.["text-color-transition"]).toEqual({
			duration: DEFAULT_ASPHALT_TRANSITION_MS,
			delay: 0,
		})

		expect(path.paint?.["text-color"]).toBe("#444444")
		expect(path.paint?.["text-halo-color"]).toBe("#ffffff")
		expect(resolveLayerToggle(path)).toMatchObject({ key: "road-names", group: "places" })
		expect(resolveLayerToggle(bridgePath)).toMatchObject({ key: "road-names", group: "places" })
		expect(hasToggleFilterBinding(path)).toBe(true)
		expect(hasToggleFilterBinding(bridgePath)).toBe(true)

		const evaluate = (filter: FilterSpecification | undefined, properties: Feature["properties"]) => {
			if (!filter) return true

			const { filter: matches } = featureFilter(filter, "filter")

			return matches({ zoom: 16 }, { type: "Point", properties })
		}

		const withoutPaths = composeToggleLayerFilter(path.filter, path, new Set(["paths-trails"]))
		expect(evaluate(withoutPaths, { kind: "path", kind_detail: "cycleway" })).toBe(false)
	})

	it("emits root style state and post-asphalt layers from composeEarthStyle", () => {
		const style = composeEarthStyle({
			sources: {
				[MailwomanBaseTileSetID]: { type: "vector", tiles: ["https://example.com/{z}/{x}/{y}.mvt"] },
			},
		})

		expect(style.state).toEqual(EARTH_INITIAL_STYLE_STATE)
		expect(style.layers.some((layer) => layer.id === `roads_minor${ASPHALT_OVERLAY_SUFFIX}`)).toBe(true)
		expect(style.layers.some((layer) => layer.id === `roads_labels_minor${STATIC_PATH_LABEL_SUFFIX}`)).toBe(true)
		expect(style.layers.some((layer) => layer.id === `roads_major_casing_early${ASPHALT_OVERLAY_SUFFIX}`)).toBe(false)
	})
})
