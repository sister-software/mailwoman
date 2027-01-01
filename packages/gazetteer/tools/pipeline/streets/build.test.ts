// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LayerTier } from "@mailwoman/license/publication"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { parseStreetIndex, parseStreetLayerManifest } from "@mailwoman/resolver-wof-sqlite/labels/street/manifest"
import { describe, expect, it } from "vitest"

import { contributingLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import type { StreetBuildAdapter } from "#tools/pipeline/streets/adapter"
import {
	buildStreetSource,
	lookupStreetAdapter,
	STREET_BUILD_ADAPTER_IDS,
	STREET_LAYER_CAPABILITIES,
} from "#tools/pipeline/streets/build"
import { makeSyntheticCandidateDB } from "#tools/pipeline/streets/test-kit"

function makeSyntheticAdapter(
	country: string,
	regionMap: Readonly<
		Record<string, { subdivision: string | null; street: string; cross: string; lat: number; lon: number }>
	>
): StreetBuildAdapter {
	return {
		id: `synthetic-${country.toLowerCase()}`,
		country,
		source: `synthetic:${country.toLowerCase()}`,
		defaultRelease: "2026-Q4",
		license: "CC0-1.0",
		attribution: `Synthetic ${country} Register`,
		epistemicStatus: "designated",
		defaultInput: () => "/unused",
		async planRegions(_input, subdivision) {
			const filter = subdivision?.trim().toUpperCase() || null

			return Object.entries(regionMap)
				.filter(
					([region, info]) => !filter || region.toUpperCase() === filter || info.subdivision?.toUpperCase() === filter
				)
				.map(([region, info]) => ({
					region,
					subdivision: info.subdivision,
					filename: info.subdivision ? `${region}.db` : "streets.db",
					async *edges() {
						yield {
							name: info.street,
							startNode: `${region}-n1`,
							endNode: `${region}-n2`,
							start: { lat: info.lat, lon: info.lon },
							middle: { lat: info.lat + 0.0005, lon: info.lon },
							end: { lat: info.lat + 0.001, lon: info.lon },
							meters: 110,
						}

						yield {
							name: info.cross,
							startNode: `${region}-n2`,
							endNode: `${region}-n3`,
							start: { lat: info.lat + 0.001, lon: info.lon },
							middle: { lat: info.lat + 0.001, lon: info.lon + 0.0005 },
							end: { lat: info.lat + 0.001, lon: info.lon + 0.001 },
							meters: 95,
						}
					},
				}))
		},
		layerManifest(region, stamp) {
			return contributingLayerManifest({
				name: `streets-${region.region}-synthetic`,
				version: stamp.release,
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: `Synthetic ${country} Register`,
				source: `synthetic:${country.toLowerCase()}`,
				sourceVintage: stamp.release,
				buildCmd: stamp.buildCmd,
				buildSHA: stamp.buildSHA,
				createdAt: stamp.createdAt,
				spineKeys: { street: { column: "name_key" }, wofID: "place_id", h3: { column: "h3_cell", resolution: 6 } },
			})
		},
	}
}

describe("buildStreetSource", () => {
	it("registers Wave 1 and Wave 2 permissive adapters without KR shipped adapters and refuses unknown ids", () => {
		expect(STREET_BUILD_ADAPTER_IDS).toEqual([
			"au-roads",
			"br-ibge",
			"ca-statcan",
			"ch-swisstopo",
			"es-ign",
			"fi-digiroad",
			"fr-bd-topo",
			"gb-os-open-roads",
			"jp-gsi",
			"mx-inegi",
			"nl-nwb",
			"no-elveg",
			"nz-linz",
			"sg-lta",
			"tw-moi",
			"us-tiger",
			"za-municipal",
		])

		expect(lookupStreetAdapter("gb-os-open-roads").country).toBe("GB")
		expect(lookupStreetAdapter("us-tiger").country).toBe("US")
		expect(lookupStreetAdapter("mx-inegi").country).toBe("MX")
		expect(lookupStreetAdapter("za-municipal").country).toBe("ZA")
		expect(lookupStreetAdapter("nz-linz").country).toBe("NZ")
		expect(STREET_BUILD_ADAPTER_IDS.some((id) => id.startsWith("kr-"))).toBe(false)
		expect(() => lookupStreetAdapter("nonexistent")).toThrow(/Unknown street source adapter/u)
	})

	it("emits schema v2 manifest.json, merges incremental --subdivision runs, and updates streets/index.json with union bbox", async () => {
		await using directory = await temporaryDirectory("streets-build-")
		const candidatePath = directory.path("candidate.db")

		makeSyntheticCandidateDB(candidatePath.toString(), [
			[85_978_479, "US", 40.8, 40.9, -73.2, -73],
			[85_922_583, "US", 34, 34.1, -118.3, -118.2],
			[101_750_367, "GB", 51.4, 51.6, -0.2, 0],
		])

		const usAdapter = makeSyntheticAdapter("US", {
			"us-ny": { subdivision: "US-NY", street: "Astor Ct", cross: "Dietz Ave", lat: 40.863, lon: -73.119 },
			"us-ca": { subdivision: "US-CA", street: "Sunset Blvd", cross: "Vine St", lat: 34.098, lon: -118.326 },
		})

		const gbAdapter = makeSyntheticAdapter("GB", {
			gb: { subdivision: null, street: "Downing Street", cross: "Whitehall", lat: 51.503, lon: -0.127 },
		})

		const indexPath = directory.path("streets", "index.json")
		const usOut = directory.path("streets", "us", "2026-12-10")
		const gbOut = directory.path("streets", "gb", "2026-12-10")

		// First incremental US run: only US-NY.
		const nyResult = await buildStreetSource({
			adapter: usAdapter,
			out: usOut,
			version: "2026-12-10",
			subdivision: "US-NY",
			indexPath,
			candidatePath,
			buildCmd: "mailwoman gazetteer build streets --source us-tiger --subdivision US-NY",
			buildSHA: "abc1234",
			createdAt: "2026-12-10T01:00:00.000Z",
		})

		expect(nyResult.manifest.schemaVersion).toBe(2)
		expect(nyResult.manifest.capabilities).toEqual([...STREET_LAYER_CAPABILITIES])
		expect(nyResult.manifest.regions).toHaveLength(1)

		expect(nyResult.manifest.regions[0]).toMatchObject({
			region: "us-ny",
			subdivision: "US-NY",
			file: {
				path: "streets/us/2026-12-10/us-ny.db",
			},
		})

		expect(nyResult.manifest.regions[0]!.file.bytes).toBeGreaterThan(0)
		expect(nyResult.manifest.regions[0]!.file.sha256).toMatch(/^[0-9a-f]{64}$/u)

		// Second incremental US run: US-CA merges beside US-NY without clobbering it.
		const caResult = await buildStreetSource({
			adapter: usAdapter,
			out: usOut,
			version: "2026-12-10",
			subdivision: "US-CA",
			indexPath,
			candidatePath,
			buildCmd: "mailwoman gazetteer build streets --source us-tiger --subdivision US-CA",
			buildSHA: "abc1234",
			createdAt: "2026-12-10T01:05:00.000Z",
		})

		expect(caResult.manifest.regions.map((region) => region.region)).toEqual(["us-ca", "us-ny"])

		// Whole-country GB build updates the same streets/index.json beside US.
		await buildStreetSource({
			adapter: gbAdapter,
			out: gbOut,
			version: "2026-12-10",
			indexPath,
			candidatePath,
			buildCmd: "mailwoman gazetteer build streets --source gb-os-open-roads",
			buildSHA: "abc1234",
			createdAt: "2026-12-10T01:10:00.000Z",
		})

		const parsedUS = parseStreetLayerManifest(await readLocalJSONFile(usOut("manifest.json")))
		const parsedGB = parseStreetLayerManifest(await readLocalJSONFile(gbOut("manifest.json")))
		const parsedIndex = parseStreetIndex(await readLocalJSONFile(indexPath))

		expect(parsedUS?.regions.map((region) => region.region)).toEqual(["us-ca", "us-ny"])
		expect(parsedGB?.regions.map((region) => region.region)).toEqual(["gb"])
		expect(parsedGB?.regions[0]?.subdivision).toBeNull()
		expect(parsedIndex).not.toBeNull()
		expect(Object.keys(parsedIndex!.countries)).toEqual(["GB", "US"])
		expect(parsedIndex!.countries["US"]?.manifest).toBe("streets/us/2026-12-10/manifest.json")
		expect(parsedIndex!.countries["US"]?.bbox?.minLon).toBeLessThan(-118)
		expect(parsedIndex!.countries["US"]?.bbox?.maxLon).toBeGreaterThan(-74)
		expect(parsedIndex!.countries["GB"]?.manifest).toBe("streets/gb/2026-12-10/manifest.json")
	})
})
