// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The formatter's public surface, over the layout table this package now owns.
 *
 *   Most of what this file used to assert was about the third-party engine's vocabulary —
 *   whether a country's mustache template names `suburb` or `quarter` or neither, whether a
 *   connector survived an empty slot, whether a missing line could be spliced back in afterwards.
 *   Those questions disappear once the order is data.
 *
 *   A layout that declares a `dependent_locality` slot has one.
 *   A line assembled from present values writes no connector around an absent slot.
 *   These tests assert the resulting behavior.
 */

import { describe, expect, it } from "vitest"

import { componentsPresentIn, formatAddress, formatAddressRow, scriptOfComponents } from "#address/format"
import type { ComponentDict } from "#address/render"

const US_ADDRESS: ComponentDict = {
	house_number: "123",
	street: "Main St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
}

describe("formatAddress", () => {
	it("renders a canonical US address as an envelope by default", () => {
		const out = formatAddress(
			{
				house_number: "1600",
				street: "Pennsylvania Ave NW",
				locality: "Washington",
				region: "DC",
				postcode: "20500",
			},
			"US"
		)

		expect(out).toBe("1600 Pennsylvania Ave NW\nWashington, DC 20500")
	})

	it("collapses to a single line when a separator is given", () => {
		const out = formatAddress(
			{
				house_number: "1600",
				street: "Pennsylvania Ave NW",
				locality: "Washington",
				region: "DC",
				postcode: "20500",
			},
			"US",
			{ separator: ", " }
		)

		expect(out).toBe("1600 Pennsylvania Ave NW, Washington, DC 20500")
	})

	it("joins single-line output the way the COUNTRY does, not the way English does", () => {
		const tokyo: ComponentDict = {
			region: "東京都",
			subregion: "千代田区",
			dependent_locality: "丸の内",
			house_number: "1-9-1",
			postcode: "100-0005",
		}

		// A comma join here would print the romanized convention backwards.
		expect(formatAddress(tokyo, "JP", { singleLine: true })).toBe("〒100-0005 東京都千代田区丸の内1-9-1")
		expect(formatAddress(US_ADDRESS, "US", { singleLine: true })).toBe("123 Main St, Portland, OR 97201")
	})

	it("returns an empty string for an empty dict", () => {
		expect(formatAddress({}, "US")).toBe("")
	})

	it("returns an empty string for a country the dataset gives no order", () => {
		// An empty result is valid: 55 of the 252 shipped country records have no usable skeleton.
		expect(formatAddress(US_ADDRESS, "ZZ")).toBe("")
	})

	it("writes no connector around an absent value", () => {
		const noRegion = formatAddress({ locality: "New York", postcode: "10118" }, "US", { separator: ", " })
		const noPostcode = formatAddress({ locality: "New York", region: "NY" }, "US", { separator: ", " })
		const both = formatAddress({ locality: "New York", region: "NY", postcode: "10118" }, "US", { separator: ", " })

		expect(noRegion).toBe("New York, 10118")
		expect(noPostcode).toBe("New York, NY")
		expect(both).toBe("New York, NY 10118")
	})

	it("drops a connector standing at a line's edge with its own slot", () => {
		// Japan's postal mark binds to the postcode it precedes, so it goes when the postcode does.
		const withPostcode = formatAddress({ postcode: "100-0005", region: "東京都" }, "JP", { singleLine: true })
		const without = formatAddress({ region: "東京都" }, "JP", { singleLine: true })

		expect(withPostcode).toBe("〒100-0005 東京都")
		expect(without).toBe("東京都")
	})

	it("renders the dependent locality where the country prints it", () => {
		const gb = formatAddress(
			{
				house_number: "2",
				street: "High Street",
				dependent_locality: "Plaistow",
				locality: "Bromley",
				postcode: "BR1 4AA",
			},
			"GB"
		)

		expect(gb).toBe("2 High Street\nPlaistow\nBromley\nBR1 4AA")

		const nz = formatAddress(
			{
				house_number: "12",
				street: "Queen Street",
				dependent_locality: "Ponsonby",
				locality: "Auckland",
				postcode: "1011",
			},
			"NZ"
		)

		expect(nz).toBe("12 Queen Street\nPonsonby\nAuckland 1011")

		// La Poste's line 5 is the lieu-dit, directly above the postcode+town line.
		const fr = formatAddress(
			{
				house_number: "12",
				street: "Rue de la Paix",
				dependent_locality: "Les Chênes",
				locality: "Saint-Julien",
				postcode: "38000",
			},
			"FR"
		)

		expect(fr).toBe("12 Rue de la Paix\nLes Chênes\n38000 Saint-Julien")
	})

	it("renders a canonical FR address with FR ordering", () => {
		const out = formatAddress(
			{
				house_number: "10",
				street_prefix: "Rue",
				street_prefix_particle: "de la",
				street: "République",
				locality: "Paris",
				postcode: "75008",
			},
			"FR"
		)

		expect(out).toBe("10 Rue de la République\n75008 Paris")
	})

	it("renders an intersection instead of a street name, not beside it", () => {
		const out = formatAddress(
			{
				intersection_a: "Main St",
				intersection_b: "5th Ave",
				locality: "Portland",
				region: "OR",
			},
			"US",
			{ separator: ", " }
		)

		expect(out).toBe("Main St & 5th Ave, Portland, OR")
	})

	it("appends the unit to the street line", () => {
		const out = formatAddress(
			{
				house_number: "1600",
				street: "Pennsylvania Ave NW",
				unit: "Apt 4B",
				locality: "Washington",
				region: "DC",
				postcode: "20500",
			},
			"US",
			{ separator: ", " }
		)

		expect(out).toBe("1600 Pennsylvania Ave NW Apt 4B, Washington, DC 20500")
	})

	it("gives a post-office box its own line above the street, and prints both", () => {
		const boxAndStreet = formatAddress(
			{
				po_box: "P.O. Box 5",
				house_number: "100",
				street: "Main St",
				locality: "Portland",
				region: "OR",
				postcode: "97214",
			},
			"US",
			{ separator: ", " }
		)

		expect(boxAndStreet).toBe("P.O. Box 5, 100 Main St, Portland, OR 97214")

		const boxOnly = formatAddress({ po_box: "P.O. Box 5", locality: "Portland", region: "OR" }, "US", {
			separator: ", ",
		})

		expect(boxOnly).toBe("P.O. Box 5, Portland, OR")
	})
})

