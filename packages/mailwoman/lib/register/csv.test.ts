// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { validateAddressRegister } from "#register/audit"
import {
	buildLosslessRegisterDetailDB,
	inferRegisterCSVColumnMap,
	parseRegisterCSVColumnMap,
	RegisterCSVPreset,
} from "#register/csv"
import { readRegisterDetailRows } from "#register/shared"

describe("inferRegisterCSVColumnMap", () => {
	it("infers OpenAddresses headers", () => {
		const inferred = inferRegisterCSVColumnMap([
			"NUMBER",
			"STREET",
			"UNIT",
			"CITY",
			"DISTRICT",
			"REGION",
			"POSTCODE",
			"LON",
			"LAT",
		])

		expect(inferred.preset).toBe(RegisterCSVPreset.OpenAddresses)
		expect(inferred.defaultCountry).toBeNull()

		expect(inferred.columnMap).toEqual({
			house_number: "NUMBER",
			street: "STREET",
			unit: "UNIT",
			locality: "CITY",
			district: "DISTRICT",
			region: "REGION",
			postcode: "POSTCODE",
			lat: "LAT",
			lon: "LON",
		})
	})

	it("infers OS AddressBase Core headers with UTF-8 BOM stripped", () => {
		const inferred = inferRegisterCSVColumnMap([
			"\uFEFFBUILDING_NUMBER",
			"STREET_NAME",
			"SUB_BUILDING",
			"TOWN_NAME",
			"POSTCODE",
			"LATITUDE",
			"LONGITUDE",
			"UPRN",
		])

		expect(inferred.preset).toBe(RegisterCSVPreset.OSAddressBaseCore)
		expect(inferred.defaultCountry).toBe("GB")

		expect(inferred.columnMap).toEqual({
			house_number: "BUILDING_NUMBER",
			street: "STREET_NAME",
			unit: "SUB_BUILDING",
			locality: "TOWN_NAME",
			postcode: "POSTCODE",
			lat: "LATITUDE",
			lon: "LONGITUDE",
			source_record_id: "UPRN",
		})
	})

	it("infers US DOT NAD headers", () => {
		const inferred = inferRegisterCSVColumnMap([
			"Add_Number",
			"St_PreDir",
			"St_Name",
			"St_PosTyp",
			"Inc_Muni",
			"County",
			"State",
			"Zip_Code",
			"Latitude",
			"Longitude",
			"UUID",
			"Placement",
			"AddAuth",
		])

		expect(inferred.preset).toBe(RegisterCSVPreset.NAD)
		expect(inferred.defaultCountry).toBe("US")
		expect(inferred.columnMap.house_number).toBe("Add_Number")
		expect(inferred.columnMap.street).toBe("St_Name")
		expect(inferred.columnMap.locality).toBe("Inc_Muni")
		expect(inferred.columnMap.postcode).toBe("Zip_Code")
		expect(inferred.columnMap.placement).toBe("Placement")
		expect(inferred.columnMap.authority).toBe("AddAuth")
		expect(inferred.columnMap.source_record_id).toBe("UUID")
	})

	it("throws an actionable error when core headers cannot be inferred", () => {
		expect(() => inferRegisterCSVColumnMap(["foo", "bar", "baz"], "mystery.csv")).toThrow(/--column-map/u)
	})
})

describe("parseRegisterCSVColumnMap", () => {
	it("accepts standard address-point keys and optional register metadata keys", () => {
		const parsed = parseRegisterCSVColumnMap({
			house_number: ["ADDR_NO", "BLDG_NO"],
			street: "ROAD",
			lat: "Y_WGS84",
			lon: "X_WGS84",
			district: "PARISH",
			placement: "LOC_TYPE",
			authority: "AGENCY",
			uprn: "UPRN_COL",
		})

		expect(parsed.house_number).toEqual(["ADDR_NO", "BLDG_NO"])
		expect(parsed.district).toBe("PARISH")
		expect(parsed.placement).toBe("LOC_TYPE")
		expect(parsed.authority).toBe("AGENCY")
		expect(parsed.external_ids).toEqual({ uprn: "UPRN_COL" })
	})

	it("rejects missing required fields", () => {
		expect(() => parseRegisterCSVColumnMap({ street: "ROAD" }, "bad.json")).toThrow(/invalid bad\.json/u)
	})
})

