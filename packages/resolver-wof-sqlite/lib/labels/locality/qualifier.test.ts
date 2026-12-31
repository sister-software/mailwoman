// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	extractCommaClauses,
	extractSlashSegments,
	isGermanPostalCountry,
	parseLocalityQualifier,
	stripIndianSublocalitySuffix,
	stripLocalityQualifierForCountry,
} from "#labels/locality/qualifier"

describe("extractSlashSegments", () => {
	test("extracts all trimmed non-empty slash-separated segments in order", () => {
		expect(extractSlashSegments("Valle de Egüés / Eguesibar")).toEqual(["Valle de Egüés", "Eguesibar"])
		expect(extractSlashSegments("Mutilva / Mutiloa")).toEqual(["Mutilva", "Mutiloa"])
		expect(extractSlashSegments("Kraubath/Mur")).toEqual(["Kraubath", "Mur"])
		expect(extractSlashSegments("A / B / A / C")).toEqual(["A", "B", "C"])
	})

	test("returns empty for inputs without at least two distinct non-empty segments", () => {
		expect(extractSlashSegments("Navarra")).toEqual([])
		expect(extractSlashSegments("Foo / ")).toEqual([])
		expect(extractSlashSegments("Noáin / noáin")).toEqual([])
	})
})

describe("parseLocalityQualifier", () => {
	test("parses German abbreviated bei (`b`, `b.`) and an der (`a d`, `a. d.`, `a.d.`) with retained context", () => {
		expect(parseLocalityQualifier("Borna b Leipzig", "DE")).toEqual({
			base: "Borna",
			placeQualifier: "Leipzig",
			regionName: null,
			germanRegional: false,
		})

		expect(parseLocalityQualifier("Wachau b. Radeberg", "DE")).toEqual({
			base: "Wachau",
			placeQualifier: "Radeberg",
			regionName: null,
			germanRegional: false,
		})

		expect(parseLocalityQualifier("Borsdorf a d Parthe", "DE")).toEqual({
			base: "Borsdorf",
			placeQualifier: "Parthe",
			regionName: null,
			germanRegional: false,
		})

		expect(parseLocalityQualifier("Borsdorf a. d. Parthe", "DE")).toEqual({
			base: "Borsdorf",
			placeQualifier: "Parthe",
			regionName: null,
			germanRegional: false,
		})

		expect(parseLocalityQualifier("Borsdorf a.d. Parthe", "DE")).toEqual({
			base: "Borsdorf",
			placeQualifier: "Parthe",
			regionName: null,
			germanRegional: false,
		})

		expect(parseLocalityQualifier("Hartmannsdorf b Chemnitz, Sachs", "DE")).toEqual({
			base: "Hartmannsdorf",
			placeQualifier: "Chemnitz",
			regionName: "Sachsen",
			germanRegional: false,
		})

		expect(parseLocalityQualifier("Markersdorf b Görlitz, Neiße", "DE")).toEqual({
			base: "Markersdorf",
			placeQualifier: "Görlitz",
			regionName: null,
			germanRegional: false,
		})
	})

	test("parses trailing German regional postal disambiguators and maps unambiguous states", () => {
		expect(parseLocalityQualifier("Chemnitz Sachs", "DE")).toEqual({
			base: "Chemnitz",
			placeQualifier: null,
			regionName: "Sachsen",
			germanRegional: true,
		})

		expect(parseLocalityQualifier("Marienberg Erzgeb", "DE")).toEqual({
			base: "Marienberg",
			placeQualifier: null,
			regionName: "Sachsen",
			germanRegional: true,
		})

		expect(parseLocalityQualifier("Plauen Vogtl", "DE")).toEqual({
			base: "Plauen",
			placeQualifier: null,
			regionName: "Sachsen",
			germanRegional: true,
		})

		expect(parseLocalityQualifier("Görlitz Neiße", "DE")).toEqual({
			base: "Görlitz",
			placeQualifier: null,
			regionName: null,
			germanRegional: true,
		})

		for (const [sample, expectedRegion] of [
			["Münster Westf", "Nordrhein-Westfalen"],
			["Oldenburg Holst", "Schleswig-Holstein"],
			["Weilheim Württ", "Baden-Württemberg"],
			["Weilheim Wuertt", "Baden-Württemberg"],
			["Neustadt Oberbay", "Bayern"],
			["Neustadt Niederbay", "Bayern"],
			["Hof Oberfr", "Bayern"],
			["Alzenau Unterfr", "Bayern"],
			["Ansbach Mittelfr", "Bayern"],
			["Neustadt Pfalz", "Rheinland-Pfalz"],
			["Homburg Saar", "Saarland"],
			["Waren Meckl", "Mecklenburg-Vorpommern"],
			["Zerbst Anhalt", "Sachsen-Anhalt"],
			["Sömmerda Thür", "Thüringen"],
			["Sömmerda Thuer", "Thüringen"],
			["Bernau Brandenb", "Brandenburg"],
			["Freudenstadt Schwarzwald", "Baden-Württemberg"],
			["Simmern Hunsrück", "Rheinland-Pfalz"],
			["Zittau Oberlausitz", "Sachsen"],
			["Königstein Taunus", null],
			["Goslar Harz", null],
			["Kempten Allgäu", null],
			["Erbach Odenw", null],
			["Montabaur Westerw", null],
			["Daun Eifel", null],
			["Düren Rheinl", null],
		] as const) {
			const parsed = parseLocalityQualifier(sample, "DE")
			expect(parsed?.regionName, sample).toBe(expectedRegion)
			expect(parsed?.germanRegional, sample).toBe(true)
		}
	})

	test("bounds German-only disambiguators by country and avoids dangling prepositions", () => {
		expect(isGermanPostalCountry(null)).toBe(true)
		expect(isGermanPostalCountry("DE")).toBe(true)
		expect(isGermanPostalCountry("AT")).toBe(true)
		expect(isGermanPostalCountry("CH")).toBe(true)
		expect(isGermanPostalCountry("US")).toBe(false)
		expect(isGermanPostalCountry("IN")).toBe(false)

		expect(parseLocalityQualifier("Foo b Bar", "US")).toBeNull()
		expect(parseLocalityQualifier("Foo a d Bar", "US")).toBeNull()
		expect(parseLocalityQualifier("Chemnitz Sachs", "US")).toBeNull()
		expect(parseLocalityQualifier("Osterode am Harz", "DE")).toBeNull()
		expect(parseLocalityQualifier("Foo a d", "DE")).toBeNull()
		expect(parseLocalityQualifier("Foo b", "DE")).toBeNull()
	})

	test("preserves non-matching names and abstention inputs unchanged", () => {
		for (const input of [
			"Paris",
			"San Francisco",
			"Frankfurt am Main",
			"New York",
			"North Kellyville",
			"Grantham Farm",
			"totals",
			"소하고 싶습니다",
		]) {
			expect(parseLocalityQualifier(input), input).toBeNull()
			expect(stripLocalityQualifierForCountry(input), input).toBe("")
		}
	})
})