describe("formatAddressRow", () => {
	it("answers the render and the tags it printed, in one pass", () => {
		const row = formatAddressRow(US_ADDRESS, "US", { singleLine: true })

		expect(row?.raw).toBe("123 Main St, Portland, OR 97201")
		expect(row?.components).toEqual(US_ADDRESS)
		expect(row?.unplaced).toEqual([])
	})

	it("NAMES a value the layout has no slot for rather than dropping it silently", () => {
		// France absorbs the region: its skeleton has no %S, so the formatter omits the value.
		const row = formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", {
			singleLine: true,
		})

		expect(row?.raw).toBe("75008 Paris")
		expect(row?.components).toEqual({ locality: "Paris", postcode: "75008" })
		expect(row?.unplaced).toEqual(["region"])
	})

	it("reads the alignment rather than inferring it from the string", () => {
		// A substring test answers `street` here because `Paris` sits inside `Rue de Paris`.
		// The render knows the layout placed both, so it doesn't have to guess.
		const components: ComponentDict = {
			house_number: "5",
			street: "Rue de Paris",
			locality: "Paris",
			postcode: "75008",
		}

		const row = formatAddressRow(components, "FR", { singleLine: true })

		expect(row?.raw).toBe("5 Rue de Paris, 75008 Paris")
		expect(row?.components).toEqual(components)
	})

	it("answers null when nothing rendered", () => {
		expect(formatAddressRow({}, "US")).toBeNull()
		expect(formatAddressRow(US_ADDRESS, "ZZ")).toBeNull()
	})
})

