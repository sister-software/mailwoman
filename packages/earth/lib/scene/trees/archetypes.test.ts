// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { classifyHabitatFoliage, classifyTreeInstance, TREE_FOLIAGE_PALETTE } from "#scene/trees/archetypes"
import {
	decodeFoliagePack,
	encodeFoliagePack,
	FOLIAGE_ARCHETYPE_COUNT,
	FOLIAGE_ARCHETYPE_SLUGS,
	FOLIAGE_VERTEX_STRIDE,
	FoliageArchetypeID,
	FoliageMaterialCode,
	resolveFoliagePackURL,
} from "#scene/trees/foliage-pack"

const VERTEX_FLOATS = FOLIAGE_VERTEX_STRIDE / Float32Array.BYTES_PER_ELEMENT

const CONIFER_ARCHETYPE_IDS = new Set<FoliageArchetypeID>([
	FoliageArchetypeID.Cypress,
	FoliageArchetypeID.DrylandEvergreen,
	FoliageArchetypeID.Larch,
	FoliageArchetypeID.OpenPine,
	FoliageArchetypeID.Spruce,
])

const PALM_ARCHETYPE_IDS = new Set<FoliageArchetypeID>([FoliageArchetypeID.FanPalm, FoliageArchetypeID.FeatherPalm])

