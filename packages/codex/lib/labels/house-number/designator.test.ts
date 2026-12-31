// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	splitStreetHouseNumberDesignator,
	splitStreetTrailingHouseNumberPrefix,
	stripLeadingHouseNumberDesignator,
	usesStreetHouseNumberDesignator,
} from "#labels/house-number/designator"

describe("usesStreetHouseNumberDesignator", () => {
	it("returns true for Indonesia and false for countries without street-trailing No./Nomor house numbers", () => {
		expect(usesStreetHouseNumberDesignator("ID")).toBe(true)
		expect(usesStreetHouseNumberDesignator("id")).toBe(true)
		expect(usesStreetHouseNumberDesignator("US")).toBe(false)
		expect(usesStreetHouseNumberDesignator("GB")).toBe(false)
		expect(usesStreetHouseNumberDesignator("FR")).toBe(false)
	})
})

describe("stripLeadingHouseNumberDesignator", () => {
	it("strips leading no./no/nomor/nomer designators while preserving values and unrelated words", () => {
		expect(stripLeadingHouseNumberDesignator("No. 19")).toBe("19")
		expect(stripLeadingHouseNumberDesignator("no.337")).toBe("337")
		expect(stripLeadingHouseNumberDesignator("no 63")).toBe("63")
		expect(stripLeadingHouseNumberDesignator("nomor 57")).toBe("57")
		expect(stripLeadingHouseNumberDesignator("NOMER 12A")).toBe("12A")
		expect(stripLeadingHouseNumberDesignator("No. blok a02 no. 08")).toBe("blok a02 no. 08")
		expect(stripLeadingHouseNumberDesignator("19")).toBe("19")
		expect(stripLeadingHouseNumberDesignator("north")).toBe("north")
		expect(stripLeadingHouseNumberDesignator("no.")).toBe("no.")
	})
})

describe("splitStreetHouseNumberDesignator", () => {
	it("splits Indonesian No./no./Nomor house numbers out of absorbed street spans", () => {
		expect(splitStreetHouseNumberDesignator("Gang Aneka No. 19")).toEqual({
			street: "Gang Aneka",
			number: "19",
		})

		expect(splitStreetHouseNumberDesignator("BTP Blok L No. 436")).toEqual({
			street: "BTP Blok L",
			number: "436",
		})

		expect(splitStreetHouseNumberDesignator("Jalan Ahmad Akuan no.337")).toEqual({
			street: "Jalan Ahmad Akuan",
			number: "337",
		})

		expect(splitStreetHouseNumberDesignator("Jalan Teuku Umar nomor 57")).toEqual({
			street: "Jalan Teuku Umar",
			number: "57",
		})

		expect(splitStreetHouseNumberDesignator("Jalan Pengayoman Ruko Jasper III no.13-15")).toEqual({
			street: "Jalan Pengayoman Ruko Jasper III",
			number: "13-15",
		})

		expect(splitStreetHouseNumberDesignator("Jl Saptamarga Komplek Citradamai 2 No. blok n-6")).toEqual({
			street: "Jl Saptamarga Komplek Citradamai 2",
			number: "blok n-6",
		})

		expect(splitStreetHouseNumberDesignator("Griya Cahaya Masannang 1 No. blok g no. 6")).toEqual({
			street: "Griya Cahaya Masannang 1",
			number: "blok g no. 6",
		})
	})

	it("returns null when no designator, no street stem, or no digit in the tail is present", () => {
		expect(splitStreetHouseNumberDesignator("No. 19")).toBeNull()
		expect(splitStreetHouseNumberDesignator("Jalan Merdeka")).toBeNull()
		expect(splitStreetHouseNumberDesignator("Jalan Merdeka No. Barat")).toBeNull()
	})
})

describe("splitStreetTrailingHouseNumberPrefix", () => {
	it("strips a trailing No./Nomor designator and preserves any partial number prefix", () => {
		expect(splitStreetTrailingHouseNumberPrefix("Jalan Teuku Umar nomor")).toEqual({
			street: "Jalan Teuku Umar",
			numberPrefix: "",
		})

		expect(splitStreetTrailingHouseNumberPrefix("Jl. Raya Kuta No.")).toEqual({
			street: "Jl. Raya Kuta",
			numberPrefix: "",
		})

		expect(splitStreetTrailingHouseNumberPrefix("Kompleks Puri Indah Blok D No. d")).toEqual({
			street: "Kompleks Puri Indah Blok D",
			numberPrefix: "d",
		})

		expect(splitStreetTrailingHouseNumberPrefix("Perumahan Bukit Sahara Lompoe No. blok")).toEqual({
			street: "Perumahan Bukit Sahara Lompoe",
			numberPrefix: "blok",
		})

		expect(splitStreetTrailingHouseNumberPrefix("Jalan Merdeka")).toBeNull()
	})
})
