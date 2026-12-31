// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { multiPolygon, regularPolygonRing, squarePolygon } from "#geometries/shapes"
import {
	asAreaGeometry,
	fitAreaGeometry,
	isAreaGeometry,
	simplifyAreaGeometry,
	simplifyPlanarRing,
} from "#geometries/simplify"

const square: [number, number][] = [
	[0, 0],
	[0.5, 0.0001],
	[1, 0],
	[1, 1],
	[0, 1],
	[0, 0],
]

describe("simplifyAreaGeometry", () => {
	it("drops a position inside the tolerance and keeps the ring closed", () => {
		const out = simplifyAreaGeometry({ type: "Polygon", coordinates: [square] }, 0.01)
		const ring = (out as { coordinates: number[][][] }).coordinates[0]!

		expect(ring).not.toContainEqual([0.5, 0.0001])
		expect(ring[0]).toEqual(ring.at(-1))
		expect(ring.length).toBeGreaterThanOrEqual(4)
	})

	it("keeps a position outside the tolerance", () => {
		const out = simplifyAreaGeometry({ type: "Polygon", coordinates: [square] }, 0.00001)

		expect((out as { coordinates: number[][][] }).coordinates[0]).toContainEqual([0.5, 0.0001])
	})

	it("keeps a small island's outer ring, and drops a small inner ring", () => {
		const island: [number, number][] = [
			[0, 0],
			[0.001, 0],
			[0.001, 0.001],
			[0, 0.001],
			[0.0005, 0.0005],
			[0, 0],
		]

		const out = simplifyAreaGeometry({ type: "Polygon", coordinates: [island, island] }, 1) as {
			coordinates: number[][][]
		}

		expect(out.coordinates).toHaveLength(1)
		expect(out.coordinates[0]!.length).toBeGreaterThanOrEqual(4)
	})

	it("bounds a densely drawn island that the tolerance collapses, and keeps its ring closed", () => {
		const positions = 200_000

		const island = Array.from({ length: positions + 1 }, (_, step): [number, number] => {
			const angle = ((step % positions) / positions) * 2 * Math.PI

			return [0.01 * Math.cos(angle), 0.01 * Math.sin(angle)]
		})

		const out = simplifyAreaGeometry({ type: "Polygon", coordinates: [island] }, 1) as {
			coordinates: number[][][]
		}

		expect(out.coordinates[0]).toHaveLength(8)
		expect(out.coordinates[0]![0]).toEqual(out.coordinates[0]!.at(-1))
	})

	it("simplifies each polygon of a multipolygon and rounds to the stated precision", () => {
		const out = simplifyAreaGeometry(
			{
				type: "MultiPolygon",
				coordinates: [
					[
						[
							[0.1234567, 0],
							[1, 0],
							[1, 1],
							[0.1234567, 0],
						],
					],
				],
			},
			0
		) as { coordinates: number[][][][] }

		expect(out.coordinates[0]![0]![0]).toEqual([0.12346, 0])
	})
})

describe("asAreaGeometry and fitAreaGeometry", () => {
	it("extracts areal geometries and returns null for points or null", () => {
		const sq = squarePolygon(0, 0, 2)

		expect(isAreaGeometry(sq)).toBe(true)
		expect(asAreaGeometry(sq)).toBe(sq)
		expect(asAreaGeometry({ type: "Point", coordinates: [0, 0] })).toBeNull()
		expect(asAreaGeometry(null)).toBeNull()
	})

	it("coarsens a dense ring and trims small multipolygon parts to fit maxBytes", () => {
		const dense = { type: "Polygon" as const, coordinates: [regularPolygonRing(0, 0, 20, 10_000)] }
		const fitted = fitAreaGeometry(dense, { tolerance: 0.00001, maxBytes: 5000 })

		expect(fitted.coarsened).toBe(true)
		expect(fitted.bytes).toBeLessThanOrEqual(5000)

		const islets = Array.from({ length: 300 }, (_, i) => squarePolygon(i * 0.01, 10, 0.001).coordinates)
		const mainland = squarePolygon(0, 0, 8).coordinates

		const trimmed = fitAreaGeometry(multiPolygon([...islets, mainland]), {
			tolerance: 0.001,
			maxTolerance: 0.05,
			maxBytes: 1000,
		})

		expect(trimmed.coarsened).toBe(true)
		expect(trimmed.bytes).toBeLessThanOrEqual(1000)
		expect(trimmed.geometry.type).toBe("MultiPolygon")
		expect((trimmed.geometry as { coordinates: number[][][][] }).coordinates[0]![0]).toContainEqual([8, 8])
	})
})

describe("simplifyPlanarRing", () => {
	it("drops collinear intermediate points and falls back to the input when tolerance collapses the ring", () => {
		const ring: ReadonlyArray<readonly [number, number]> = [
			[0, 0],
			[5, 0.05],
			[10, 0],
			[10, 10],
			[5, 9.95],
			[0, 10],
		]

		expect(simplifyPlanarRing(ring, 0.5)).toEqual([
			[0, 0],
			[10, 0],
			[10, 10],
			[0, 10],
		])

		expect(simplifyPlanarRing(ring, 100)).toEqual(ring)
		expect(simplifyPlanarRing(ring, 0)).toEqual(ring)
	})
})
