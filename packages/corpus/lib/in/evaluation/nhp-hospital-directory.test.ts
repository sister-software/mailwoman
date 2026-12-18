// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { type INUrbanReference, normalizeINState, readNHPHospitalRecord } from "#in/evaluation/nhp-hospital-directory"

const REFERENCE: INUrbanReference = {
	citiesByKey: new Map([
		["bengaluru", [{ name: "Bengaluru", latitude: 12.9716, longitude: 77.5946 }]],
		["gurugram", [{ name: "Gurugram", latitude: 28.4595, longitude: 77.0266 }]],
		[
			"aurangabad",
			[
				{ name: "Aurangabad", latitude: 19.8762, longitude: 75.3433 },
				{ name: "Aurangabad", latitude: 24.752, longitude: 84.3742 },
			],
		],
	]),
	pinCentroids: new Map([
		["560092", { latitude: 13.0521, longitude: 77.5991 }],
		["122001", { latitude: 28.46, longitude: 77.03 }],
		["431001", { latitude: 19.876, longitude: 75.343 }],
		["824101", { latitude: 24.75, longitude: 84.37 }],
	]),
}

describe("normalizeINState", () => {
	it("normalizes canonical names, abbreviations, and historical spellings", () => {
		expect(normalizeINState("Karnataka")).toBe("Karnataka")
		expect(normalizeINState("KA")).toBe("Karnataka")
		expect(normalizeINState("Orissa")).toBe("Odisha")
		expect(normalizeINState("North Twenty Four Parganas")).toBeNull()
	})
})

describe("readNHPHospitalRecord", () => {
	it("segments a valid urban hospital record and resolves district aliases", () => {
		const record = readNHPHospitalRecord(
			{
				Sr_No: "101",
				Location_Coordinates: "13.0525, 77.5990",
				Address_Original_First_Line: "32/1, 2nd Main Road, Jayanagar",
				State: "Karnataka",
				District: "Bengaluru Urban",
				Town: "0",
				Pincode: "560092",
			},
			REFERENCE
		)

		expect(record).toEqual({
			id: "101",
			stratum: "Karnataka",
			components: {
				house_number: "32/1",
				street: "2nd Main Road",
				dependent_locality: "Jayanagar",
				locality: "Bengaluru",
				region: "Karnataka",
				postcode: "560092",
			},
		})
	})

	it("accepts PIN-verified urban rows when coordinates are absent and resolves historical district aliases", () => {
		const record = readNHPHospitalRecord(
			{
				Sr_No: "102",
				Location_Coordinates: "",
				Address_Original_First_Line: "Plot No. 14, Sohna Road",
				State: "Haryana",
				District: "Gurgaon",
				Town: "0",
				Pincode: "122001",
			},
			REFERENCE
		)

		expect(record).toEqual({
			id: "102",
			stratum: "Haryana",
			components: {
				house_number: "14",
				street: "Sohna Road",
				locality: "Gurugram",
				region: "Haryana",
				postcode: "122001",
			},
		})
	})

	it("disambiguates namesake cities by PIN proximity and refuses coordinates far from the city", () => {
		const bihar = readNHPHospitalRecord(
			{
				Sr_No: "103",
				Location_Coordinates: "24.752, 84.374",
				Address_Original_First_Line: "Station Road",
				State: "Bihar",
				District: "Aurangabad",
				Pincode: "824101",
			},
			REFERENCE
		)

		expect(bihar).toMatchObject({
			id: "103",
			stratum: "Bihar",
			components: { locality: "Aurangabad", postcode: "824101" },
		})

		const outlier = readNHPHospitalRecord(
			{
				Sr_No: "104",
				Location_Coordinates: "19.876, 75.343",
				Address_Original_First_Line: "Station Road",
				State: "Bihar",
				District: "Aurangabad",
				Pincode: "824101",
			},
			REFERENCE
		)

		expect(outlier).toEqual({ refused: "row:coord-far-from-city" })
	})

	it("refuses unverified PINs and non-urban districts", () => {
		expect(
			readNHPHospitalRecord(
				{
					Sr_No: "105",
					Address_Original_First_Line: "12, MG Road",
					State: "Karnataka",
					District: "Bengaluru Urban",
					Pincode: "569999",
				},
				REFERENCE
			)
		).toEqual({ refused: "row:postcode-unverified" })

		expect(
			readNHPHospitalRecord(
				{
					Sr_No: "106",
					Address_Original_First_Line: "12, MG Road",
					State: "Karnataka",
					District: "Kodagu",
					Pincode: "560092",
				},
				REFERENCE
			)
		).toEqual({ refused: "row:non-urban-city" })
	})
})
