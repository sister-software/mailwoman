// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import { KR_DOMESTIC_COORDINATES_LICENSE } from "#sdk/k-address/normalize"
import {
	KAddressFormat,
	buildKAddressCorpusRow,
	kAddressToAddressRecord,
	parseKAddressGeoJSON,
	readKAddressRecords,
} from "#sdk/k-address/records"
import { useScratchDir } from "#tools/test-kit"

const scratch = useScratchDir("k-address-rollout")

describe("ISO 19160-1 / K-Address corpus schema mapper across BW, MN, ET, TZ, UZ, and KG", () => {
	it("maps dual-regime geocoded records for all six partner countries at build-local tier", () => {
		const samples = [
			{
				country: "BW",
				recordID: "BW-GAB-0001",
				roadName: "Western Commercial Road",
				buildingMainNumber: "0012",
				buildingSubNumber: "0001",
				legacyIdentifier: "Plot 74770",
				nationalGridCode: "5G778WR5+Q3",
				admin4: "CBD",
				admin3: "Gaborone",
				lat: -24.658,
				lon: 25.9077,
				authority: "Botswana Department of Surveys and Mapping",
				expectedKAddress: "Western Commercial Road 12-1, CBD, Gaborone",
				expectedLegacy: "Plot 74770, Western Commercial Road, CBD, Gaborone",
				expectedPostcode: null,
			},
			{
				country: "MN",
				recordID: "MN-UB-0002",
				roadName: "Chingis Avenue",
				buildingMainNumber: "23",
				legacyIdentifier: "2-r khoroo",
				nationalGridCode: "8PV8WW99+93",
				admin4: "2-r khoroo",
				admin2: "Khan-Uul District",
				admin3: "Ulaanbaatar",
				postcode: "17040-0046",
				lat: 47.9185,
				lon: 106.9177,
				authority: "Agency for Land Administration and Management, Geodesy and Cartography",
				expectedKAddress: "Chingis Avenue 23, 2-r khoroo, Khan-Uul District, Ulaanbaatar 17040-0046",
				expectedPostcode: "17040-0046",
			},
			{
				country: "ET",
				recordID: "ET-AA-0003",
				roadName: "Bole Road",
				buildingMainNumber: "14",
				buildingSubNumber: "2",
				legacyIdentifier: "K. 3 W.47 house no 268",
				nationalGridCode: "6GXW2Q92+MX",
				admin4: "Bole Sub-City",
				admin3: "Addis Ababa",
				postcode: "1000",
				lat: 9.0192,
				lon: 38.7525,
				authority: "Addis Ababa City Administration",
				expectedKAddress: "Bole Road 14-2, Bole Sub-City, 1000 Addis Ababa",
				expectedPostcode: "1000",
			},
			{
				country: "TZ",
				recordID: "TZ-DSM-0004",
				roadName: "Samora Avenue",
				buildingMainNumber: "22",
				legacyIdentifier: "Plot 44 Block A",
				nationalGridCode: "6G5X57MJ+H5",
				admin3: "Kivukoni",
				admin2: "Ilala",
				admin1: "Dar es Salaam",
				postcode: "11101",
				lat: -6.8161,
				lon: 39.2804,
				authority: "Tanzania Communications Regulatory Authority",
				expectedKAddress: "22 Samora Avenue, 11101 Kivukoni, Ilala, Dar es Salaam",
				expectedPostcode: "11101",
			},
			{
				country: "UZ",
				recordID: "UZ-TAS-0005",
				roadName: "Amir Temur shohko'chasi",
				alternateRoadName: "пр-т Амира Темура",
				buildingMainNumber: "18",
				unit: "35 xonadon",
				legacyIdentifier: "Chilonzor mahalla",
				nationalGridCode: "8JHF876H+CV",
				admin3: "Toshkent",
				admin2: "Yunusobod tumani",
				admin1: "Toshkent shahri",
				postcode: "100047",
				lat: 41.3111,
				lon: 69.2797,
				authority: "Cadastre Agency of Uzbekistan",
				expectedKAddress: "Amir Temur shohko'chasi 18 35 xonadon, 100047 Toshkent, Yunusobod tumani, Toshkent shahri",
				expectedPostcode: "100047",
			},
			{
				country: "KG",
				recordID: "KG-FRU-0006",
				roadName: "Chuy Avenue",
				alternateRoadName: "Чүй проспектиси",
				buildingMainNumber: "193",
				unit: "apt. 28",
				legacyIdentifier: "7 микрорайон",
				nationalGridCode: "8JJPVHF9+RW",
				admin3: "Bishkek",
				postcode: "720001",
				lat: 42.8746,
				lon: 74.5698,
				authority: "State Agency for Land Resources of Kyrgyzstan",
				expectedKAddress: "Chuy Avenue 193 apt. 28, 720001 Bishkek",
				expectedPostcode: "720001",
			},
		] as const

		for (const sample of samples) {
			const row = buildKAddressCorpusRow(sample)

			expect(row, sample.country).not.toBeNull()
			expect(row!.country).toBe(sample.country)
			expect(row!.tier).toBe(LayerTier.BuildLocal)
			expect(row!.source).toBe(`k-address:${sample.country.toLowerCase()}`)
			expect(row!.regime).toBe("dual")
			expect(row!.rawKAddress).toBe(sample.expectedKAddress)
			expect(row!.rawLegacy).not.toBeNull()
			expect(row!.nationalGridCode).toBe(sample.nationalGridCode)

			if ("expectedLegacy" in sample) {
				expect(row!.rawLegacy).toBe(sample.expectedLegacy)
			}

			expect(row!.addressRecord).not.toBeNull()
			expect(row!.addressRecord!.country).toBe(sample.country)
			expect(row!.addressRecord!.sourceRecordID).toBe(sample.recordID)
			expect(row!.addressRecord!.postcode).toBe(sample.expectedPostcode)
			expect(row!.addressRecord!.status).toBe(AddressLifecycleStatus.Current)
			expect(row!.addressRecord!.streetAliases?.some((alias) => alias.name === sample.legacyIdentifier)).toBe(true)
		}
	})

	it("supports text-only records and object addresses without requiring coordinates", () => {
		const textOnly = buildKAddressCorpusRow({
			country: "BW",
			legacyIdentifier: "Plot 1234",
			admin3: "Gaborone",
		})

		expect(textOnly).not.toBeNull()
		expect(textOnly!.regime).toBe("legacy")
		expect(textOnly!.rawKAddress).toBeNull()
		expect(textOnly!.rawLegacy).toBe("Plot 1234, Gaborone")
		expect(textOnly!.addressRecord).toBeNull()

		const objectAddress = buildKAddressCorpusRow({
			country: "MN",
			objectAddressName: "Sukhbaatar Square Bus Stop",
			buildingMainNumber: "1",
			nationalGridCode: "8PV8WW99+93",
			admin3: "Ulaanbaatar",
			postcode: "14200",
			lat: 47.9185,
			lon: 106.9177,
		})

		expect(objectAddress).not.toBeNull()
		expect(objectAddress!.regime).toBe("k-address")
		expect(objectAddress!.addressRecord?.placement).toBe("object")
		expect(objectAddress!.addressRecord?.streetRaw).toBe("Sukhbaatar Square Bus Stop")
	})

	it("streams CSV and GeoJSON extracts from disk and rejects invalid (0, 0) coordinates", async () => {
		const csvPath = scratch.path("bw-k-address.csv")
		const geojsonPath = scratch.path("tz-k-address.geojson")

		await writeLocalTextFile(
			[
				"address_id,road_name,building_main_no,building_sub_no,plot_no,admin4,admin3,grid_code,lat,lon,status",
				"BW-1,Zanzibar Street,7,,Plot 7001,Block 9,Gaborone,5G778WR5+Q3,-24.6580,25.9077,current",
				"BW-2,Notwane Road,14,2,Plot 4775,Extension 9,Gaborone,5G778WR5+Q3,-24.6610,25.9102,proposed",
			].join("\n"),
			csvPath
		)

		await writeLocalTextFile(
			stringifyJSON({
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						id: "TZ-1",
						geometry: { type: "Point", coordinates: [39.2804, -6.8161] },
						properties: {
							road_name: "Samora Avenue",
							building_main_no: "22",
							postcode: "11101",
							ward: "Kivukoni",
							district: "Ilala",
							region: "Dar es Salaam",
						},
					},
					{
						type: "Feature",
						id: "TZ-ZERO",
						geometry: { type: "Point", coordinates: [0, 0] },
						properties: {
							road_name: "Invalid Origin Road",
							building_main_no: "1",
							ward: "Kivukoni",
						},
					},
				],
			}),
			geojsonPath
		)

		const fromCSV = await Array.fromAsync(
			readKAddressRecords(csvPath, {
				country: "BW",
				format: KAddressFormat.CSV,
				authority: "Botswana DSM",
			})
		)

		expect(fromCSV).toHaveLength(2)
		expect(fromCSV[0]!.rawKAddress).toBe("Zanzibar Street 7, Block 9, Gaborone")
		expect(fromCSV[0]!.rawLegacy).toBe("Plot 7001, Zanzibar Street, Block 9, Gaborone")
		expect(fromCSV[1]!.addressRecord?.number).toBe("14-2")
		expect(fromCSV[1]!.addressRecord?.status).toBe(AddressLifecycleStatus.Reserved)

		const limitedCSV = await Array.fromAsync(readKAddressRecords(csvPath, { country: "BW", limit: 1 }))

		expect(limitedCSV).toHaveLength(1)

		const fromGeoJSON = await Array.fromAsync(readKAddressRecords(geojsonPath, { country: "TZ" }))

		expect(fromGeoJSON).toHaveLength(2)
		expect(fromGeoJSON[0]!.addressRecord).not.toBeNull()
		expect(fromGeoJSON[0]!.addressRecord?.lat).toBeCloseTo(-6.8161, 4)
		// Origin (0, 0) coordinate is rejected on AddressRecord while retaining text-only row inspection.
		expect(fromGeoJSON[1]!.addressRecord).toBeNull()

		expect([...parseKAddressGeoJSON(null, { country: "TZ" })]).toEqual([])
	})

	it("refuses shipped tier without an elected license and refuses KR domestic license on partner countries", () => {
		expect(() =>
			kAddressToAddressRecord({
				country: "BW",
				roadName: "Zanzibar Street",
				buildingMainNumber: "7",
				lat: -24.658,
				lon: 25.9077,
				tier: LayerTier.Shipped,
			})
		).toThrow(/no elected shipped license/u)

		expect(() =>
			buildKAddressCorpusRow({
				country: "MN",
				roadName: "Chingis Avenue",
				buildingMainNumber: "23",
				tier: LayerTier.BuildLocal,
				licenseExpression: KR_DOMESTIC_COORDINATES_LICENSE,
			})
		).toThrow(/not South Korea's/u)
	})
})
