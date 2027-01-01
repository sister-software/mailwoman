// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { createCustomAddressPointsRecipe } from "#data/build/custom-address-points"
import { executeBuild, planBuild } from "#data/install/build"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import {
	CustomerAddressPointDatabaseProvider,
	openCustomerAddressPointDatabases,
} from "#geocode/layers/customer-address-points"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("CustomerAddressPointDatabaseProvider", () => {
	it("returns {} for countries with no active customer layer", async () => {
		const dir = fixtures.use(await temporaryDirectory("customer-ap-empty-"))
		const provider = fixtures.use(await openCustomerAddressPointDatabases(dir.path))

		expect(provider.for("GB")).toEqual({})
		expect(provider.layerDatabases("GB")).toEqual([])
	})

	it("admits LicenseRef-Customer-Private under share-alike refusal and rejects ODbL-1.0", async () => {
		const dir = fixtures.use(await temporaryDirectory("customer-ap-license-"))
		const csvPath = dir.path("points.csv").toString()
		const mapPath = dir.path("map.json").toString()

		await writeLocalTextFile(
			["ID,NUM,STREET,POSTCODE,LAT,LON", "C-1,10,Synthetic Lane,SW1A 9ZZ,51.501,-0.141"].join("\n"),
			csvPath
		)

		await writeLocalJSONFileAtomically(
			{
				house_number: "NUM",
				street: "STREET",
				postcode: "POSTCODE",
				lat: "LAT",
				lon: "LON",
				source_record_id: "ID",
			},
			mapPath
		)

		const recipe = createCustomAddressPointsRecipe()

		const privateRoot = dir.path("private-root").toString()

		await executeBuild(
			await planBuild(privateRoot, recipe, {
				countries: ["GB"],
				region: null,
				inputPath: csvPath,
				columnMapPath: mapPath,
				license: "LicenseRef-Customer-Private",
			}),
			recipe,
			{ builderSHA: "mailwoman@test", activate: true }
		)

		const admitted = fixtures.use(
			await CustomerAddressPointDatabaseProvider.create(privateRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		)

		expect(admitted.for("GB").addressPoints).toBeDefined()
		expect(admitted.layerDatabases("GB")).toHaveLength(1)

		const odblRoot = dir.path("odbl-root").toString()

		await executeBuild(
			await planBuild(odblRoot, recipe, {
				countries: ["GB"],
				region: null,
				inputPath: csvPath,
				columnMapPath: mapPath,
				license: "ODbL-1.0",
			}),
			recipe,
			{ builderSHA: "mailwoman@test", activate: true }
		)

		await expect(
			CustomerAddressPointDatabaseProvider.create(odblRoot, {
				admit: (manifest, path) => assertLayerObligationsAccepted(manifest, path, [ObligationRefusal.ShareAlike]),
			})
		).rejects.toThrow(/ODbL-1\.0 carries share-alike/u)
	})
})
