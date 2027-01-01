// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { BuildRecipeName } from "@mailwoman/core/layers"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { createCustomAddressPointsRecipe, DEFAULT_CUSTOMER_LICENSE } from "#data/build/custom-address-points"
import { executeBuild, planBuild } from "#data/install/build"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { CustomerAddressPointDatabaseProvider } from "#geocode/layers/customer-address-points"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("custom-address-points recipe", () => {
	it("builds, installs, activates, reuses, and queries a synthetic FR customer CSV without network access", async () => {
		const dir = fixtures.use(await temporaryDirectory("byod-custom-fr-"))
		const dataRoot = dir.path("root").toString()
		const csvPath = dir.path("customer-fr.csv").toString()
		const mapPath = dir.path("column-map.json").toString()

		await writeLocalTextFile(
			[
				"CUST_ID,NUMERO,VOIE,COMMUNE,CODE_POSTAL,LAT,LON,EXT_PARCEL",
				"FR-SYN-9001,27,Avenue de la Synthese,Fictiville,69099,45.7641,4.8357,PARCEL-42",
			].join("\n"),
			csvPath
		)

		await writeLocalJSONFileAtomically(
			{
				house_number: "NUMERO",
				street: "VOIE",
				locality: "COMMUNE",
				postcode: "CODE_POSTAL",
				lat: "LAT",
				lon: "LON",
				source_record_id: "CUST_ID",
				external_ids: { parcel_id: "EXT_PARCEL" },
			},
			mapPath
		)

		const recipe = createCustomAddressPointsRecipe()

		const report = await planBuild(dataRoot, recipe, {
			countries: ["FR"],
			region: null,
			inputPath: csvPath,
			columnMapPath: mapPath,
			sourceID: "acme-fr-sites",
		})

		expect(report.problems).toEqual([])
		expect(report.prerequisites).toEqual([])
		expect(report.inputs.every((planned) => Boolean(planned.input.localPath))).toBe(true)

		// Runs without passing an HTTP client: local inputs hash directly on disk.
		const first = await executeBuild(report, recipe, {
			builderSHA: "mailwoman@test",
			activate: true,
		})

		expect(first.activatedGeneration).toBe(1)
		expect(first.outputs).toHaveLength(1)

		expect(first.outputs[0]!.manifest).toMatchObject({
			recipe: BuildRecipeName.CustomAddressPoints,
			license: DEFAULT_CUSTOMER_LICENSE,
			observedCountries: ["FR"],
		})

		// Repeat run reuses both the local receipts and the built SQLite artifact.
		const second = await executeBuild(
			await planBuild(dataRoot, recipe, {
				countries: ["FR"],
				region: null,
				inputPath: csvPath,
				columnMapPath: mapPath,
				sourceID: "acme-fr-sites",
			}),
			recipe,
			{ builderSHA: "mailwoman@test", activate: false }
		)

		expect(second.buildID).toBe(first.buildID)
		expect(second.inputs.every((input) => input.reused)).toBe(true)
		expect(second.outputs.every((output) => output.reused)).toBe(true)

		// Open through CustomerAddressPointDatabaseProvider with share-alike refusal active.
		using provider = await CustomerAddressPointDatabaseProvider.create(dataRoot, {
			admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
		})

		const hit = await provider.for("FR").addressPoints?.find({
			street: "Av de la Synthese",
			number: "27",
			postcode: "69099",
			locality: "Fictiville",
			bbox: null,
		})

		expect(hit).toMatchObject({
			lat: 45.7641,
			lon: 4.8357,
			source: "acme-fr-sites",
			sourceRecordID: "FR-SYN-9001",
			externalIDs: { parcel_id: "PARCEL-42" },
		})

		// Unbuilt countries return empty bundles without touching the FR layer.
		expect(provider.for("DE")).toEqual({})
	})

	it("reports missing required flags and nonexistent local files during planBuild", async () => {
		const dir = fixtures.use(await temporaryDirectory("byod-custom-problems-"))
		const recipe = createCustomAddressPointsRecipe()

		const missingFlags = await planBuild(dir.path("root"), recipe, {
			countries: [],
			region: null,
		})

		expect(missingFlags.problems.map((problem) => problem.detail)).toEqual(
			expect.arrayContaining([
				expect.stringContaining("names no country"),
				expect.stringContaining("--input"),
				expect.stringContaining("--column-map"),
			])
		)

		const missingFile = await planBuild(dir.path("root"), recipe, {
			countries: ["US"],
			region: null,
			inputPath: dir.path("does-not-exist.csv").toString(),
			columnMapPath: dir.path("missing-map.json").toString(),
		})

		expect(missingFile.problems.some((problem) => problem.detail.includes("local input file not found"))).toBe(true)
	})
})
