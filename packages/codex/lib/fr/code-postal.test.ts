// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	departementForCodePostal,
	departementOfCodePostal,
	FR_OVERSEAS_DOM_COUNTRIES,
	isCodePostal,
	normalizeCodePostal,
	overseasCountryOfCodePostal,
	regionForCodePostal,
} from "#fr"

describe("normalizeCodePostal", () => {
	it("strips an F- prefix and whitespace to the bare five digits", () => {
		expect(normalizeCodePostal("F-75008")).toBe("75008")
		expect(normalizeCodePostal(" 13001 ")).toBe("13001")
	})

	it("returns null for non-codes", () => {
		expect(normalizeCodePostal("7500")).toBeNull()
		expect(normalizeCodePostal("SW1A 1AA")).toBeNull()
		expect(normalizeCodePostal(75_008)).toBeNull()
	})
})

describe("isCodePostal", () => {
	it("accepts five digits only", () => {
		expect(isCodePostal("75008")).toBe(true)
		expect(isCodePostal("7500")).toBe(false)
	})
})

describe("departementOfCodePostal — the clean first-two-digits rule", () => {
	it("maps a metropolitan code to its département by the first two digits", () => {
		expect(departementOfCodePostal("75008")).toBe("75") // Paris
		expect(departementOfCodePostal("13001")).toBe("13") // Bouches-du-Rhône
		expect(departementOfCodePostal("69002")).toBe("69") // Rhône
	})

	it("splits Corsica's shared 20 prefix into 2A / 2B", () => {
		expect(departementOfCodePostal("20000")).toBe("2A") // Ajaccio
		expect(departementOfCodePostal("20090")).toBe("2A")
		expect(departementOfCodePostal("20200")).toBe("2B") // Bastia
		expect(departementOfCodePostal("20600")).toBe("2B")
	})

	it("maps overseas DOM by their three-digit prefix", () => {
		expect(departementOfCodePostal("97110")).toBe("971") // Guadeloupe
		expect(departementOfCodePostal("97400")).toBe("974") // La Réunion
		expect(departementOfCodePostal("97600")).toBe("976") // Mayotte
	})

	it("returns null for a prefix with no département (collectivity / malformed)", () => {
		expect(departementOfCodePostal("97500")).toBeNull() // St-Pierre-et-Miquelon rather than a DOM
		expect(departementOfCodePostal("98800")).toBeNull() // New Caledonia
		expect(departementOfCodePostal("nope")).toBeNull()
	})
})

describe("departementForCodePostal / regionForCodePostal — the postcode→admin chain", () => {
	it("resolves a code through to its département and région", () => {
		expect(departementForCodePostal("75008")?.name).toBe("Paris")
		expect(regionForCodePostal("75008")?.name).toBe("Île-de-France")
		expect(regionForCodePostal("13001")?.name).toBe("Provence-Alpes-Côte d'Azur")
		expect(regionForCodePostal("20000")?.name).toBe("Corse")
	})
})

describe("overseasCountryOfCodePostal", () => {
	it("maps overseas DOM and collectivity postcodes to their ISO 3166-1 alpha-2 codes", () => {
		expect(overseasCountryOfCodePostal("97121")).toBe("GP")
		expect(overseasCountryOfCodePostal("97133")).toBe("BL")
		expect(overseasCountryOfCodePostal("97150")).toBe("MF")
		expect(overseasCountryOfCodePostal("97200")).toBe("MQ")
		expect(overseasCountryOfCodePostal("97300")).toBe("GF")
		expect(overseasCountryOfCodePostal("97425")).toBe("RE")
		expect(overseasCountryOfCodePostal("F-97413")).toBe("RE")
		expect(overseasCountryOfCodePostal("97500")).toBe("PM")
		expect(overseasCountryOfCodePostal("97630")).toBe("YT")
		expect(overseasCountryOfCodePostal("98400")).toBe("TF")
		expect(overseasCountryOfCodePostal("98600")).toBe("WF")
		expect(overseasCountryOfCodePostal("98714")).toBe("PF")
		expect(overseasCountryOfCodePostal("98800")).toBe("NC")
	})

	it("returns null for metropolitan postcodes, Monaco, and non-codes", () => {
		expect(overseasCountryOfCodePostal("75008")).toBeNull()
		expect(overseasCountryOfCodePostal("91000")).toBeNull()
		expect(overseasCountryOfCodePostal("20000")).toBeNull()
		expect(overseasCountryOfCodePostal("98000")).toBeNull()
		expect(overseasCountryOfCodePostal("nope")).toBeNull()
	})

	it("lists the five DOM codes covered by BAN", () => {
		expect(FR_OVERSEAS_DOM_COUNTRIES).toEqual(["GP", "MQ", "GF", "RE", "YT"])
	})
})
