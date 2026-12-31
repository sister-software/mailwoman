// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	type Feature,
	expression as styleExpression,
	type StylePropertySpecification,
} from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, test } from "vitest"

import { BaseLayers } from "#base/layers"
import {
	paintedRoadWidthMeters,
	pixelsPerMeter,
	renderedRoadWidthMeters,
	roadClassOf,
	SIDEWALK_APRON_METERS,
} from "#base/road-width"

/**
 * The style specification's definition of `line-width` and `line-gap-width`:
 * a number interpolated over zoom.
 */
const LINE_WIDTH_SPEC: StylePropertySpecification = {
	type: "number",
	"property-type": "data-driven",
	expression: { interpolated: true, parameters: ["zoom", "feature"] },
	transition: true,
}

const FILTER_SPEC: StylePropertySpecification = {
	type: "boolean",
	"property-type": "data-driven",
	expression: { interpolated: false, parameters: ["zoom", "feature"] },
	transition: false,
}

/**
 * Finds the width-bucket layer under `baseLayerID` whose filter matches `properties`
 * and evaluates its line paint property with MapLibre's expression evaluator.
 */
function widthAt(
	baseLayerID: string,
	property: "line-width" | "line-gap-width",
	zoom: number,
	properties = {}
): number {
	const feature: Feature = { type: 2, properties }

	const candidates = BaseLayers.filter(
		(entry) =>
			entry.type === "line" &&
			(entry.id === baseLayerID || entry.id.startsWith(`${baseLayerID}--`)) &&
			(entry.minzoom ?? 0) <= zoom &&
			zoom < (entry.maxzoom ?? Infinity)
	)

	const matched = candidates.find((entry) => {
		if (!("filter" in entry) || !entry.filter) return true
		const compiledFilter = styleExpression.createPropertyExpression(entry.filter, "filter", FILTER_SPEC)

		if (compiledFilter.result !== "success") {
			throw new Error(compiledFilter.value.map((error) => error.message).join("; "))
		}

		return Boolean(compiledFilter.value.evaluate({ zoom }, feature))
	})

	if (matched?.type !== "line") {
		throw new Error(`no matching line bucket found for ${baseLayerID} with ${stringifyJSON(properties)}`)
	}

	const compiled = styleExpression.createPropertyExpression(matched.paint?.[property], property, LINE_WIDTH_SPEC)

	if (compiled.result !== "success") throw new Error(compiled.value.map((error) => error.message).join("; "))

	return compiled.value.evaluate({ zoom }, feature)
}

