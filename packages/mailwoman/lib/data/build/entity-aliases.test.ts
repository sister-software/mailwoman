// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { BuildRecipeName, readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { ObligationRefusal, parseDataPolicy } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, describe, expect, it } from "vitest"

import { DEFAULT_CUSTOMER_LICENSE } from "#data/build/custom-address-points"
import { createCustomEntityAliasesRecipe, parseCustomEntityAliasesColumnMap } from "#data/build/entity-aliases"
import { executeBuild, planBuild } from "#data/install/build"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { openCustomerEntityAliasDatabases } from "#geocode/layers/entity-aliases"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("custom-entity-aliases recipe", () => {
	it("builds, installs, activates, reuses, and queries a private campus and store alias CSV without network access", async () => {
		const dir = fixtures.use(await temporaryDirectory("byod-entity-aliases-us-"))
		const dataRoot = dir.path("root").toString()
		const csvPath = dir.path("campus-aliases.csv").toString()
		const mapPath = dir.path("entity-map.json").toString()

		await writeLocalTextFile(
			[
				"SITE_ID,NAME,ALIASES,CATEGORY,BRAND_QID,STREET,LAT,LON",
				"CAMPUS-92,Building 92,Bldg 92|MS Visitor Center,office,Q2283,15010 NE 36th St,47.6423,-122.1369",
				"STORE-042,Acme Flagship Store,Acme #42;Acme Downtown,department_store,,500 Pine St,47.6119,-122.3372",
			].join("\n"),
			csvPath
		)

		await writeLocalJSONFileAtomically(
			{
				name: "NAME",
				aliases: "ALIASES",
				category: "CATEGORY",
				brand_wikidata: "BRAND_QID",
				street: "STREET",
				source_record_id: "SITE_ID",
				lat: "LAT",
				lon: "LON",
			},
			mapPath
		)

		const recipe = createCustomEntityAliasesRecipe()

		const report = await planBuild(dataRoot, recipe, {
			countries: ["US"],
			region: null,
			inputPath: csvPath,
			columnMapPath: mapPath,
			sourceID: "acme:campus-aliases",
		})

		expect(report.problems).toEqual([])
		expect(report.prerequisites).toEqual([])
		expect(report.inputs.every((planned) => Boolean(planned.input.localPath))).toBe(true)

		const first = await executeBuild(report, recipe, {
			builderSHA: "mailwoman@test",
			activate: true,
		})

		expect(first.activatedGeneration).toBe(1)
		expect(first.outputs).toHaveLength(1)

		expect(first.outputs[0]!.manifest).toMatchObject({
			recipe: BuildRecipeName.CustomEntityAliases,
			license: DEFAULT_CUSTOMER_LICENSE,
			observedCountries: ["US"],
		})

		{
			using db = new DatabaseClient<layerschemadatabase>(first.outputs[0]!.path, { readOnly: true })
			const manifest = await readLayerManifest(db)

			expect(manifest.tier).toBe(LayerTier.Private)
			expect(manifest.license).toBe("LicenseRef-Customer-Private")
			expect(manifest.source).toBe("acme:campus-aliases")
		}

		// Repeat run reuses local receipts and the built SQLite artifact.
		const second = await executeBuild(
			await planBuild(dataRoot, recipe, {
				countries: ["US"],
				region: null,
				inputPath: csvPath,
				columnMapPath: mapPath,
				sourceID: "acme:campus-aliases",
			}),
			recipe,
			{ builderSHA: "mailwoman@test", activate: false }
		)

		expect(second.buildID).toBe(first.buildID)
		expect(second.inputs.every((input) => input.reused)).toBe(true)
		expect(second.outputs.every((output) => output.reused)).toBe(true)

		// Open with strict policy (no-share-alike + no-unresolved): LicenseRef-Customer-Private passes.
		using layer = await openCustomerEntityAliasDatabases(dataRoot, undefined, {
			admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, parseDataPolicy("strict")),
		})

		expect(layer.lookup).not.toBeNull()

		const byAlias = layer.lookup!.search({ name: "Bldg 92", exactOnly: true, country: "US" })

		expect(byAlias).toHaveLength(1)

		expect(byAlias[0]).toMatchObject({
			name: "Building 92",
			matchedName: "Bldg 92",
			categoryID: "office",
			brandWikidata: "Q2283",
			gersID: "CAMPUS-92",
			source: "acme:campus-aliases",
			license: "LicenseRef-Customer-Private",
		})

		const bySemicolonAlias = layer.lookup!.search({ name: "Acme Downtown", exactOnly: true, country: "US" })

		expect(bySemicolonAlias).toHaveLength(1)
		expect(bySemicolonAlias[0]?.gersID).toBe("STORE-042")
	})

	it("validates column maps and rejects share-alike licenses under no-share-alike policy", async () => {
		expect(() => parseCustomEntityAliasesColumnMap({ name: "N", lat: "LA", lon: "LO", bogus: "X" })).toThrow(
			/invalid entity-aliases column map/u
		)

		const dir = fixtures.use(await temporaryDirectory("byod-entity-aliases-odbl-"))
		const csvPath = dir.path("entities.csv").toString()
		const mapPath = dir.path("map.json").toString()

		await writeLocalTextFile(["NAME,LAT,LON", "Campus Hub,47.64,-122.13"].join("\n"), csvPath)
		await writeLocalJSONFileAtomically({ name: "NAME", lat: "LAT", lon: "LON" }, mapPath)

		const recipe = createCustomEntityAliasesRecipe()
		const odblRoot = dir.path("odbl-root").toString()

		await executeBuild(
			await planBuild(odblRoot, recipe, {
				countries: ["US"],
				region: null,
				inputPath: csvPath,
				columnMapPath: mapPath,
				license: "ODbL-1.0",
			}),
			recipe,
			{ builderSHA: "mailwoman@test", activate: true }
		)

		await expect(
			openCustomerEntityAliasDatabases(odblRoot, undefined, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/ODbL-1\.0 carries share-alike/u)
	})
})