describe("a postcode written with its layout's prefix", () => {
	it.each([
		["FO", { street: "Á Heygnum", house_number: "8B", postcode: "600", locality: "Saltangará" }, "FO-600"],
		["HT", { street: "Rue Alcius Charmant", house_number: "83", postcode: "9110", locality: "Jacmel" }, "HT9110"],
		["HR", { street: "Krapinska", house_number: "17", postcode: "10000", locality: "Zagreb" }, "HR-10000"],
		["LV", { street: "Kr. Barona iela", house_number: "7", postcode: "1050", locality: "Rīga" }, "LV-1050"],
	] as const)("labels the whole written code in %s", (country, components, written) => {
		const row = formatAddressRow(components as ComponentDict, country, { singleLine: true })!

		expect(row.raw).toContain(written)
		expect(row.components.postcode).toBe(written)
	})

	// Values as GLEIF, CORDIS and Who's On First publish them, with the prefix already inside.
	it.each([
		[
			"LU",
			{ street: "Route d'Esch", house_number: "164", postcode: "L-1471", locality: "LUXEMBOURG" },
			"L-1471 LUXEMBOURG",
		],
		[
			"LT",
			{ street: "P Zadeikos g", house_number: "20-1", postcode: "LT-LT-06321", locality: "VILNIUS" },
			"LT-06321 VILNIUS",
		],
		["FO", { street: "Tróndargøta", house_number: "8", postcode: "FO100", locality: "Tórshavn" }, "FO100 Tórshavn"],
		["JP", { postcode: "〒733-0025", region: "Hiroshima" }, "〒733-0025"],
	] as const)("prints a %s postcode that carries its prefix once", (country, components, written) => {
		const row = formatAddressRow(components as ComponentDict, country, { singleLine: true })!

		expect(row.raw).toContain(written)
	})

	it.each(["CH", "LI", "MC", "SI", "FI", "SE"])("prints %s's postcode bare, as its operator does", (country) => {
		const row = formatAddressRow(
			{ street: "Landstrasse", house_number: "61", postcode: "9494", locality: "Schaan" },
			country,
			{
				singleLine: true,
			}
		)!

		expect(row.raw).toContain("9494 Schaan")
		expect(row.raw).not.toMatch(/[A-Z]-9494/u)
	})

	it("places Puerto Rico's fixed `PR` as the region when the address gives none, and a given region over it", () => {
		const components = { street: "Calle Munoz Rivera", house_number: "555", locality: "Caguas", postcode: "00725" }
		const fixed = formatAddressRow(components, "PR", { singleLine: true })!

		expect(fixed.raw).toContain("Caguas PR 00725")
		expect(fixed.components.region).toBe("PR")

		const given = formatAddressRow({ ...components, region: "Caguas Municipio" }, "PR", { singleLine: true })!

		expect(given.raw).toContain("Caguas Caguas Municipio 00725")
		expect(given.components.region).toBe("Caguas Municipio")
	})

	it("keeps Azerbaijan's `AZ`, its postcode prefix, as postcode text rather than a region", () => {
		const row = formatAddressRow(
			{ street: "Neftchilar", house_number: "1", postcode: "1000", locality: "Baku" },
			"AZ",
			{
				singleLine: true,
			}
		)!

		expect(row.raw).toContain("AZ 1000")
		expect(row.components.region).toBeUndefined()
	})

	// Croatia, Lithuania and Cyprus document a prefixed form for mail from abroad and a bare domestic one.
	// An undrawn render prints a caller's prefix as given and adds the layout's
	// prefix only where the value lacks it.
	it.each([
		["HR", "HR-10000", "HR-10000 ZAGREB", "HR-10000 ZAGREB", "10000 ZAGREB"],
		["HR", "10000", "HR-10000 ZAGREB", "HR-10000 ZAGREB", "10000 ZAGREB"],
		["LT", "LT-04340", "LT-04340 VILNIUS", "LT-04340 VILNIUS", "04340 VILNIUS"],
		["CY", "CY-2008", "CY-2008 STROVOLOS", "2008 STROVOLOS", "CY-2008 STROVOLOS"],
		["CY", "2008", "2008 STROVOLOS", "2008 STROVOLOS", "CY-2008 STROVOLOS"],
		// Finland's operator prints the code bare, and GLEIF's `FI-15860` is its publishers' form.
		["FI", "FI-15860", "FI-15860 HOLLOLA", "15860 HOLLOLA", "FI-15860 HOLLOLA"],
		["FI", "15860", "15860 HOLLOLA", "15860 HOLLOLA", "FI-15860 HOLLOLA"],
	] as const)("prints %s's postcode %s in the form a draw picks", (country, postcode, given, first, other) => {
		const locality = { HR: "ZAGREB", LT: "VILNIUS", CY: "STROVOLOS", FI: "HOLLOLA" }[country]
		const components: ComponentDict = { postcode, locality }
		const undrawn = formatAddressRow(components, country, { singleLine: true })!
		const drawnOther = formatAddressRow(components, country, { singleLine: true, formDraw: 0.1 })!
		const drawnFirst = formatAddressRow(components, country, { singleLine: true, formDraw: 0.9 })!

		expect(undrawn.raw).toBe(given)
		expect(drawnFirst.raw).toBe(first)
		expect(drawnOther.raw).toBe(other)
		expect(drawnOther.components.postcode).toBe(other.split(" ")[0])
	})

	it("ignores a draw in a country with one documented form", () => {
		const components: ComponentDict = { postcode: "1471", locality: "LUXEMBOURG" }

		expect(formatAddressRow(components, "LU", { singleLine: true, formDraw: 0.1 })!.raw).toBe("L-1471 LUXEMBOURG")
	})

	it("leaves a postcode with no glued prefix as given", () => {
		const row = formatAddressRow(
			{ street: "Hauptstraße", house_number: "1", postcode: "10115", locality: "Berlin" },
			"DE"
		)!

		expect(row.components.postcode).toBe("10115")
	})
})