describe("MWF1 designer foliage pack and 24-archetype routing", () => {
	test("resolves the content-addressed R2 foliage pack URL and decodes all 24 archetypes with bounds, masks, and shadows", () => {
		expect(resolveFoliagePackURL(new URL("https://tiles.mailwoman.post/"))).toMatch(
			/^https:\/\/tiles\.mailwoman\.post\/foliage\/[0-9a-f]{8,64}-pack\.bin$/u
		)

		const synthetic = FOLIAGE_ARCHETYPE_SLUGS.map((_, i) => ({
			id: i as FoliageArchetypeID,
			vertices: [
				{ px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 1, material: FoliageMaterialCode.TrunkBrown, ao: 0.9 },
				{ px: 0.4, py: 0, pz: 1, nx: 0, ny: 1, nz: 0, material: FoliageMaterialCode.FoliagePalette, ao: 1 },
				{
					px: -0.4,
					py: 0.2,
					pz: 0.6,
					nx: -1,
					ny: 0,
					nz: 0,
					material: FoliageMaterialCode.FoliageVioletAccent,
					ao: 0.85,
				},
			],
			indices: [0, 1, 2],
			naturalAspect: 0.85,
			shadowRadius: 0.45,
			hasTrunk: true,
		}))

		const archetypes = decodeFoliagePack(encodeFoliagePack(synthetic))

		expect(archetypes).toHaveLength(FOLIAGE_ARCHETYPE_COUNT)

		for (let i = 0; i < archetypes.length; i++) {
			const entry = archetypes[i]!
			const geom = entry.geometry
			expect(entry.id).toBe(i)
			expect(entry.slug).toBe(FOLIAGE_ARCHETYPE_SLUGS[i])
			expect(entry.naturalAspect).toBeGreaterThan(0.15)
			expect(entry.naturalAspect).toBeLessThan(3.5)
			expect(geom.vertices.length % VERTEX_FLOATS).toBe(0)
			expect(geom.bodyIndexCount).toBe(3)
			expect(geom.shadowIndexCount).toBeGreaterThan(0)
			expect(geom.bodyIndexOffset).toBe(geom.shadowIndexCount)
			expect(geom.shadowIndexCount + geom.bodyIndexCount).toBe(geom.indices.length)

			let minZ = Infinity
			let maxZ = -Infinity
			let foliageVertices = 0
			let shadowVertices = 0
			let trunkVertices = 0

			for (let v = 0; v < geom.vertices.length; v += VERTEX_FLOATS) {
				const z = geom.vertices[v + 2]!
				const mask = geom.vertices[v + 9]!
				minZ = Math.min(minZ, z)
				maxZ = Math.max(maxZ, z)

				if (mask >= 1.5) {
					shadowVertices++
				} else if (mask < 0.35) {
					trunkVertices++
				} else {
					foliageVertices++
				}
			}

			expect(minZ).toBeCloseTo(0, 3)
			expect(maxZ).toBeGreaterThanOrEqual(0.98)
			expect(maxZ).toBeLessThanOrEqual(1.02)
			expect(foliageVertices).toBeGreaterThan(0)
			expect(shadowVertices).toBeGreaterThan(0)
			expect(trunkVertices).toBeGreaterThan(0)
		}
	})

	test("round-trips MWF1 encoding and decoding with quantized precision", () => {
		const synthetic = FOLIAGE_ARCHETYPE_SLUGS.map((_, i) => ({
			id: i as FoliageArchetypeID,
			vertices: [
				{ px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 1, material: FoliageMaterialCode.TrunkBrown, ao: 0.9 },
				{ px: 0.4, py: 0, pz: 1, nx: 0, ny: 1, nz: 0, material: FoliageMaterialCode.FoliagePalette, ao: 1 },
				{
					px: -0.4,
					py: 0.2,
					pz: 0.6,
					nx: -1,
					ny: 0,
					nz: 0,
					material: FoliageMaterialCode.FoliageVioletAccent,
					ao: 0.85,
				},
			],
			indices: [0, 1, 2],
			naturalAspect: 0.8,
			shadowRadius: 0.4,
			hasTrunk: true,
		}))

		const encoded = encodeFoliagePack(synthetic)
		const decoded = decodeFoliagePack(encoded)

		expect(decoded).toHaveLength(FOLIAGE_ARCHETYPE_COUNT)
		expect(decoded[0]!.naturalAspect).toBeCloseTo(0.8, 4)
		expect(decoded[0]!.geometry.bodyIndexCount).toBe(3)
	})

	test("keeps untagged temperate parks broadleaf while routing conifers, boreal, eucalypt, and water willows", () => {
		const coniferSeen = new Set<number>()
		const broadleafSeen = new Set<number>()
		let borealConifers = 0
		let waterWillows = 0
		let sydneyEucalypts = 0

		for (let i = 0; i < 60; i++) {
			const lon = -73.97 + i * 0.00017
			const lat = 40.66 + (i % 7) * 0.00013
			const evergreen = classifyTreeInstance(lon, lat, 14, 6, "needleleaved")
			expect(CONIFER_ARCHETYPE_IDS.has(evergreen.archetype)).toBe(true)
			expect(evergreen.paletteIndex).toBeLessThan(TREE_FOLIAGE_PALETTE.length)
			coniferSeen.add(evergreen.archetype)

			// Tall untagged canopy trees at New York latitude (40.66° N) stay strictly broadleaf.
			const brooklynCanopy = classifyTreeInstance(lon, lat, 22, 9, null)
			expect(CONIFER_ARCHETYPE_IDS.has(brooklynCanopy.archetype)).toBe(false)
			expect(PALM_ARCHETYPE_IDS.has(brooklynCanopy.archetype)).toBe(false)
			broadleafSeen.add(brooklynCanopy.archetype)

			if (
				classifyTreeInstance(lon, lat, 12, 8, null, false, false, true).archetype ===
				FoliageArchetypeID.WeepingBroadleaf
			) {
				waterWillows++
			}

			// Untagged boreal forest (60° N) receives a conifer majority.
			const boreal = classifyTreeInstance(lon, 60.2 + (i % 7) * 0.001, 18, 6, null)

			if (CONIFER_ARCHETYPE_IDS.has(boreal.archetype)) {
				borealConifers++
			}

			if (
				classifyTreeInstance(151.21 + i * 0.0003, -33.86 + (i % 5) * 0.0002, 16, 9, null).archetype ===
				FoliageArchetypeID.OpenEucalypt
			) {
				sydneyEucalypts++
			}
		}

		expect(coniferSeen.size).toBeGreaterThanOrEqual(3)
		expect(broadleafSeen.size).toBeGreaterThanOrEqual(3)
		expect(borealConifers).toBeGreaterThan(30)
		expect(waterWillows).toBeGreaterThan(10)
		expect(sydneyEucalypts).toBeGreaterThan(20)
	})

	test("preserves CHM-measured dimensions, lowers Maui forest palm share, and routes all habitat kinds", () => {
		const chmMeasured = classifyTreeInstance(-73.968, 40.663, 8, 5, null, false, true)
		expect(chmMeasured.heightScale).toBe(1)

		let forestPalms = 0
		let streetPalms = 0
		let emergents = 0

		for (let i = 0; i < 200; i++) {
			const lon = -156.25 + (i % 20) * 0.0011
			const lat = 20.82 + Math.floor(i / 20) * 0.0013
			const forestCls = classifyTreeInstance(lon, lat, 24, 14, null, true, true)

			if (PALM_ARCHETYPE_IDS.has(forestCls.archetype)) {
				forestPalms++
			}

			if (forestCls.archetype === FoliageArchetypeID.RainforestEmergent) {
				emergents++
			}

			if (PALM_ARCHETYPE_IDS.has(classifyTreeInstance(lon, lat, 16, 7, null, false, true).archetype)) {
				streetPalms++
			}
		}

		expect(forestPalms).toBeLessThan(streetPalms)
		expect(forestPalms).toBeLessThan(26)
		expect(emergents).toBeGreaterThan(25)

		expect(classifyHabitatFoliage("mangrove", -80.93, 25.32).archetype).toBe(FoliageArchetypeID.Mangrove)

		expect(classifyHabitatFoliage("mangrove", -80.93, 25.32, { waterDistanceMeters: 0 }).archetype).toBe(
			FoliageArchetypeID.Mangrove
		)

		expect(classifyHabitatFoliage("mangrove", -80.93, 25.32, { waterDistanceMeters: 6 }).archetype).toBe(
			FoliageArchetypeID.Mangrove
		)

		const inlandMangroveArchetypes = new Set<FoliageArchetypeID>()

		for (let i = 0; i < 40; i++) {
			const inland = classifyHabitatFoliage("mangrove", -81.265 + i * 0.0002, 24.663 + (i % 5) * 0.0002, {
				waterDistanceMeters: 35,
			})

			expect(inland.archetype).not.toBe(FoliageArchetypeID.Mangrove)
			inlandMangroveArchetypes.add(inland.archetype)
		}

		expect(inlandMangroveArchetypes.has(FoliageArchetypeID.TropicalBroadleaf)).toBe(true)

		expect([FoliageArchetypeID.ReedClump, FoliageArchetypeID.TallBunchgrass]).toContain(
			classifyHabitatFoliage("wetland", -80.93, 25.32).archetype
		)

		expect(classifyHabitatFoliage("understory", -122.19, 46.24).archetype).toBe(FoliageArchetypeID.Fern)
	})

	test("clusters forest archetypes into spatially coherent stands and excludes FanPalm from California forests", () => {
		let sameArchetypePairs = 0
		const totalPairs = 160
		let forestPalms = 0
		let urbanPalms = 0

		for (let i = 0; i < totalPairs; i++) {
			const lon = -122.52 + (i % 16) * 0.0018
			const lat = 37.76 + Math.floor(i / 16) * 0.0015
			const a = classifyTreeInstance(lon, lat, 22, 14, null, true, true)
			// ~10 m east of `a` inside the same grove neighborhood.
			const b = classifyTreeInstance(lon + 0.00011, lat, 20, 13, null, true, true)

			if (a.archetype === b.archetype) {
				sameArchetypePairs++
			}

			if (PALM_ARCHETYPE_IDS.has(a.archetype)) {
				forestPalms++
			}

			if (PALM_ARCHETYPE_IDS.has(classifyTreeInstance(lon, lat, 16, 8, null, false, true).archetype)) {
				urbanPalms++
			}
		}

		expect(forestPalms).toBe(0)
		expect(urbanPalms).toBeGreaterThan(5)
		expect(sameArchetypePairs / totalPairs).toBeGreaterThan(0.55)
	})
})