describe("buildLosslessRegisterDetailDB", () => {
	it("preserves every dirty CSV row and never collapses >5 missing-coord rows into a (0, 0) stack", async () => {
		await using dir = await temporaryDirectory("register-csv-dirty-")
		const csvPath = dir.path("dirty.csv").toString()
		const detailDBPath = dir.path("detail.db").toString()

		const lines = [
			"NUMBER,STREET,UNIT,CITY,DISTRICT,REGION,POSTCODE,LON,LAT,ID",
			// 2 clean rows
			"100,Main Street,,Madison,Dane,WI,53703,-89.4012,43.0731,rec-1",
			"102,Main Street,Apt 2,Madison,Dane,WI,53703,-89.4015,43.0732,rec-2",
			// 6 rows (> stack threshold 5) with missing or non-numeric coordinates
			"201,Null Coord Ave,,Madison,Dane,WI,53704,,,rec-3",
			"202,Null Coord Ave,,Madison,Dane,WI,53704,N/A,N/A,rec-4",
			"203,Null Coord Ave,,Madison,Dane,WI,53704,not-a-number,43.08,rec-5",
			"204,Null Coord Ave,,Madison,Dane,WI,53704,-89.41,unknown,rec-6",
			"205,Null Coord Ave,,Madison,Dane,WI,53704,,43.08,rec-7",
			"206,Null Coord Ave,,Madison,Dane,WI,53704,-89.41,,rec-8",
			// 1 null-island (0, 0) row
			"300,Null Island Rd,,Madison,Dane,WI,53705,0,0,rec-9",
			// 1 out-of-range coordinate row
			"301,Out Of Range Rd,,Madison,Dane,WI,53705,-200.5,95.5,rec-10",
			// 1 missing street row
			"302,,,Madison,Dane,WI,53705,-89.402,43.074,rec-11",
			// 1 missing house number row
			",No Number Blvd,,Madison,Dane,WI,53705,-89.403,43.075,rec-12",
			// 1 leaked CSV header row with non-numeric coordinates
			"house_number,street_name,,locality,district,region,postcode,lon,lat,source_record_id",
		]

		await writeLocalTextFile(`${lines.join("\n")}\n`, csvPath)

		const staged = await buildLosslessRegisterDetailDB({
			csvPath,
			detailDBPath,
			country: "US",
		})

		expect(staged.preset).toBe(RegisterCSVPreset.OpenAddresses)
		expect(staged.rowCount).toBe(13)

		const report = await validateAddressRegister(detailDBPath, { lookupDBPath: null })

		expect(report.summary.pass).toBe(false)
		expect(report.completeness.totalRecords).toBe(13)
		expect(report.completeness.missingStreetRaw).toBe(1)
		expect(report.completeness.missingNumber).toBe(1)
		expect(report.coordinates.valid).toBe(4)
		expect(report.coordinates.nonFinite).toBe(7)
		expect(report.coordinates.nullIsland).toBe(1)
		expect(report.coordinates.outOfRange).toBe(1)
		expect(report.duplicates.stackedPointsCount).toBe(0)
		expect(report.duplicates.stackedRecordsTotal).toBe(0)
		expect(report.junk.headerLeaks).toBeGreaterThanOrEqual(1)
	})

	it("composes NAD street parts and stages synthetic companion lookup manifest for license checks", async () => {
		await using dir = await temporaryDirectory("register-csv-nad-")
		const csvPath = dir.path("nad.csv").toString()
		const detailDBPath = dir.path("detail.db").toString()
		const lookupDBPath = dir.path("lookup.db").toString()

		const lines = [
			"Add_Number,St_PreDir,St_Name,St_PosTyp,Inc_Muni,County,State,Zip_Code,Latitude,Longitude,UUID,Placement,AddAuth",
			"1600,N,Pennsylvania,Ave,Washington,District of Columbia,DC,20500,38.8977,-77.0365,nad-uuid-1,Structure - Rooftop,DC OCTO",
		]

		await writeLocalTextFile(`${lines.join("\n")}\n`, csvPath)

		const staged = await buildLosslessRegisterDetailDB({
			csvPath,
			detailDBPath,
			lookupDBPath,
			license: "ODbL-1.0",
		})

		expect(staged.preset).toBe(RegisterCSVPreset.NAD)
		expect(staged.country).toBe("US")
		expect(staged.lookupDBPath).toBe(lookupDBPath)

		const { rows } = await readRegisterDetailRows(detailDBPath)

		expect(rows).toHaveLength(1)
		expect(rows[0]?.streetRaw).toBe("N Pennsylvania Ave")
		expect(rows[0]?.number).toBe("1600")
		expect(rows[0]?.country).toBe("US")
		expect(rows[0]?.placement).toBe("Structure - Rooftop")
		expect(rows[0]?.authority).toBe("DC OCTO")

		const report = await validateAddressRegister(detailDBPath, {
			lookupDBPath,
			refuseObligations: [ObligationRefusal.ShareAlike],
		})

		expect(report.summary.pass).toBe(false)
		expect(report.provenance.manifest?.license).toBe("ODbL-1.0")

		expect(report.provenance.obligationFindings.map((finding) => finding.refusal)).toEqual([
			ObligationRefusal.ShareAlike,
		])
	})

	it("supports custom --column-map JSON overrides for non-standard municipal headers", async () => {
		await using dir = await temporaryDirectory("register-csv-custom-")
		const csvPath = dir.path("custom.csv").toString()
		const detailDBPath = dir.path("detail.db").toString()

		const lines = [
			"CIVIC_NO,THOROUGHFARE,MUNICIPALITY,ZIP5,Y_COORD,X_COORD,PARCEL_ID",
			"42,Beacon Street,Boston,02108,42.3578,-71.0636,BOS-42",
		]

		await writeLocalTextFile(`${lines.join("\n")}\n`, csvPath)

		const columnMap = parseRegisterCSVColumnMap({
			house_number: "CIVIC_NO",
			street: "THOROUGHFARE",
			locality: "MUNICIPALITY",
			postcode: "ZIP5",
			lat: "Y_COORD",
			lon: "X_COORD",
			source_record_id: "PARCEL_ID",
		})

		const staged = await buildLosslessRegisterDetailDB({
			csvPath,
			detailDBPath,
			columnMap,
			country: "US",
		})

		expect(staged.preset).toBe("custom")
		expect(staged.rowCount).toBe(1)

		const report = await validateAddressRegister(detailDBPath, { lookupDBPath: null })

		expect(report.summary.pass).toBe(true)
		expect(report.completeness.totalRecords).toBe(1)
		expect(report.coordinates.valid).toBe(1)
	})
})
