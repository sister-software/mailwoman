// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { multiPolygon, squarePolygon, trianglePolygon } from "@mailwoman/spatial/geometries/shapes"
import { expect, test } from "vitest"

import { representativePoint } from "#sdk/representative-point"

test("representativePoint preserves a finite point", () => {
	expect(representativePoint({ type: "Point", coordinates: [2.35, 48.86] })).toEqual([2.35, 48.86])
})

test("representativePoint averages distinct exterior-ring vertices", () => {
	expect(representativePoint(squarePolygon(0, 0, 2))).toEqual([1, 1])
})

test("representativePoint reads the first polygon of a multipolygon", () => {
	expect(representativePoint(multiPolygon([trianglePolygon([1, 1], [3, 1], [2, 4]).coordinates]))).toEqual([2, 2])
})

test("representativePoint rejects absent, unsupported, and non-finite geometry", () => {
	expect(representativePoint(null)).toBeNull()
	expect(representativePoint({ type: "LineString", coordinates: [] })).toBeNull()
	expect(representativePoint({ type: "Point", coordinates: [Number.NaN, 1] })).toBeNull()
})
