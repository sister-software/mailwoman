// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	buildTreeArchetypes,
	classifyTreeInstance,
	TREE_ARCHETYPE_COUNT,
	TREE_FOLIAGE_PALETTE,
	TREE_VERTEX_STRIDE,
} from "#scene/trees/archetypes"

const VERTEX_FLOATS = TREE_VERTEX_STRIDE / Float32Array.BYTES_PER_ELEMENT

describe("tree archetypes", () => {
	const archetypes = buildTreeArchetypes()

	test("builds eight archetypes with paired low- and high-detail smooth-shaded geometry", () => {
		expect(archetypes).toHaveLength(TREE_ARCHETYPE_COUNT)

		for (let i = 0; i < archetypes.length; i++) {
			const pair = archetypes[i]!
			expect(pair.id).toBe(i)
			expect(pair.low.triangleCount).toBeGreaterThanOrEqual(20)
			expect(pair.low.triangleCount).toBeLessThanOrEqual(45)
			expect(pair.high.triangleCount).toBeGreaterThan(pair.low.triangleCount)
			expect(pair.high.triangleCount).toBeLessThanOrEqual(220)
			expect(pair.low.vertices.length % VERTEX_FLOATS).toBe(0)
			expect(pair.high.vertices.length % VERTEX_FLOATS).toBe(0)
			expect(pair.low.shadowIndexCount).toBeGreaterThan(0)
			expect(pair.low.bodyIndexOffset).toBe(pair.low.shadowIndexCount)
			expect(pair.low.shadowIndexCount + pair.low.bodyIndexCount).toBe(pair.low.indices.length)
			expect(pair.high.shadowIndexCount).toBeGreaterThan(0)
			expect(pair.high.bodyIndexOffset).toBe(pair.high.shadowIndexCount)
			expect(pair.high.shadowIndexCount + pair.high.bodyIndexCount).toBe(pair.high.indices.length)
		}
	})

	test("every detail mesh stands on ground z=0, reaches near z=1, and separates trunk, crown, and shadow masks", () => {
		for (const pair of archetypes) {
			for (const geom of [pair.low, pair.high]) {
				let minZ = Infinity
				let maxZ = -Infinity
				let trunkVertices = 0
				let crownVertices = 0
				let shadowVertices = 0

				for (let i = 0; i < geom.vertices.length; i += VERTEX_FLOATS) {
					const z = geom.vertices[i + 2]!
					const mask = geom.vertices[i + 9]!
					minZ = Math.min(minZ, z)
					maxZ = Math.max(maxZ, z)

					if (mask >= 1.5) {
						shadowVertices++
					} else if (mask < 0.5) {
						trunkVertices++
					} else {
						crownVertices++
					}
				}

				expect(minZ).toBeCloseTo(0, 4)
				expect(maxZ).toBeGreaterThanOrEqual(0.95)
				expect(maxZ).toBeLessThanOrEqual(1.05)
				expect(trunkVertices).toBeGreaterThan(0)
				expect(crownVertices).toBeGreaterThan(0)
				expect(shadowVertices).toBeGreaterThan(0)
			}
		}
	})

	test("classifyTreeInstance keeps untagged temperate parks broadleaf while routing explicit and boreal conifers", () => {
		const coniferSeen = new Set<number>()
		const broadleafSeen = new Set<number>()
		let borealConifers = 0

		for (let i = 0; i < 60; i++) {
			const lon = -73.97 + i * 0.00017
			const lat = 40.66 + (i % 7) * 0.00013
			const evergreen = classifyTreeInstance(lon, lat, 14, 6, "needleleaved")
			expect([6, 7]).toContain(evergreen.archetype)
			expect(evergreen.paletteIndex).toBeGreaterThanOrEqual(6)
			expect(evergreen.paletteIndex).toBeLessThan(TREE_FOLIAGE_PALETTE.length)
			coniferSeen.add(evergreen.archetype)

			// Tall untagged canopy trees at New York latitude (40.66° N) stay strictly broadleaf.
			const brooklynCanopy = classifyTreeInstance(lon, lat, 22, 9, null)
			expect([0, 1, 2, 3, 4]).toContain(brooklynCanopy.archetype)
			expect(brooklynCanopy.paletteIndex).toBeGreaterThanOrEqual(0)
			expect(brooklynCanopy.paletteIndex).toBeLessThan(5)
			broadleafSeen.add(brooklynCanopy.archetype)

			// Untagged boreal forest (60° N) receives a conifer majority.
			const boreal = classifyTreeInstance(lon, 60.2 + (i % 7) * 0.001, 18, 6, null)

			if (boreal.archetype >= 6) {
				borealConifers++
			}
		}

		expect(coniferSeen.size).toBe(2)
		expect(broadleafSeen.size).toBeGreaterThanOrEqual(4)
		expect(borealConifers).toBeGreaterThan(25)
	})

	test("preserves CHM-measured 8 m x 5 m dimensions and lowers Maui palm share inside forest polygons", () => {
		const chmMeasured = classifyTreeInstance(-73.968, 40.663, 8, 5, null, false, true)
		expect(chmMeasured.heightScale).toBe(1)
		expect(chmMeasured.crownScale).toBe(1)

		let forestPalms = 0
		let streetPalms = 0

		for (let i = 0; i < 200; i++) {
			const lon = -156.25 + (i % 20) * 0.0011
			const lat = 20.82 + Math.floor(i / 20) * 0.0013

			if (classifyTreeInstance(lon, lat, 16, 7, null, true, true).archetype === 5) {
				forestPalms++
			}

			if (classifyTreeInstance(lon, lat, 16, 7, null, false, true).archetype === 5) {
				streetPalms++
			}
		}

		expect(forestPalms).toBeLessThan(streetPalms)
		expect(forestPalms).toBeLessThan(24)
	})
})
