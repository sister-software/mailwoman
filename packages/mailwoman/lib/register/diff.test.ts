// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createLayerManifestTable, LayerFreshnessPolicy, writeLayerManifest } from "@mailwoman/core/layers"
import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	type AddressDetailDatabase,
	type AddressDetailTable,
	type AddressLookupDatabase,
	createAddressDetailTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import {
	diffAddressRegisters,
	type GoogleContentPartnersDiffFeatureProperties,
	RegisterDiffProfile,
	type StandardDiffFeatureProperties,
} from "#register/diff"

async function writeDetailDB(path: string, rows: readonly AddressDetailTable[]): Promise<void> {
	using db = new DatabaseClient<AddressDetailDatabase>(path)

	await createAddressDetailTable(db)

	if (rows.length) {
		await db
			.insertInto("address")
			.values([...rows])
			.execute()
	}
}

describe("diffAddressRegisters", () => {
	it("emits added, modified, and retired features under both standard and google-content-partners profiles", async () => {
		await using dir = await temporaryDirectory("register-diff-")
		const prevDetailPath = dir.path("prev", "detail.db").toString()
		const currDetailPath = dir.path("curr", "detail.db").toString()
		const currLookupPath = dir.path("curr", "lookup.db").toString()

		const { makeDirectories } = await import("@mailwoman/platform-node/fs/writers")

		await makeDirectories(dir.path("prev"))
		await makeDirectories(dir.path("curr"))

		const unchangedRow: AddressDetailTable = {
			address_id: 1,
			source_id: 1,
			source_record_id: "r-unchanged",
			country: "FR",
			number: "1",
			unit: null,
			street_raw: "Rue de Rivoli",
			postcode: "75001",
			names: stringifyJSON([{ level: "locality", form: "written", value: "Paris" }]),
			admin_code: "75101",
			lat: 48.8566,
			lon: 2.3522,
			placement: "entrée",
			authority: "BAN",
			status: AddressLifecycleStatus.Current,
			superseded_by: null,
		}

		const modifiedBefore: AddressDetailTable = {
			address_id: 2,
			source_id: 1,
			source_record_id: "r-modified",
			country: "FR",
			number: "10",
			unit: "B",
			street_raw: "Rue Ancienne",
			postcode: "75002",
			names: stringifyJSON([{ level: "locality", form: "written", value: "Paris" }]),
			admin_code: "75102",
			lat: 48.867,
			lon: 2.341,
			placement: "parcelle",
			authority: "BAN",
			status: AddressLifecycleStatus.Current,
			superseded_by: null,
		}

		const modifiedAfter: AddressDetailTable = {
			...modifiedBefore,
			street_raw: "Rue Nouvelle",
			placement: "entrée",
		}

		const retiredRow: AddressDetailTable = {
			address_id: 3,
			source_id: 1,
			source_record_id: "r-retired",
			country: "FR",
			number: "5",
			unit: null,
			street_raw: "Impasse Fermee",
			postcode: "75003",
			names: stringifyJSON([{ level: "locality", form: "written", value: "Paris" }]),
			admin_code: "75103",
			lat: 48.863,
			lon: 2.361,
			placement: "bâtiment",
			authority: "BAN",
			status: AddressLifecycleStatus.Current,
			superseded_by: null,
		}

		const addedRow: AddressDetailTable = {
			address_id: 4,
			source_id: 1,
			source_record_id: "",
			country: "FR",
			number: "22",
			unit: "Apt 4",
			street_raw: "Avenue Victor Hugo",
			postcode: "75116",
			names: stringifyJSON([{ level: "locality", form: "written", value: "Paris" }]),
			admin_code: "75116",
			lat: 48.871,
			lon: 2.287,
			placement: "rooftop",
			authority: "BAN",
			status: AddressLifecycleStatus.Current,
			superseded_by: null,
		}

		await writeDetailDB(prevDetailPath, [unchangedRow, modifiedBefore, retiredRow])
		await writeDetailDB(currDetailPath, [unchangedRow, modifiedAfter, addedRow])

		{
			using lookupDB = new DatabaseClient<AddressLookupDatabase>(currLookupPath)

			await createLayerManifestTable(lookupDB)

			await writeLayerManifest(lookupDB, {
				name: "address-fr",
				version: "2026-12-10",
				schemaVersion: 1,
				tier: LayerTier.Shipped,
				license: "etalab-2.0",
				attribution: "BAN",
				source: "ban:fr",
				sourceVintage: "2026-12",
				sourceSnapshotDate: "2026-12-08",
				buildCmd: "test",
				buildSHA: "abc1234",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				spineKeys: { wofID: "wof_id" },
				createdAt: "2026-12-10T00:00:00.000Z",
				sourceRecords: null,
				countries: ["FR"],
			})
		}

		const standard = await diffAddressRegisters(prevDetailPath, currDetailPath, {
			profile: RegisterDiffProfile.Standard,
			timeStamp: "2026-12-10T12:00:00.000Z",
		})

		expect(standard.snapshotDate).toBe("2026-12-08")

		expect(standard.summary).toEqual({
			previousTotal: 3,
			currentTotal: 3,
			added: 1,
			modified: 1,
			retired: 1,
			unchanged: 1,
		})

		expect(standard.feed.type).toBe("FeatureCollection")
		expect(standard.feed.numberMatched).toBe(3)
		expect(standard.feed.numberReturned).toBe(3)

		const byID = new Map(standard.feed.features.map((feature) => [feature.id, feature]))

		const addedFeature = byID.get("id:4")
		const modifiedFeature = byID.get("src:1:r-modified")
		const retiredFeature = byID.get("src:1:r-retired")

		expect(addedFeature).toBeDefined()
		expect(modifiedFeature).toBeDefined()
		expect(retiredFeature).toBeDefined()
		expect((addedFeature!.properties as StandardDiffFeatureProperties).operation).toBe("added")
		expect(addedFeature!.geometry).toEqual({ type: "Point", coordinates: [2.287, 48.871] })

		const modProps = modifiedFeature!.properties as StandardDiffFeatureProperties

		expect(modProps.operation).toBe("modified")
		expect(modProps.changed_fields).toEqual(["street_raw", "placement"])
		expect(modProps.placement_class).toBe("entrance")
		expect(modProps.snapshot_date).toBe("2026-12-08")

		expect((retiredFeature!.properties as StandardDiffFeatureProperties).operation).toBe("retired")

		const gcp = await diffAddressRegisters(prevDetailPath, currDetailPath, {
			profile: RegisterDiffProfile.GoogleContentPartners,
			timeStamp: "2026-12-10T12:00:00.000Z",
		})

		expect(gcp.profile).toBe("google-content-partners")

		const gcpByOp = new Map(
			gcp.feed.features.map((feature) => [
				(feature.properties as GoogleContentPartnersDiffFeatureProperties).operation,
				feature.properties as GoogleContentPartnersDiffFeatureProperties,
			])
		)

		expect(gcpByOp.get("ADD")).toEqual({
			operation: "ADD",
			source_record_id: "4",
			country: "FR",
			street: "Avenue Victor Hugo",
			house_number: "22",
			unit: "Apt 4",
			postcode: "75116",
			locality: "Paris",
			placement: "rooftop",
			snapshot_date: "2026-12-08",
		})

		expect(gcpByOp.get("UPDATE")).toEqual({
			operation: "UPDATE",
			source_record_id: "r-modified",
			country: "FR",
			street: "Rue Nouvelle",
			house_number: "10",
			unit: "B",
			postcode: "75002",
			locality: "Paris",
			placement: "entrance",
			snapshot_date: "2026-12-08",
		})

		expect(gcpByOp.get("DELETE")).toEqual({
			operation: "DELETE",
			source_record_id: "r-retired",
			country: "FR",
			street: "Impasse Fermee",
			house_number: "5",
			unit: null,
			postcode: "75003",
			locality: "Paris",
			placement: "rooftop",
			snapshot_date: "2026-12-08",
		})
	})
})
