// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	buildTreeArchetypes,
	classifyTreeInstance,
	TREE_ARCHETYPE_COUNT,
	TREE_FOLIAGE_PALETTE,
	TREE_VERTEX_FLOATS,
	TreeArchetypeID,
} from "#scene/trees/archetypes"

describe("tree archetypes", () => {
	const archetypes = buildTreeArchetypes()

	test("builds six archetypes with paired low- and high-detail geometry", () => {
		expect(archetypes).toHaveLength(TREE_ARCHETYPE_COUNT)

		for (let i = 0; i < archetypes.length; i++) {
			const pair = archetypes[i]!
			expect(pair.id).toBe(i)
			expect(pair.low.triangleCount).toBeGreaterThanOrEqual(12)
			expect(pair.low.triangleCount).toBeLessThanOrEqual(24)
			expect(pair.high.triangleCount).toBeGreaterThan(pair.low.triangleCount)
			expect(pair.high.triangleCount).toBeLessThanOrEqual(80)
			expect(pair.low.vertices).toHaveLength(pair.low.indices.length * TREE_VERTEX_FLOATS)
			expect(pair.high.vertices).toHaveLength(pair.high.indices.length * TREE_VERTEX_FLOATS)
		}
	})

	test("every detail mesh stands on ground z=0, reaches near z=1, and separates trunk and crown masks", () => {
		for (const pair of archetypes) {
			for (const geom of [pair.low, pair.high]) {
				let minZ = Infinity
				let maxZ = -Infinity
				let trunkVertices = 0
				let crownVertices = 0

				for (let i = 0; i < geom.vertices.length; i += TREE_VERTEX_FLOATS) {
					const z = geom.vertices[i + 2]!
					const mask = geom.vertices[i + 9]!
					minZ = Math.min(minZ, z)
					maxZ = Math.max(maxZ, z)

					if (mask < 0.5) {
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
			}
		}
	})

	test("classifyTreeInstance routes explicit conifers to evergreen archetypes and spreads broadleafs across silhouettes", () => {
		const coniferSeen = new Set<number>()
		const broadleafSeen = new Set<number>()

		for (let i = 0; i < 60; i++) {
			const lon = -73.97 + i * 0.00017
			const lat = 40.66 + (i % 7) * 0.00013
			const evergreen = classifyTreeInstance(lon, lat, 14, 6, true)
			expect([TreeArchetypeID.ConiferSpruce, TreeArchetypeID.ConiferCypress]).toContain(evergreen.archetype)
			expect(evergreen.paletteIndex).toBeGreaterThanOrEqual(4)
			expect(evergreen.paletteIndex).toBeLessThan(TREE_FOLIAGE_PALETTE.length)
			coniferSeen.add(evergreen.archetype)

			const street = classifyTreeInstance(lon, lat, 8, 5, false)

			expect([
				TreeArchetypeID.BroadleafOak,
				TreeArchetypeID.BroadleafElm,
				TreeArchetypeID.BroadleafSpreading,
				TreeArchetypeID.BroadleafMound,
			]).toContain(street.archetype)

			expect(street.paletteIndex).toBeGreaterThanOrEqual(0)
			expect(street.paletteIndex).toBeLessThan(4)
			broadleafSeen.add(street.archetype)
		}

		expect(coniferSeen.size).toBe(2)
		expect(broadleafSeen.size).toBe(4)
	})
})
