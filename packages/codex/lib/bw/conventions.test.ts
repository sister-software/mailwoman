// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { formatAddress } from "#address/format"
import { BW_ADDRESSING_CONVENTION, BW_POSTAL_DESIGNATORS, formatBotswanaAddress } from "#bw"
import { designatorsInText, designatorTableFor } from "#designators/tables"
import { AddressingRegime } from "#k-address/types"

describe("Botswana (BW) dual-regime addressing conventions", () => {
	it("formats legacy plot-number-first addresses without duplicating an explicit Plot or Portion prefix", () => {
		expect(
			formatBotswanaAddress(
				{ house_number: "1234", locality: "Gaborone" },
				{ regime: AddressingRegime.Legacy, singleLine: true }
			)
		).toBe("Plot 1234, Gaborone")

		expect(
			formatBotswanaAddress(
				{
					house_number: "PLOT 74770",
					unit: "UNIT 7 MOROJWA MEWS",
					street: "WESTERN COMMERCIAL ROAD",
					dependent_locality: "CBD",
					locality: "GABORONE",
				},
				{ regime: AddressingRegime.Legacy, singleLine: true }
			)
		).toBe("PLOT 74770, UNIT 7 MOROJWA MEWS, WESTERN COMMERCIAL ROAD, CBD, GABORONE")

		expect(
			formatBotswanaAddress(
				{ house_number: "PORTION 1", dependent_locality: "LOBATSE FARMS", country: "BOTSWANA" },
				{ regime: AddressingRegime.Legacy, singleLine: true }
			)
		).toBe("PORTION 1, LOBATSE FARMS, BOTSWANA")
	})

	it("formats ISO 19160-1 K-Address road-name plus building-number addresses", () => {
		expect(
			formatBotswanaAddress(
				{
					street: "Zanzibar Street",
					house_number: "7",
					dependent_locality: "Block 9",
					locality: "Gaborone",
					country: "Botswana",
				},
				{ regime: AddressingRegime.KAddress, singleLine: true }
			)
		).toBe("Zanzibar Street 7, Block 9, Gaborone, Botswana")

		expect(
			formatBotswanaAddress(
				{
					street: "Western Commercial Road",
					house_number: "12-1",
					dependent_locality: "CBD",
					locality: "Gaborone",
				},
				{ regime: AddressingRegime.KAddress }
			)
		).toBe("Western Commercial Road 12-1\nCBD\nGaborone")
	})

	it("keeps active S42 postal formatting through formatAddress", () => {
		expect(
			formatAddress(
				{
					house_number: "7",
					street: "Zanzibar Street",
					dependent_locality: "Block 9",
					locality: "Gaborone",
					country: "Botswana",
				},
				"BW",
				{ singleLine: true }
			)
		).toBe("7 Zanzibar Street, Block 9, Gaborone, Botswana")
	})

	it("records verified primary UPU PAS and S42 SAFD citations and registers Botswana designators", () => {
		expect(BW_ADDRESSING_CONVENTION.postcodePattern).toBeNull()
		expect(BW_ADDRESSING_CONVENTION.postcodePlacement).toBe("absent")
		expect(BW_ADDRESSING_CONVENTION.primaryCitation.url).toContain("bwaEn.pdf")

		expect(BW_ADDRESSING_CONVENTION.s42Record?.sha256).toBe(
			"a70cb45bee8574bbe50dee7ae03f24ac4da4140dc49e802579678b0b6a26479c"
		)

		expect(designatorTableFor("BW")).toBe(BW_POSTAL_DESIGNATORS)

		const matched = designatorsInText("PLOT 74770, UNIT 7, BLOCK 9, P/Bag 1061", BW_POSTAL_DESIGNATORS).map(
			(row) => row.spelling
		)

		expect(matched).toEqual(expect.arrayContaining(["Plot", "Unit", "Block", "Private Bag"]))
	})
})