describe("road body width", () => {
	test("a minor street with no width tags draws 6 m wide from z18 to z24", () => {
		for (const zoom of [18, 19, 19.55, 21, 24]) {
			expect(widthAt("roads_minor", "line-width", zoom, { kind: "minor_road" })).toBeCloseTo(
				6 * pixelsPerMeter(zoom),
				0
			)
		}
	})

	test("wider tagged roads and multi-lane arterials route to wider camera-only buckets", () => {
		const zoom = 20
		const service = widthAt("roads_minor_service", "line-width", zoom, { kind: "minor_road", kind_detail: "service" })
		const secondary = widthAt("roads_major", "line-width", zoom, { kind: "major_road", kind_detail: "secondary" })
		const fourLane = widthAt("roads_major", "line-width", zoom, { kind: "major_road", lanes: 4 })
		const boulevard = widthAt("roads_major", "line-width", zoom, { kind: "major_road", width: 21, lanes: 2 })

		expect(service).toBeCloseTo(4 * pixelsPerMeter(zoom), 0)
		expect(secondary).toBeCloseTo(9.5 * pixelsPerMeter(zoom), 0)
		expect(fourLane).toBeCloseTo(13 * pixelsPerMeter(zoom), 0)
		expect(boulevard).toBeCloseTo(18 * pixelsPerMeter(zoom), 0)
	})

	test("every road width and casing gap uses a camera-only expression without per-tile data clamping", () => {
		for (const layer of BaseLayers) {
			if (layer.type !== "line" || !roadClassOf(layer.id)) continue

			const prop = layer.paint?.["line-gap-width"] != null ? "line-gap-width" : "line-width"
			const compiled = styleExpression.createPropertyExpression(layer.paint?.[prop], prop, LINE_WIDTH_SPEC)

			expect(compiled.result).toBe("success")

			if (compiled.result === "success") {
				expect(compiled.value.kind).toBe("camera")
			}
		}
	})

	test("a surface casing's solid width equals its road's body width plus both sidewalk aprons", () => {
		const majorCasing = BaseLayers.find((layer) => layer.id === "roads_major_casing_late")
		expect(majorCasing?.type === "line" ? majorCasing.paint?.["line-gap-width"] : undefined).toBeUndefined()

		for (const zoom of [15, 18, 21]) {
			const properties = { kind: "major_road", kind_detail: "primary" }
			const bodyPx = widthAt("roads_major", "line-width", zoom, properties)
			const casingPx = widthAt("roads_major_casing_late", "line-width", zoom, properties)
			const expectedApronPx = zoom >= 17 ? SIDEWALK_APRON_METERS * pixelsPerMeter(zoom) : 1

			expect(casingPx - bodyPx).toBeCloseTo(2 * expectedApronPx, 1)
		}
	})

	test("highways and major routes maintain legible regional widths at z10–z12", () => {
		expect(widthAt("roads_highway", "line-width", 12, { kind: "highway" })).toBeCloseTo(4, 2)

		expect(widthAt("roads_major", "line-width", 10, { kind: "major_road", kind_detail: "secondary" })).toBeCloseTo(
			1.85,
			2
		)
	})

	test("every road fill and casing layer except rail, trails, aerialways, pistes, and piers takes a ground width", () => {
		const unclassed = BaseLayers.filter(
			(layer) => layer.type === "line" && layer.id.startsWith("roads_") && roadClassOf(layer.id) === null
		).map((layer) => layer.id)

		expect(new Set(unclassed)).toEqual(
			new Set([
				"roads_pier",
				"roads_rail",
				"roads_rail_hatch",
				"roads_rail_tunnel",
				"roads_bridges_rail",
				"roads_bridges_rail_hatch",
				"roads_trails_casing",
				"roads_trails",
				"roads_steps",
				"roads_steps_treads",
				"roads_piste",
				"roads_aerialway",
				"roads_aerialway_ticks",
			])
		)
	})

	test("width-bucket road layers stay continuous across z14 and z15 without a zoom-split gap", () => {
		const overviewSplitLayers = BaseLayers.filter((layer) => layer.type === "line" && layer.id.endsWith("--overview"))
		expect(overviewSplitLayers).toEqual([])

		for (const id of ["roads_highway", "roads_major", "roads_major--wide", "roads_major--boulevard", "roads_minor"]) {
			const layer = BaseLayers.find((entry) => entry.id === id)
			expect(layer).toBeDefined()
			expect(layer?.minzoom ?? 0).toBeLessThanOrEqual(13)
			expect(layer?.maxzoom ?? 24).toBeGreaterThanOrEqual(24)
		}

		for (const [id, properties] of [
			["roads_highway", { kind: "highway" }],
			["roads_major", { kind: "major_road", kind_detail: "primary" }],
			["roads_major", { kind: "major_road", kind_detail: "tertiary" }],
			["roads_minor", { kind: "minor_road" }],
		] as const) {
			const before = widthAt(id, "line-width", 14.99, properties)
			const after = widthAt(id, "line-width", 15.01, properties)
			expect(Math.abs(after - before)).toBeLessThan(0.15)
		}
	})

	test("renderedRoadWidthMeters respects explicit width, lanes, class defaults, and bucket floors", () => {
		expect(renderedRoadWidthMeters({ kind: "major_road", width: 21, lanes: 2 })).toBe(21)
		expect(renderedRoadWidthMeters({ kind: "major_road", lanes: 4 })).toBe(13)
		expect(renderedRoadWidthMeters({ kind: "major_road", kind_detail: "primary" })).toBe(13)
		expect(renderedRoadWidthMeters({ kind: "major_road", kind_detail: "secondary_link", lanes: 1 })).toBe(6.5)
		expect(renderedRoadWidthMeters({ kind: "major_road", is_link: true, lanes: 1 })).toBe(6.5)
		expect(renderedRoadWidthMeters({ kind: "minor_road" })).toBe(6)
		expect(renderedRoadWidthMeters({ kind: "minor_road", lanes: 1 })).toBe(4)
		expect(renderedRoadWidthMeters({ kind: "minor_road", kind_detail: "service" })).toBe(4)
		expect(renderedRoadWidthMeters({ kind: "major_road", lanes: 2 })).toBe(6.5)
		expect(renderedRoadWidthMeters({ kind: "path" })).toBe(3.2)
		expect(renderedRoadWidthMeters({ kind: "rail" })).toBe(0)
	})

	test("paintedRoadWidthMeters returns the exact painted street-zoom bucket width", () => {
		expect(paintedRoadWidthMeters({ kind: "major_road", width: 21, lanes: 2 })).toBe(18)
		expect(paintedRoadWidthMeters({ kind: "major_road", lanes: 5 })).toBe(18)
		expect(paintedRoadWidthMeters({ kind: "major_road", lanes: 4 })).toBe(13)
		expect(paintedRoadWidthMeters({ kind: "major_road", kind_detail: "secondary" })).toBe(9.5)
		expect(paintedRoadWidthMeters({ kind: "major_road", lanes: 2 })).toBe(6)
		expect(paintedRoadWidthMeters({ kind: "minor_road" })).toBe(6)
		expect(paintedRoadWidthMeters({ kind: "minor_road", kind_detail: "service" })).toBe(4)
		expect(paintedRoadWidthMeters({ kind: "major_road", lanes: 1 })).toBe(4)
		expect(paintedRoadWidthMeters({ kind: "rail" })).toBe(0)
	})
})