describe("extractCommaClauses", () => {
	test("extracts trimmed clauses of at least three characters", () => {
		expect(extractCommaClauses("Ganganammapet, Tenali")).toEqual(["Ganganammapet", "Tenali"])
		expect(extractCommaClauses("Kilpauk, Kilpauk")).toEqual(["Kilpauk"])
		expect(extractCommaClauses("Clement Town, D. Dun")).toEqual(["Clement Town", "D. Dun"])
		expect(extractCommaClauses("Single Name")).toEqual([])
	})
})

describe("stripIndianSublocalitySuffix", () => {
	test("strips known Indian postal and sublocality trailing designators", () => {
		expect(stripIndianSublocalitySuffix("Palwal H O")).toBe("Palwal")
		expect(stripIndianSublocalitySuffix("Palwal H.O.")).toBe("Palwal")
		expect(stripIndianSublocalitySuffix("Palwal H.O")).toBe("Palwal")
		expect(stripIndianSublocalitySuffix("Tirunelveli Junction")).toBe("Tirunelveli")
		expect(stripIndianSublocalitySuffix("Ambala Cant")).toBe("Ambala")
		expect(stripIndianSublocalitySuffix("Ambala Cantt")).toBe("Ambala")
		expect(stripIndianSublocalitySuffix("Deolali Camp")).toBe("Deolali")
		expect(stripIndianSublocalitySuffix("Vidhyasagar Bus Stop")).toBe("Vidhyasagar")
		expect(stripIndianSublocalitySuffix("Supela Chowk")).toBe("Supela")
		expect(stripIndianSublocalitySuffix("Jaitala Square")).toBe("Jaitala")
		expect(stripIndianSublocalitySuffix("Viyyur Bridge")).toBe("Viyyur")
		expect(stripIndianSublocalitySuffix("Santragachi More")).toBe("Santragachi")
		expect(stripIndianSublocalitySuffix("Tirunelveli Town")).toBe("Tirunelveli")
		expect(stripIndianSublocalitySuffix("Jevargi Road")).toBe("Jevargi")
	})

	test("returns empty for short bases or non-matching suffixes", () => {
		expect(stripIndianSublocalitySuffix("A Road")).toBe("")
		expect(stripIndianSublocalitySuffix("H O")).toBe("")
		expect(stripIndianSublocalitySuffix("North Kellyville")).toBe("")
		expect(stripIndianSublocalitySuffix("Grantham Farm")).toBe("")
	})
})
