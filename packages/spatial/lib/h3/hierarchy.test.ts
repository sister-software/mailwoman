// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { cellToLatLng, cellToParent, gridDisk, latLngToCell, type H3Cell } from "@sister.software/h3"
import { describe, expect, test } from "vitest"

import {
	aggregatePointsByH3Resolution,
	h3CellInteriorsOverlap,
	h3GeometricOverlappingSubzones,
	h3LineageChildren,
	h3LineageParent,
} from "#h3/hierarchy"
import type { GeoCoordinate } from "#position"

describe("H3 hierarchy semantics and OGC DGGS #108 boundary regression", () => {
	const FINE_CELL = "87390d509ffffff" as H3Cell
	const LINEAGE_PARENT_RES_5 = "85390d53fffffff" as H3Cell
	const CENTER_LOOKUP_RES_5 = "85390d57fffffff" as H3Cell

	test("OGC DGGS #108: distinguishes native cellToParent lineage from center-coordinate latLngToCell lookup", () => {
		const lineageParent = cellToParent(FINE_CELL, 5)
		const [centerLat, centerLon] = cellToLatLng(FINE_CELL)
		const centerParent = latLngToCell(centerLat, centerLon, 5)

		expect(lineageParent).toBe(LINEAGE_PARENT_RES_5)
		expect(centerParent).toBe(CENTER_LOOKUP_RES_5)
		expect(lineageParent).not.toBe(centerParent)

		expect(h3LineageParent(FINE_CELL, 5)).toBe(LINEAGE_PARENT_RES_5)
		expect(h3LineageChildren(LINEAGE_PARENT_RES_5, 7)).toContain(FINE_CELL)
		expect(h3LineageChildren(CENTER_LOOKUP_RES_5, 7)).not.toContain(FINE_CELL)
	})

	test("geometric sub-zone overlap matches independent polygon-interior clipping and differs from index lineage", () => {
		// Both res-5 cells have positive geometric interior overlap with FINE_CELL.
		expect(h3CellInteriorsOverlap(LINEAGE_PARENT_RES_5, FINE_CELL)).toBe(true)
		expect(h3CellInteriorsOverlap(CENTER_LOOKUP_RES_5, FINE_CELL)).toBe(true)

		const overlappingUnderLineageParent = h3GeometricOverlappingSubzones(LINEAGE_PARENT_RES_5, 7)
		const overlappingUnderCenterParent = h3GeometricOverlappingSubzones(CENTER_LOOKUP_RES_5, 7)

		expect(overlappingUnderLineageParent).toContain(FINE_CELL)
		expect(overlappingUnderCenterParent).toContain(FINE_CELL)

		// Verify every returned overlapping sub-zone against the independent polygon-clipping reference.
		for (const candidate of overlappingUnderLineageParent) {
			expect(h3CellInteriorsOverlap(LINEAGE_PARENT_RES_5, candidate), candidate).toBe(true)
		}

		// A fine cell sharing only a single boundary vertex with LINEAGE_PARENT_RES_5 has zero interior overlap.
		expect(h3CellInteriorsOverlap(LINEAGE_PARENT_RES_5, "87390d556ffffff")).toBe(false)
		expect(overlappingUnderLineageParent).not.toContain("87390d556ffffff")

		// Verify a distant res-5 cell in ring 2 has zero interior overlap with FINE_CELL.
		const distantCells = gridDisk(LINEAGE_PARENT_RES_5, 2).filter(
			(candidate) => !gridDisk(LINEAGE_PARENT_RES_5, 1).includes(candidate)
		)

		expect(distantCells.length).toBeGreaterThan(0)
		expect(h3CellInteriorsOverlap(distantCells[0]!, FINE_CELL)).toBe(false)
		expect(h3GeometricOverlappingSubzones(distantCells[0]!, 7)).not.toContain(FINE_CELL)
	})

	test("direct target-resolution point aggregation preserves exact input count without boundary double counting", () => {
		const [fineLat, fineLon] = cellToLatLng(FINE_CELL)
		const [parentLat, parentLon] = cellToLatLng(LINEAGE_PARENT_RES_5)
		const [centerParentLat, centerParentLon] = cellToLatLng(CENTER_LOOKUP_RES_5)

		const points: GeoCoordinate[] = [
			{ latitude: fineLat, longitude: fineLon },
			{ latitude: fineLat + 0.001, longitude: fineLon - 0.001 },
			{ latitude: fineLat - 0.001, longitude: fineLon + 0.001 },
			{ latitude: parentLat, longitude: parentLon },
			{ latitude: centerParentLat, longitude: centerParentLon },
		]

		const bucketsRes5 = aggregatePointsByH3Resolution(points, 5)
		const totalRes5 = [...bucketsRes5.values()].reduce((sum, count) => sum + count, 0)

		expect(totalRes5).toBe(points.length)
		// The center of FINE_CELL belongs geographically to CENTER_LOOKUP_RES_5.
		expect(bucketsRes5.get(CENTER_LOOKUP_RES_5)).toBeGreaterThanOrEqual(2)

		// Contrast: summing overlapping geometric sub-zone counts double-counts boundary points.
		const bucketsRes7 = aggregatePointsByH3Resolution(points, 7)
		const ovLineage = new Set(h3GeometricOverlappingSubzones(LINEAGE_PARENT_RES_5, 7))
		const ovCenter = new Set(h3GeometricOverlappingSubzones(CENTER_LOOKUP_RES_5, 7))
		let overlapSum = 0

		for (const [cell, count] of bucketsRes7) {
			if (ovLineage.has(cell)) {
				overlapSum += count
			}

			if (ovCenter.has(cell)) {
				overlapSum += count
			}
		}

		expect(overlapSum).toBeGreaterThan(points.length)
	})
})