describe("the script a row renders in", () => {
	/**
	 * The same Hong Kong address in both registers.
	 *
	 * Either country-keyed layout prints the two rows in an order no address uses.
	 * That behavior is why the selection exists.
	 */
	const HK_LATIN: ComponentDict = {
		street: "Jordan Road",
		house_number: "21",
		dependent_locality: "Jordan",
		locality: "Kowloon",
	}

	const HK_LOCAL: ComponentDict = {
		street: "佐敦道",
		house_number: "21號",
		dependent_locality: "佐敦",
		locality: "九龍",
	}

	it("reads the register off the components, and says which it chose", () => {
		expect(formatAddressRow(HK_LATIN, "HK", { singleLine: true })).toMatchObject({
			script: "latin",
			raw: "21 Jordan Road, Jordan, Kowloon",
		})

		expect(formatAddressRow(HK_LOCAL, "HK", { singleLine: true })?.script).toBe("local")
	})

	it("prints the Chinese register area-first: the area, then the district, then the street", () => {
		// A largest-first system prints 九龍 (Kowloon, the area) above 佐敦 (Jordan, the district).
		// The inverse reads as a district that contains its own area.
		expect(formatAddress(HK_LOCAL, "HK", { singleLine: true })).toBe("九龍佐敦佐敦道21號")
	})

	it("carries the separator the chosen order takes, not the country's", () => {
		// The defect this closes: the order came from the layout and the separator from a country flag,
		// so a Latin Hong Kong address could print in Latin order with the unseparated Chinese join.
		expect(formatAddress(HK_LATIN, "HK", { singleLine: true })).toContain(", ")
		expect(formatAddress(HK_LOCAL, "HK", { singleLine: true })).not.toContain(", ")
	})

	it("flips Korea to the romanized order on romanized values", () => {
		const latin = formatAddress(
			{ region: "Seoul", locality: "Jongno-gu", dependent_locality: "Cheongun-dong", house_number: "52-1" },
			"KR",
			{ singleLine: true }
		)

		const local = formatAddress(
			{ region: "서울특별시", locality: "종로구", dependent_locality: "청운동", house_number: "52-1" },
			"KR",
			{ singleLine: true }
		)

		expect(latin).toBe("52-1, Cheongun-dong, Jongno-gu, Seoul")
		expect(local).toBe("서울특별시 종로구청운동 52-1")
	})

	it("prints a Hong Kong value pairing its Chinese and English names in the English order", () => {
		// OpenStreetMap writes both names in one value.
		// The Chinese order's unseparated join would print this row
		// as `香港 Hong Kong鰂魚涌 Quarry Bay祐民街 Yau Man Street6`.
		const row = formatAddressRow(
			{
				street: "祐民街 Yau Man Street",
				house_number: "6",
				dependent_locality: "鰂魚涌 Quarry Bay",
				locality: "香港 Hong Kong",
			},
			"HK",
			{ singleLine: true }
		)

		expect(row).toMatchObject({ script: "latin", raw: "6 祐民街 Yau Man Street, 鰂魚涌 Quarry Bay, 香港 Hong Kong" })

		expect(
			formatAddress({ street: "彌敦道 Nathan Road", house_number: "580A", venue: "周大福 Chow Tai Fook" }, "HK", {
				singleLine: true,
			})
		).toBe("周大福 Chow Tai Fook, 580A 彌敦道 Nathan Road")
	})

	it("prints a Macau value pairing its Chinese and Portuguese names in the Portuguese order", () => {
		// The Chinese order's join would glue the number to the venue: `林茂巷 Travessa de Lam Mau 8港灣大酒店 Hotel Porto Grande`.
		expect(
			formatAddressRow(
				{ street: "林茂巷 Travessa de Lam Mau", house_number: "8", venue: "港灣大酒店 Hotel Porto Grande" },
				"MO",
				{ singleLine: true }
			)
		).toMatchObject({ script: "latin", raw: "港灣大酒店 Hotel Porto Grande, 林茂巷 Travessa de Lam Mau 8" })

		expect(
			formatAddress(
				{ street: "水坑尾街 Rua do Campo", house_number: "338-342", venue: "中國銀行 Banco da China" },
				"MO",
				{ singleLine: true }
			)
		).toBe("中國銀行 Banco da China, 水坑尾街 Rua do Campo 338-342")
	})

	it("keeps a Chinese-only Hong Kong value, and a mixed value elsewhere, in the local order", () => {
		expect(formatAddressRow(HK_LOCAL, "HK", { singleLine: true })?.script).toBe("local")
		// A country with no name-pair order reads a value holding any non-Latin letter as local.
		expect(scriptOfComponents({ street: "AH18 (เอเซีย18)" }, "TH")).toBe("local")
		expect(scriptOfComponents({ street: "祐民街 Yau Man Street" }, "HK")).toBe("latin")
	})

	it("lets the caller override what the values say", () => {
		// A caller with a parse tree knows more than the values do: every span records its writing system.
		expect(formatAddressRow(HK_LATIN, "HK", { singleLine: true, script: "local" })?.script).toBe("local")
		expect(formatAddressRow(HK_LOCAL, "HK", { singleLine: true, script: "latin" })?.script).toBe("latin")
	})

	it("flips Japan to the romanized order, smallest first, without dropping the town", () => {
		const romanized: ComponentDict = {
			region: "Tokyo",
			locality: "Chiyoda",
			dependent_locality: "Marunouchi",
			house_number: "1-9-1",
			postcode: "100-0005",
		}

		// Japan Post's UPU description writes the Latin form `4-3-2, Hakusan` / `Bunkyo-ku, TOKYO`
		// / `112-0001`. libaddressinput's Latin skeleton had no slot below the prefecture.
		// The reading places every component.
		const derived = formatAddressRow(romanized, "JP", { singleLine: true })

		expect(derived).toMatchObject({ script: "latin", raw: "1-9-1, Marunouchi, Chiyoda, Tokyo, 100-0005", unplaced: [] })
	})

	it("abstains on a dict with no letters rather than reading digits as Latin", () => {
		// The meaning-of-zero rule: no letters isn't evidence of a register, so the country's own default stands.
		const digits = formatAddressRow({ house_number: "21", postcode: "100-0005" }, "JP", { singleLine: true })

		expect(digits?.script).toBe("local")
	})

	it("leaves a one-order country reading through to its only layout", () => {
		expect(formatAddressRow(US_ADDRESS, "US", { singleLine: true })).toMatchObject({
			script: "latin",
			raw: "123 Main St, Portland, OR 97201",
		})
	})
})

