// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { LayerTier, refusalsForPublication } from "@mailwoman/license/publication"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { buildCSVAddressPointsDatabase, parseCustomAddressPointsColumnMap } from "#data/build/csv-database"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("parseCustomAddressPointsColumnMap", () => {
	it("accepts single columns, fallback arrays, and merges flat uprn/usrn/toid shorthand into external_ids", () => {
		const map = parseCustomAddressPointsColumnMap({
			house_number: ["NUM", "BLDG"],
			street: "STREET",
			lat: "LAT",
			lon: "LON",
			unit: "UNIT",
			postcode: "POSTCODE",
			source_record_id: "ID",
			usrn: "USRN_COL",
			toid: "TOID_COL",
			external_ids: { customer_ref: "CUST_REF" },
		})

		expect(map.house_number).toEqual(["NUM", "BLDG"])

		expect(map.external_ids).toEqual({
			usrn: "USRN_COL",
			toid: "TOID_COL",
			customer_ref: "CUST_REF",
		})
	})

	it("rejects missing required fields and unknown keys with clear diagnostics", () => {
		expect(() => parseCustomAddressPointsColumnMap({ street: "STREET", unknown_key: "X" }, "map.json")).toThrow(
			/invalid map\.json/u
		)
	})
})

describe("buildCSVAddressPointsDatabase", () => {
	it("streams quoted commas, multiline fields, UTF-8 BOM, unit preference, and external IDs into keyed lookup.db and detail.db", async () => {
		const dir = fixtures.use(await temporaryDirectory("byod-csv-db-"))
		const csvPath = dir.path("synthetic-fr.csv").toString()
		const layerDir = dir.path("address-points-fr").toString()
		const lookupPath = resolvePath(layerDir, "lookup.db")

		// 100% synthetic fictional French addresses with quoted commas, multiline notes, and BOM.
		const csvText = [
			"\uFEFFREC_ID,NUM,UNIT,RUE,VILLE,CP,LAT,LON,NOTES,REF_A",
			'SYN-FR-001,12,"Appt 1","Rue de la Fiction, Nord","Ville-Exemple",75099,48.8566,2.3522,"Line 1\nLine 2",EXT-101',
			'SYN-FR-002,12,"Appt 2","Rue de la Fiction, Nord","Ville-Exemple",75099,48.8567,2.3523,"Another, quoted note",EXT-102',
			'SYN-FR-BAD,14,,"Rue Invalide","Ville-Exemple",75099,not-a-lat,2.3522,,',
			'SYN-FR-NOSTREET,15,,,"Ville-Exemple",75099,48.8568,2.3524,,',
		].join("\n")

		await writeLocalTextFile(csvText, csvPath)

		const counts = await buildCSVAddressPointsDatabase({
			country: "FR",
			csvPath,
			columnMap: {
				house_number: "NUM",
				street: "RUE",
				unit: "UNIT",
				locality: "VILLE",
				postcode: "CP",
				lat: "LAT",
				lon: "LON",
				source_record_id: "REC_ID",
				external_ids: { customer_ref: "REF_A" },
			},
			strictOptionalColumns: true,
			layerName: "custom-address-points-fr",
			source: "acme-synthetic:fr",
			license: "LicenseRef-Customer-Private",
			attribution: null,
			release: "2026-12-09",
			createdAt: "2026-12-09T00:00:00.000Z",
			buildSHA: "mailwoman@test",
			buildCmd: "mailwoman data build custom-address-points --countries FR",
			sourceSHA256: sha256Hex(csvText),
			sourceFilename: "synthetic-fr.csv",
			sourceSnapshotDate: "2026-12-09",
			transformations: ["mapped synthetic CSV columns"],
			output: layerDir,
		})

		expect(counts).toEqual({
			total: 4,
			written: 2,
			badCoord: 1,
			missingAddress: 1,
		})

		using lookup = openAddressLayerLookup(layerDir, "FR")

		const hitUnit2 = await lookup.find({
			street: "Rue de la Fiction, Nord",
			number: "12",
			unit: "Appt 2",
			postcode: "75099",
			locality: "Ville-Exemple",
			bbox: null,
		})

		expect(hitUnit2).toMatchObject({
			lat: 48.8567,
			lon: 2.3523,
			source: "acme-synthetic:fr",
			sourceRecordID: "SYN-FR-002",
			externalIDs: { customer_ref: "EXT-102" },
			unitMatched: true,
		})

		// A query with no unit falls back to a matching rooftop row at the building.
		const hitDefault = await lookup.find({
			street: "Rue de la Fiction, Nord",
			number: "12",
			postcode: "75099",
			bbox: null,
		})

		expect(hitDefault?.sourceRecordID).toBe("SYN-FR-001")

		// Verify the sealed lookup database records a private layer_manifest that refuses publication.
		using db = new DatabaseClient<layerschemadatabase>(lookupPath, { readOnly: true })
		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "custom-address-points-fr",
			tier: LayerTier.Private,
			license: "LicenseRef-Customer-Private",
			source: "acme-synthetic:fr",
			sourceURL: null,
			sourceFilename: "synthetic-fr.csv",
		})

		expect(
			refusalsForPublication([
				{ name: manifest.name, tier: manifest.tier, license: manifest.license, publishedAs: "address-points-fr.db" },
			])
		).toHaveLength(1)
	})

	it("reports missing mapped CSV columns with observed headers before inserting rows", async () => {
		const dir = fixtures.use(await temporaryDirectory("byod-csv-missing-"))
		const csvPath = dir.path("bad-header.csv").toString()
		const dbPath = dir.path("out.db").toString()

		await writeLocalTextFile("A,B,C\n1,2,3\n", csvPath)

		await expect(
			buildCSVAddressPointsDatabase({
				country: "US",
				csvPath,
				columnMap: { house_number: "NUM", street: "STREET", lat: "LAT", lon: "LON" },
				strictOptionalColumns: true,
				layerName: "custom-address-points-us",
				source: "custom:us",
				license: "LicenseRef-Customer-Private",
				attribution: null,
				release: "2026-12-09",
				createdAt: "2026-12-09T00:00:00.000Z",
				buildSHA: "mailwoman@test",
				buildCmd: "test",
				sourceSHA256: "a".repeat(64),
				sourceFilename: "bad-header.csv",
				sourceSnapshotDate: "2026-12-09",
				transformations: [],
				output: dbPath,
			})
		).rejects.toThrow(/missing mapped CSV column\(s\):.*Observed header columns: A, B, C/u)
	})
})
