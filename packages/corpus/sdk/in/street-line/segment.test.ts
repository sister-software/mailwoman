// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { INStreetLineRefusal, isINSubProvince, segmentINStreetLine } from "#sdk/in/street-line/segment"

describe("segmentINStreetLine", () => {
	it("reads the UPU description's premise number and street", () => {
		expect(segmentINStreetLine("4, Amrita Shergill Road")).toEqual({
			house_number: "4",
			street: "Amrita Shergill Road",
			omitted: 0,
		})

		expect(segmentINStreetLine("32/1, 2nd Main Road, Jayanagar")).toEqual({
			house_number: "32/1",
			street: "2nd Main Road",
			dependent_locality: "Jayanagar",
			omitted: 0,
		})
	})

	it("preserves unit designators and leaves landmark phrases out", () => {
		expect(segmentINStreetLine("Flat 408, Tagore Road Hostel, Tagore Road")).toEqual({
			unit: "Flat 408",
			venue: "Tagore Road Hostel",
			street: "Tagore Road",
			omitted: 0,
		})

		expect(
			segmentINStreetLine("No. 484/2, 1st Floor, Rithvi Tower, Perundurai - Chennimalai Rd., Near LIC Office")
		).toEqual({
			unit: "1st Floor",
			house_number: "484/2",
			venue: "Rithvi Tower",
			street: "Perundurai - Chennimalai Rd",
			omitted: 1,
		})

		expect(segmentINStreetLine("UG-K06,ORION MALL, Dr Rajkumar Rd, Malleshwaram")).toEqual({
			unit: "UG-K06",
			venue: "ORION MALL",
			street: "Dr Rajkumar Rd",
			dependent_locality: "Malleshwaram",
			omitted: 0,
		})

		expect(segmentINStreetLine("Block B, 12-4-56/A, MG Road, Indiranagar")).toEqual({
			unit: "Block B",
			house_number: "12-4-56/A",
			street: "MG Road",
			dependent_locality: "Indiranagar",
			omitted: 0,
		})

		expect(segmentINStreetLine("No. 42/A, 2nd Main Road")).toEqual({
			house_number: "42/A",
			street: "2nd Main Road",
			omitted: 0,
		})

		expect(segmentINStreetLine("Holding 12, Road 4, Uttara")).toEqual({
			house_number: "12",
			street: "Road 4",
			dependent_locality: "Uttara",
			omitted: 0,
		})

		expect(segmentINStreetLine("8-2-293/A, Road No. 12, Banjara Hills")).toEqual({
			house_number: "8-2-293/A",
			street: "Road No. 12",
			dependent_locality: "Banjara Hills",
			omitted: 0,
		})
	})

	it("takes the number a street part opens with, but not a measure or an ordinal in the name", () => {
		expect(segmentINStreetLine("No 14 Muthuvelapa Street")).toEqual({
			house_number: "14",
			street: "Muthuvelapa Street",
			omitted: 0,
		})

		expect(segmentINStreetLine("100 Ft. Vajarahalli Main Road")).toEqual({
			street: "100 Ft. Vajarahalli Main Road",
			omitted: 0,
		})
	})

	it("drops parts that repeat the locality, renamed city aliases, or state abbreviations", () => {
		expect(
			segmentINStreetLine("Hospital Road, Kozhikode, Kerala", { locality: "Kozhikode", region: "Kerala" })
		).toEqual({ street: "Hospital Road", omitted: 0 })

		expect(
			segmentINStreetLine("12, MG Road, Indiranagar, Bangalore, KA", {
				locality: "Bengaluru",
				region: "Karnataka",
			})
		).toEqual({
			house_number: "12",
			street: "MG Road",
			dependent_locality: "Indiranagar",
			omitted: 0,
		})
	})

	it("reads multi-slash premise numbers and up to three stacked planning and sub-locality parts", () => {
		expect(segmentINStreetLine("32/1, 2nd Main Road, 8th Block, Jayanagar")).toEqual({
			house_number: "32/1",
			street: "2nd Main Road",
			dependent_locality: "8th Block, Jayanagar",
			omitted: 0,
		})

		expect(segmentINStreetLine("Bellary Rd, Indra Nagar, Park View Layout, Byatarayanapura")).toEqual({
			street: "Bellary Rd",
			dependent_locality: "Indra Nagar, Park View Layout, Byatarayanapura",
			omitted: 0,
		})

		expect(segmentINStreetLine("239/240/275, Bellary Rd, Yelahanka")).toEqual({
			house_number: "239/240/275",
			street: "Bellary Rd",
			dependent_locality: "Yelahanka",
			omitted: 0,
		})

		expect(segmentINStreetLine("D.No. 1-2-3/4, Park Sarani, Sector 14, Phase 2")).toEqual({
			house_number: "1-2-3/4",
			street: "Park Sarani",
			dependent_locality: "Sector 14, Phase 2",
			omitted: 0,
		})
	})

	it("refuses a line no one reading labels", () => {
		expect(segmentINStreetLine("Nidhin Peter")).toEqual({ refused: INStreetLineRefusal.NoThoroughfare })

		expect(segmentINStreetLine("Chittoor Road Ernakulam Kochi 682018")).toEqual({
			refused: INStreetLineRefusal.PostcodeInLine,
		})

		expect(segmentINStreetLine("5B, Kiadb, Bommasandra Ind. Area, Attibele Hobli, Anekal Taluk")).toEqual({
			refused: INStreetLineRefusal.SubProvinceInLine,
		})

		expect(segmentINStreetLine("318 DB Road Near Axis Bank R.S Puram")).toEqual({
			refused: INStreetLineRefusal.LandmarkInsidePart,
		})

		// A village before the street could be a building or a sub-locality, and the line doesn't say which.
		expect(segmentINStreetLine("Kurumassery, Angamaly Kanakankadavu Road")).toEqual({
			refused: INStreetLineRefusal.PremiseUnread,
		})

		expect(
			segmentINStreetLine(
				"Hudco Colony, Gandhipuram, Dr. Alagappa Chettiar Road, Pappanaickenpalayam, Coimbatore North"
			)
		).toEqual({
			refused: INStreetLineRefusal.PremiseUnread,
		})

		expect(segmentINStreetLine("Bazullah Road, T")).toEqual({ refused: INStreetLineRefusal.SubLocalityUnread })

		expect(segmentINStreetLine("20/24, MORARJEE VELJEE BLDGR 16 KOLBHAT LANE KALBADEVI ROAD")).toEqual({
			refused: INStreetLineRefusal.StreetHoldsNumber,
		})
	})

	it("keeps the numbers a street's name holds", () => {
		expect(segmentINStreetLine("Sector 11 Road")).toEqual({ street: "Sector 11 Road", omitted: 0 })

		expect(segmentINStreetLine("12, NH 48 Highway")).toEqual({
			house_number: "12",
			street: "NH 48 Highway",
			omitted: 0,
		})
	})
})

describe("isINSubProvince", () => {
	it("holds census sub-districts and district designators, and no urban planning blocks or localities", () => {
		expect(isINSubProvince("Thiruvallur Sub-District")).toBe(true)
		expect(isINSubProvince("Purulia-II")).toBe(true)
		expect(isINSubProvince("Savar Upazila")).toBe(true)
		expect(isINSubProvince("Anekal Block")).toBe(true)
		expect(isINSubProvince("8th Block")).toBe(false)
		expect(isINSubProvince("Block B")).toBe(false)
		expect(isINSubProvince("Coimbatore")).toBe(false)
	})
})