describe("componentsPresentIn", () => {
	it("keeps only the components whose value occurs in the string", () => {
		const components: ComponentDict = { locality: "Paris", region: "Île-de-France", postcode: "75008" }

		expect(componentsPresentIn(components, "75008 Paris")).toEqual({ locality: "Paris", postcode: "75008" })
	})

	it("is case- and whitespace-insensitive", () => {
		expect(componentsPresentIn({ locality: "San  Francisco" }, "san francisco ca")).toEqual({
			locality: "San  Francisco",
		})
	})
})

describe("formatAddress withRegion", () => {
	const PRESTON: ComponentDict = {
		house_number: "16",
		street: "Holstein Street",
		locality: "Preston",
		region: "Lancashire",
		postcode: "PR1 1UN",
	}

	it("writes the GB county where the postal layout prints none, before the postcode", () => {
		expect(formatAddress(PRESTON, "GB", { singleLine: true })).toBe("16 Holstein Street, Preston PR1 1UN")

		expect(formatAddress(PRESTON, "GB", { singleLine: true, withRegion: true })).toBe(
			"16 Holstein Street, Preston, Lancashire PR1 1UN"
		)
	})

	it("keeps the layout of a country that already prints the region", () => {
		const madrid: ComponentDict = {
			street: "Calle Mayor",
			house_number: "12",
			locality: "Madrid",
			region: "Madrid",
			postcode: "28013",
		}

		expect(formatAddress(madrid, "ES", { separator: ", ", withRegion: true })).toBe(
			formatAddress(madrid, "ES", { separator: ", " })
		)
	})

	it("reports the region unplaced in a country with no region position", () => {
		const row = formatAddressRow({ street: "Rue de Rivoli", locality: "Paris", region: "Île-de-France" }, "FR", {
			withRegion: true,
		})!

		expect(row.unplaced).toContain("region")
	})
})

