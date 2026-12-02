// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"
import { describe, expect, test } from "vitest"

import {
	BATHYMETRY_CONTOUR_LEVELS,
	BATHYMETRY_CONTOURS_LAYER,
	filterAndSmoothContours,
	lineLengthKm,
	smoothLineString,
} from "#tools/contours"

describe("bathymetry contour helpers", () => {
	test("declares strictly decreasing depth tiers starting at -100 m", () => {
		expect(BATHYMETRY_CONTOUR_LEVELS[0]?.elevationM).toBe(-100)

		for (let index = 1; index < BATHYMETRY_CONTOUR_LEVELS.length; index++) {
			const previous = BATHYMETRY_CONTOUR_LEVELS[index - 1]!
			const current = BATHYMETRY_CONTOUR_LEVELS[index]!

			expect(current.elevationM).toBeLessThan(previous.elevationM)
			expect(current.depthM).toBe(-current.elevationM)
		}
	})

	test("computes great-circle length in kilometers", () => {
		// One degree of longitude along the equator spans about 111.2 km.
		const km = lineLengthKm([
			[0, 0],
			[1, 0],
		])

		expect(km).toBeGreaterThan(110)
		expect(km).toBeLessThan(112)
	})

	test("Chaikin smoothing preserves open endpoints, closed ring closure, and antimeridian jumps", () => {
		const open = smoothLineString(
			[
				[0, 0],
				[1, 0],
				[1, 1],
			],
			1
		)

		expect(open[0]).toEqual([0, 0])
		expect(open.at(-1)).toEqual([1, 1])
		expect(open.length).toBeGreaterThan(3)

		const closed = smoothLineString(
			[
				[0, 0],
				[1, 0],
				[1, 1],
				[0, 1],
				[0, 0],
			],
			1
		)

		expect(closed[0]).toEqual(closed.at(-1))

		const dateline = smoothLineString(
			[
				[179.5, 10],
				[-179.5, 10],
				[-179, 10],
			],
			1
		)

		expect(dateline).toContainEqual([179.5, 10])
		expect(dateline).toContainEqual([-179.5, 10])
	})

	test("filters out micro-loops below a tier's minimum length and annotates kept features for tippecanoe", async () => {
		await using scratch = await temporaryDirectory("contours-filter-")

		const rawPath = resolvePath(scratch.path, "raw.geojsonl")
		const outPath = resolvePath(scratch.path, "filtered.ndjson")

		const lines = [
			// Short 1 km micro-loop at -1000 m (below the 12 km threshold): dropped.
			stringifyJSON({
				type: "Feature",
				properties: { elevation: -1000 },
				geometry: {
					type: "LineString",
					coordinates: [
						[0, 0],
						[0.01, 0],
					],
				},
			}),
			// Long 220 km contour at -2000 m (above the 15 km threshold): kept and smoothed.
			stringifyJSON({
				type: "Feature",
				properties: { elevation: -2000 },
				geometry: {
					type: "LineString",
					coordinates: [
						[10, 0],
						[11, 0],
						[12, 0.5],
					],
				},
			}),
			// Positive elevation contour (+100 m): ignored.
			stringifyJSON({
				type: "Feature",
				properties: { elevation: 100 },
				geometry: {
					type: "LineString",
					coordinates: [
						[0, 0],
						[5, 0],
					],
				},
			}),
		]

		await writeLocalTextFile(lines, rawPath)

		const summary = await filterAndSmoothContours(rawPath, outPath)

		expect(summary).toEqual({ totalRead: 2, keptCount: 1, droppedCount: 1, keptByDepthM: { 2000: 1 } })

		const kept = await Array.fromAsync(
			JSONSpliterator.fromAsync<{
				tippecanoe: { layer: string; minzoom: number }
				properties: { elevationM: number; depthM: number; tier: string }
				geometry: { type: string; coordinates: number[][] }
			}>(outPath)
		)

		expect(kept).toHaveLength(1)
		expect(kept[0]?.tippecanoe).toEqual({ layer: BATHYMETRY_CONTOURS_LAYER, minzoom: 4 })
		expect(kept[0]?.properties).toEqual({ elevationM: -2000, depthM: 2000, tier: "major" })
		expect(kept[0]?.geometry.coordinates.length).toBeGreaterThan(3)
	})
})
