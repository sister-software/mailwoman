// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	digipinGridCodec,
	getSpatialGridCodec,
	h3GridCodec,
	openLocationCodeGridCodec,
	SPATIAL_GRID_CODECS,
	spatialIDGridCodec,
	SpatialGridShapeType,
	SpatialGridSystem,
} from "#grid"

describe("SpatialGridCodec contract", () => {
	test("registers all four pure-arithmetic spatial grid codecs", () => {
		expect(Object.keys(SPATIAL_GRID_CODECS)).toEqual([
			SpatialGridSystem.H3,
			SpatialGridSystem.OpenLocationCode,
			SpatialGridSystem.DIGIPIN,
			SpatialGridSystem.SpatialID,
		])

		expect(getSpatialGridCodec(SpatialGridSystem.H3)).toBe(h3GridCodec)
		expect(getSpatialGridCodec(SpatialGridSystem.OpenLocationCode)).toBe(openLocationCodeGridCodec)
		expect(getSpatialGridCodec(SpatialGridSystem.DIGIPIN)).toBe(digipinGridCodec)
		expect(getSpatialGridCodec(SpatialGridSystem.SpatialID)).toBe(spatialIDGridCodec)
	})

	test("h3GridCodec decodes, encodes, bounds, and navigates native H3 lineage", () => {
		const cell = "87390d509ffffff"

		expect(h3GridCodec.isValid(cell)).toBe(true)
		expect(h3GridCodec.isValid("not-a-cell")).toBe(false)

		const descriptor = h3GridCodec.decode(cell)

		expect(descriptor.id).toBe(cell)
		expect(descriptor.system).toBe(SpatialGridSystem.H3)
		expect(descriptor.specVersion).toBe("h3-v4")
		expect(descriptor.resolution).toBe(7)
		expect(descriptor.shapeType).toBe(SpatialGridShapeType.Hexagon)
		expect(descriptor.areaMetersSquare).toBeGreaterThan(4_000_000)
		expect(descriptor.areaMetersSquare).toBeLessThan(7_000_000)
		expect(descriptor.center).toHaveLength(2)
		expect(descriptor.altitudeBoundsM).toBeUndefined()
		expect(descriptor.uncertaintyM).toBeGreaterThan(1000)

		// H3 base cell 4 at resolution 0 is a pentagon.
		const pentagon = h3GridCodec.decode("8009fffffffffff")

		expect(pentagon.shapeType).toBe(SpatialGridShapeType.Pentagon)
		expect(pentagon.areaMetersSquare).toBeGreaterThan(2_000_000_000_000)

		const [west, south, east, north] = descriptor.bbox

		expect(west).toBeLessThan(descriptor.center[0])
		expect(east).toBeGreaterThan(descriptor.center[0])
		expect(south).toBeLessThan(descriptor.center[1])
		expect(north).toBeGreaterThan(descriptor.center[1])

		const ring = h3GridCodec.boundary(cell)

		expect(ring.length).toBeGreaterThanOrEqual(6)
		expect(ring[0]).toEqual(ring.at(-1))

		const parent6 = h3GridCodec.parent(cell)

		expect(parent6).toBe("86390d50fffffff")

		const parent5 = h3GridCodec.parent(parent6!)

		expect(parent5).toBe("85390d53fffffff")
		expect(h3GridCodec.children(cell)).toHaveLength(7)

		const encoded = h3GridCodec.encode(descriptor.center[1], descriptor.center[0], { resolution: 7 })

		expect(encoded).toBe(cell)
		expect(() => h3GridCodec.decode("invalid")).toThrow(RangeError)
		expect(() => h3GridCodec.encode(95, 0, { resolution: 7 })).toThrow(RangeError)
		expect(() => h3GridCodec.encode(0, 0, { resolution: 16 })).toThrow(RangeError)
	})

	test("openLocationCodeGridCodec decodes 10-digit and 11-digit full codes with parent/child refinement", () => {
		const code10 = "8FVC9G8F+6X"
		const code11 = "8FVC9G8F+6XQ"

		expect(openLocationCodeGridCodec.isValid(code10)).toBe(true)
		expect(openLocationCodeGridCodec.isValid(code11)).toBe(true)
		expect(openLocationCodeGridCodec.isValid("VFQ6+92P")).toBe(false)

		const desc10 = openLocationCodeGridCodec.decode(code10)

		expect(desc10.id).toBe(code10)
		expect(desc10.system).toBe(SpatialGridSystem.OpenLocationCode)
		expect(desc10.specVersion).toBe("olc-v1")
		expect(desc10.resolution).toBe(10)
		expect(desc10.shapeType).toBe(SpatialGridShapeType.Rectangle)
		expect(desc10.areaMetersSquare).toBeGreaterThan(100)
		expect(desc10.areaMetersSquare).toBeLessThan(200)
		expect(desc10.center[0]).toBeCloseTo(8.5249375, 5)
		expect(desc10.center[1]).toBeCloseTo(47.3655625, 5)
		expect(desc10.altitudeBoundsM).toBeUndefined()
		expect(desc10.uncertaintyM).toBeGreaterThanOrEqual(5)

		const children = openLocationCodeGridCodec.children(code10)

		expect(children).toHaveLength(20)
		expect(children).toContain(code11)
		expect(openLocationCodeGridCodec.parent(code10)).toBeNull()
		expect(openLocationCodeGridCodec.parent(code11)).toBe(code10)
		expect(openLocationCodeGridCodec.children(code11)).toEqual([])

		const ring = openLocationCodeGridCodec.boundary(code10)

		expect(ring).toHaveLength(5)
		expect(ring[0]).toEqual(ring[4])

		expect(openLocationCodeGridCodec.encode(47.36559, 8.524997, { resolution: 10 })).toBe(code10)
		expect(openLocationCodeGridCodec.encode(47.36559, 8.524997, { resolution: 11 })).toBe(code11)
		expect(() => openLocationCodeGridCodec.decode("VFQ6+92P")).toThrow(RangeError)
	})

	test("digipinGridCodec accepts hyphenated display and compact forms and round-trips coordinates", () => {
		const display = "39J-49L-L8T4"
		const compact = "39J49LL8T4"

		expect(digipinGridCodec.isValid(display)).toBe(true)
		expect(digipinGridCodec.isValid(compact)).toBe(true)
		expect(digipinGridCodec.isValid("INVALID")).toBe(false)

		const descriptor = digipinGridCodec.decode(display)

		expect(descriptor.id).toBe(compact)
		expect(descriptor.system).toBe(SpatialGridSystem.DIGIPIN)
		expect(descriptor.specVersion).toBe("digipin-v1")
		expect(descriptor.resolution).toBe(10)
		expect(descriptor.shapeType).toBe(SpatialGridShapeType.Rectangle)
		expect(descriptor.areaMetersSquare).toBeGreaterThan(10)
		expect(descriptor.areaMetersSquare).toBeLessThan(20)
		expect(descriptor.center[0]).toBeCloseTo(77.21303, 4)
		expect(descriptor.center[1]).toBeCloseTo(28.62279, 4)
		expect(descriptor.altitudeBoundsM).toBeUndefined()
		expect(descriptor.uncertaintyM).toBeGreaterThanOrEqual(1)
		expect(digipinGridCodec.parent(compact)).toBeNull()
		expect(digipinGridCodec.children(compact)).toEqual([])

		const encoded = digipinGridCodec.encode(descriptor.center[1], descriptor.center[0])

		expect(encoded).toBe(compact)
		expect(() => digipinGridCodec.encode(51.5, -0.1)).toThrow(RangeError)
		expect(() => digipinGridCodec.decode("000-000-0000")).toThrow(RangeError)
	})

	test("spatialIDGridCodec decodes 3D coordinates, altitude bounds, and 8-voxel octree hierarchy", () => {
		const code = "20/0/931389/412906"

		expect(spatialIDGridCodec.isValid(code)).toBe(true)
		expect(spatialIDGridCodec.isValid("spatial-id:20/0/931389/412906")).toBe(true)
		expect(spatialIDGridCodec.isValid("bad-voxel")).toBe(false)

		const descriptor = spatialIDGridCodec.decode(code)

		expect(descriptor.id).toBe(code)
		expect(descriptor.system).toBe(SpatialGridSystem.SpatialID)
		expect(descriptor.specVersion).toBe("ipa-ouranos-v1.2")
		expect(descriptor.resolution).toBe(20)
		expect(descriptor.shapeType).toBe(SpatialGridShapeType.Prism)
		expect(descriptor.areaMetersSquare).toBeUndefined()
		expect(descriptor.center).toHaveLength(3)
		expect(descriptor.altitudeBoundsM).toEqual([0, 32])
		expect(descriptor.center[2]).toBe(16)

		const parent = spatialIDGridCodec.parent(code)

		expect(parent).toBe("19/0/465694/206453")
		expect(spatialIDGridCodec.children(code)).toHaveLength(8)
		expect(spatialIDGridCodec.parent("0/0/0/0")).toBeNull()

		const encoded = spatialIDGridCodec.encode(descriptor.center[1], descriptor.center[0], {
			resolution: 20,
			altitudeM: 16,
		})

		expect(encoded).toBe(code)

		const polar = spatialIDGridCodec.encode(89.5, 0, { resolution: 10, altitudeM: -100 })

		expect(polar.startsWith("-10/")).toBe(true)
		expect(spatialIDGridCodec.decode(polar).altitudeBoundsM?.[0]).toBeLessThan(0)
	})
})
