// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { LicenseObligation } from "@mailwoman/license/obligations"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { afterAll, describe, expect, it } from "vitest"

import { createCustomEntityAliasesRecipe } from "#data/build/entity-aliases"
import { executeBuild, planBuild } from "#data/install/build"
import { openCustomerEntityAliasDatabases } from "#geocode/layers/entity-aliases"
import { applyEntityTiers } from "#geocode/result/fork-entity"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("openCustomerEntityAliasDatabases", () => {
	it("returns a null lookup when no custom-entity-aliases artifact is active", async () => {
		const dir = fixtures.use(await temporaryDirectory("customer-entity-empty-"))
		const layer = fixtures.use(await openCustomerEntityAliasDatabases(dir.path))

		expect(layer.lookup).toBeNull()
		expect(layer.paths).toEqual([])
	})

	it("gives private custom-entity-aliases precedence ahead of shipped poi.db and build-local OSM layers", async () => {
		const dir = fixtures.use(await temporaryDirectory("customer-entity-precedence-"))
		const dataRoot = dir.path("root").toString()
		const csvPath = dir.path("aliases.csv").toString()
		const mapPath = dir.path("map.json").toString()

		await writeLocalTextFile(
			[
				"ID,NAME,ALIASES,CATEGORY,BRAND_QID,LAT,LON",
				"PRIV-1,Contoso HQ,Contoso Main Campus|Contoso Tower,office,Q999999,47.6423,-122.1369",
			].join("\n"),
			csvPath
		)

		await writeLocalJSONFileAtomically(
			{
				source_record_id: "ID",
				name: "NAME",
				aliases: "ALIASES",
				category: "CATEGORY",
				brand_wikidata: "BRAND_QID",
				lat: "LAT",
				lon: "LON",
			},
			mapPath
		)

		const recipe = createCustomEntityAliasesRecipe()

		await executeBuild(
			await planBuild(dataRoot, recipe, {
				countries: ["US"],
				region: null,
				inputPath: csvPath,
				columnMapPath: mapPath,
				sourceID: "contoso:campus",
			}),
			recipe,
			{ builderSHA: "mailwoman@test", activate: true }
		)

		const privateLayer = fixtures.use(await openCustomerEntityAliasDatabases(dataRoot))

		expect(privateLayer.lookup).not.toBeNull()

		let shippedCalled = 0
		let osmCalled = 0

		const shippedLookup = {
			source: "overture:places",
			license: "CDLA-Permissive-2.0",
			search: () => {
				shippedCalled++

				return [
					{
						name: "Contoso Main Campus",
						categoryID: "office",
						brandWikidata: null,
						latitude: 47,
						longitude: -122,
						country: "US",
						confidence: 0.99,
						gersID: "overture-1",
						distanceM: null,
					},
				]
			},
		}

		const osmLookup = {
			source: "openstreetmap:us",
			license: "ODbL-1.0",
			search: () => {
				osmCalled++

				return [
					{
						name: "Contoso Main Campus",
						categoryID: "office",
						brandWikidata: null,
						latitude: 46,
						longitude: -121,
						country: "US",
						confidence: 0.95,
						gersID: "osm-1",
						distanceM: null,
					},
				]
			},
		}

		const result = {
			lat: null as number | null,
			lon: null as number | null,
			resolution_tier: "admin" as string | null,
			countryCode: null as string | null,
			venue: "Contoso Main Campus" as string | null,
			entity: null,
			admin_coherence: null,
		}

		const roots: AddressNode[] = [
			{ tag: "venue", value: "Contoso Main Campus", start: 0, end: 19, confidence: 1, children: [] },
		]

		applyEntityTiers(result, [], "Contoso Main Campus", roots, {
			privatePOILookup: privateLayer.lookup!,
			poiLookup: shippedLookup,
			osmPOILookup: osmLookup,
			isStreetGeneric: () => false,
		})

		expect(result.lat).toBe(47.6423)
		expect(result.lon).toBe(-122.1369)
		expect(result.resolution_tier).toBe("venue")

		expect(result.entity).toMatchObject({
			name: "Contoso HQ",
			categoryID: "office",
			country: "US",
			source: "contoso:campus",
			license: "LicenseRef-Customer-Private",
			obligations: [],
			brand_wikidata: "Q999999",
			source_record_id: "PRIV-1",
		})

		// Shipped Overture and OSM POI layers were never even consulted once the private alias matched.
		expect(shippedCalled).toBe(0)
		expect(osmCalled).toBe(0)

		// When private misses, shipped Overture stamps CDLA-Permissive-2.0 provenance and skips OSM.
		const fallbackResult = {
			lat: null as number | null,
			lon: null as number | null,
			resolution_tier: "admin" as string | null,
			countryCode: null as string | null,
			venue: "Other Venue" as string | null,
			entity: null,
			admin_coherence: null,
		}

		applyEntityTiers(fallbackResult, [], "Other Venue", [], {
			privatePOILookup: privateLayer.lookup!,
			poiLookup: {
				source: "overture:places",
				license: "CDLA-Permissive-2.0",
				search: () => [
					{
						name: "Other Venue",
						categoryID: "cafe",
						brandWikidata: "Q38076",
						latitude: 47.6,
						longitude: -122.3,
						country: "US",
						confidence: 0.97,
						gersID: "gers-other",
						distanceM: null,
					},
				],
			},
			osmPOILookup: osmLookup,
			isStreetGeneric: () => false,
		})

		expect(fallbackResult.entity).toMatchObject({
			name: "Other Venue",
			source: "overture:places",
			license: "CDLA-Permissive-2.0",
			obligations: [LicenseObligation.Attribution],
			brand_wikidata: "Q38076",
			source_record_id: "gers-other",
		})

		expect(osmCalled).toBe(0)
	})
})