describe("formatAddressRow regionAfterLocality", () => {
	const trenqueLauquen: ComponentDict = {
		street: "Juan José Paso",
		house_number: "600",
		postcode: "6400",
		locality: "Trenque Lauquen",
		region: "Buenos Aires",
	}

	it("prints a region the postal layout leaves out after the locality, and labels it", () => {
		const postal = formatAddressRow(trenqueLauquen, "AR", { singleLine: true })!
		const written = formatAddressRow(trenqueLauquen, "AR", { singleLine: true, regionAfterLocality: true })!

		expect(postal.raw).toBe("Juan José Paso 600, 6400 Trenque Lauquen")
		expect(postal.unplaced).toContain("region")
		expect(written.raw).toBe("Juan José Paso 600, 6400 Trenque Lauquen, Buenos Aires")
		expect(written.components.region).toBe("Buenos Aires")
	})

	it("leaves a layout that already prints the region as it is", () => {
		const madrid: ComponentDict = {
			street: "Calle Mayor",
			house_number: "12",
			locality: "Madrid",
			region: "Madrid",
			postcode: "28013",
		}

		expect(formatAddressRow(madrid, "ES", { singleLine: true, regionAfterLocality: true })!.raw).toBe(
			formatAddressRow(madrid, "ES", { singleLine: true })!.raw
		)
	})
})

describe("SCRIPT_WITNESSES covers CJK and intersection tags", () => {
	it("detects script from JP/CN block tags when street and locality are absent", () => {
		expect(
			scriptOfComponents({ prefecture: "東京都", municipality: "渋谷区", block: "2", sub_block: "21" }, "JP")
		).toBe("local")

		expect(scriptOfComponents({ building_name: "Taipei 101", district: "Xinyi" }, "TW")).toBe("latin")
	})

	it("detects script from intersection legs", () => {
		expect(scriptOfComponents({ intersection_a: "新宿通り", intersection_b: "明治通り" }, "JP")).toBe("local")
	})
})
