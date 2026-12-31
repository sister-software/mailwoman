// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { formatAddress, formatAddressRow } from "#address/format"
import { S42_LAYOUT_RECORDS } from "#address/layouts/s42"
import type { ComponentDict } from "#address/render"
import { S42_TEMPLATE_JURISDICTIONS } from "#address/s42-templates"
import {
	isPostalStandard,
	POSTAL_STANDARDS,
	PostalStandard,
	resolvePostalStandard,
	StandardizationIssueCode,
	standardizeComponents,
} from "#address/standardize"
import { US_STREET_SUFFIX_VARIANTS } from "#us/street/suffix"
import { US_UNIT_DESIGNATOR_REQUIRES_RANGE, US_UNIT_DESIGNATOR_VARIANTS } from "#us/unit/designator"

describe("standardizeComponents — USPS Pub 28", () => {
	it("standardizes a full US street address with Appendix C1 suffix, C2 unit, state code, and ZIP+4", () => {
		const res = standardizeComponents(
			{
				house_number: "1600",
				street: "Pennsylvania Avenue Northwest",
				unit: "Suite 200",
				locality: "Washington",
				region: "District of Columbia",
				postcode: "205000003",
			},
			"US",
			{ standard: PostalStandard.USPSPub28 }
		)

		expect(res.resolvedStandard).toBe("usps-pub28")
		expect(res.lines).toEqual(["1600 PENNSYLVANIA AVE NW STE 200", "WASHINGTON DC  20500-0003"])
		expect(res.formatted).toBe("1600 PENNSYLVANIA AVE NW STE 200\nWASHINGTON DC  20500-0003")
		expect(res.issues).toEqual([])

		expect(res.changes.some((change) => change.field === "street" && change.after === "PENNSYLVANIA AVE NW")).toBe(true)

		expect(res.changes.some((change) => change.field === "region" && change.after === "DC")).toBe(true)
		expect(res.changes.some((change) => change.field === "postcode" && change.after === "20500-0003")).toBe(true)
	})

	it("abbreviates all 205 USPS Appendix C1 street suffixes and all 24 Appendix C2 unit designators", () => {
		const suffixEntries = Object.entries(US_STREET_SUFFIX_VARIANTS)

		expect(suffixEntries).toHaveLength(205)

		for (const [canonical, variants] of suffixEntries) {
			const preferred = variants[0]!

			const res = standardizeComponents({ house_number: "10", street: `Oak ${canonical}` }, "US", {
				standard: "usps-pub28",
			})

			expect(res.components.street, canonical).toBe(`OAK ${preferred}`)
		}

		const unitEntries = Object.entries(US_UNIT_DESIGNATOR_VARIANTS)

		expect(unitEntries).toHaveLength(24)

		for (const [canonical, variants] of unitEntries) {
			const preferred = variants[0]!
			const requiresRange = US_UNIT_DESIGNATOR_REQUIRES_RANGE[canonical as keyof typeof US_UNIT_DESIGNATOR_VARIANTS]
			const unitInput = requiresRange ? `${canonical} 4B` : canonical

			const res = standardizeComponents({ house_number: "10", street: "Main St", unit: unitInput }, "US", {
				standard: "usps-pub28",
			})

			expect(res.components.unit, canonical).toBe(requiresRange ? `${preferred} 4B` : preferred)
			expect(res.issues, canonical).toEqual([])
		}
	})

	it("preserves directional-as-street-name and dual-suffix primary names (Pub 28 §233–§234 traps)", () => {
		const cases: ReadonlyArray<readonly [string, string]> = [
			["North Avenue", "NORTH AVE"],
			["West Street", "WEST ST"],
			["Southeast Street", "SOUTHEAST ST"],
			["South East Street", "S EAST ST"],
			["Boulevard Avenue", "BOULEVARD AVE"],
			["West Boulevard Avenue", "W BOULEVARD AVE"],
			["North Main Street", "N MAIN ST"],
			["North East 5th Avenue", "NE 5TH AVE"],
			["Northeast One Microsoft Way", "NE ONE MICROSOFT WAY"],
			["Pennsylvania Ave. N.W.", "PENNSYLVANIA AVE NW"],
			["North Avenue West", "NORTH AVE W"],
			["Avenue A", "AVENUE A"],
			["Avenue North", "AVENUE NORTH"],
			["St. Charles Avenue", "ST CHARLES AVE"],
		]

		for (const [input, expected] of cases) {
			const res = standardizeComponents({ house_number: "100", street: input }, "US", { standard: "usps-pub28" })

			expect(res.components.street, input).toBe(expected)
		}
	})

	it("enforces Pub 28 `# 4` spacing while leaving `postal: true` `#4` untouched", () => {
		const input: ComponentDict = {
			house_number: "1600",
			street: "Pennsylvania Ave. NW",
			unit: "#4",
			locality: "Washington",
			region: "DC",
			postcode: "20500 0003",
		}

		const standardized = standardizeComponents(input, "US", { standard: "usps-pub28" })

		expect(standardized.components.unit).toBe("# 4")
		expect(standardized.components.postcode).toBe("20500-0003")
		expect(standardized.formatted).toContain("# 4")

		expect(formatAddress(input, "US", { standard: "usps-pub28" })).toBe(
			"1600 PENNSYLVANIA AVE NW # 4\nWASHINGTON DC  20500-0003"
		)

		// `postal: true` stays purely stylistic and non-mutating.
		expect(formatAddress(input, "US", { postal: true, singleLine: true })).toContain("#4")
	})

	it("drops redundant `#` after a recognized C2 designator and flags missing required ranges", () => {
		const withHash = standardizeComponents({ house_number: "10", street: "Main St", unit: "Apt. #4B" }, "US", {
			standard: "usps-pub28",
		})

		expect(withHash.components.unit).toBe("APT 4B")
		expect(withHash.issues).toEqual([])

		const missingRange = standardizeComponents({ house_number: "10", street: "Main St", unit: "Apartment" }, "US", {
			standard: "usps-pub28",
		})

		expect(missingRange.components.unit).toBe("APT")

		expect(missingRange.issues).toEqual([
			expect.objectContaining({ code: StandardizationIssueCode.MissingSecondaryRange, field: "unit" }),
		])
	})

	it("normalizes PO Box phrases and Puerto Rico URB urbanization lines", () => {
		const poBox = standardizeComponents(
			{ po_box: "P.O. Box 123-A", locality: "Seattle", region: "Washington", postcode: "98101" },
			"US",
			{ standard: "usps-pub28" }
		)

		expect(poBox.lines).toEqual(["PO BOX 123-A", "SEATTLE WA  98101"])

		const pr = standardizeComponents(
			{
				dependent_locality: "Urbanización Las Gladiolas",
				house_number: "150",
				street: "Calle A",
				locality: "San Juan",
				region: "Puerto Rico",
				postcode: "9263232",
			},
			"PR",
			{ standard: "usps-pub28" }
		)

		expect(pr.lines).toEqual(["URB LAS GLADIOLAS", "150 CALLE A", "SAN JUAN PR  00926-3232"])
		expect(pr.issues).toEqual([])
	})

	it("reports unrecognized states and postcodes instead of silently discarding them", () => {
		const res = standardizeComponents(
			{ house_number: "10", street: "Main St", locality: "Nowhere", region: "XX", postcode: "ABCDE" },
			"US",
			{ standard: "usps-pub28" }
		)

		expect(res.issues.map((issue) => issue.code)).toEqual([
			StandardizationIssueCode.UnrecognizedState,
			StandardizationIssueCode.UnrecognizedPostcode,
		])
	})
})

describe("standardizeComponents — AFNOR NF Z 10-011", () => {
	it("folds ligatures (`Œ -> OE`, `Æ -> AE`) and diacritics to uppercase ASCII and places CEDEX on line 6", () => {
		const res = standardizeComponents(
			{
				venue: "L'Œuvre d'Été",
				house_number: "8",
				street: "Rue du Cœur-Volant",
				locality: "Cœuvres-et-Valsery",
				postcode: "F-02600",
				cedex: "Cedex 08",
			},
			"FR",
			{ standard: PostalStandard.AFNOR }
		)

		expect(res.resolvedStandard).toBe("afnor-nf-z-10-011")
		expect(res.lines).toEqual(["L OEUVRE D ETE", "8 RUE DU COEUR VOLANT", "02600 COEUVRES ET VALSERY CEDEX 08"])
		expect(res.issues).toEqual([])

		const ae = standardizeComponents(
			{ house_number: "4", street: "Rue de l'Æther", locality: "Cæn", postcode: "14000" },
			"FR",
			{ standard: "afnor-nf-z-10-011" }
		)

		expect(ae.lines).toEqual(["4 RUE DE L AETHER", "14000 CAEN"])
	})

	it("renders CEDEX in ADDRESS_LAYOUTS.FR directly as well as under AFNOR", () => {
		expect(
			formatAddress(
				{
					house_number: "10",
					street: "Rue de la Paix",
					locality: "Paris",
					postcode: "75002",
					cedex: "CEDEX 02",
				},
				"FR"
			)
		).toBe("10 Rue de la Paix\n75002 Paris CEDEX 02")
	})

	it("applies progressive La Poste abbreviations when a line exceeds 38 characters", () => {
		const res = standardizeComponents(
			{
				house_number: "12",
				street: "Boulevard du Maréchal de Lattre de Tassigny",
				locality: "Saint-Germain-en-Laye",
				postcode: "78100",
			},
			"FR",
			{ standard: "afnor-nf-z-10-011" }
		)

		// `12 BOULEVARD DU MARECHAL DE LATTRE DE TASSIGNY` (46 chars) -> `12 BD DU MAL DE LATTRE DE TASSIGNY` (34 chars).
		expect(res.lines[0]).toBe("12 BD DU MAL DE LATTRE DE TASSIGNY")
		expect(res.lines[0]!.length).toBeLessThanOrEqual(38)
		expect(res.issues).toEqual([])
	})

	it("reports `line_length_exceeded` and `line_count_exceeded` without silent truncation", () => {
		const longStreet = "Avenue Extrêmementlonguenomderueimpossibleréduire"

		const res = standardizeComponents(
			{
				venue: "Société Internationale",
				attention: "Monsieur Jean Dupont",
				unit: "Appartement 4",
				house_number: "1234",
				street: longStreet,
				po_box: "BP 123",
				dependent_locality: "Les Chênes",
				locality: "Paris",
				postcode: "75002",
				cedex: "CEDEX 02",
			},
			"FR",
			{ standard: "afnor-nf-z-10-011" }
		)

		expect(res.lines).toHaveLength(7)
		// Street line was abbreviated (`AVENUE` -> `AV`) and never silently truncated at 38 characters.
		expect(res.lines[3]).toBe("1234 AV EXTREMEMENTLONGUENOMDERUEIMPOSSIBLEREDUIRE")
		expect(res.lines[6]).toBe("75002 PARIS CEDEX 02")

		expect(res.issues).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: StandardizationIssueCode.LineCountExceeded,
					maxLines: 6,
					actualLines: 7,
				}),
				expect.objectContaining({
					code: StandardizationIssueCode.LineLengthExceeded,
					line: 4,
					maxLength: 38,
					actualLength: 50,
				}),
			])
		)
	})
})

describe("standardizeComponents — DIN 5008", () => {
	it("preserves mixed case and German characters (`ß`, `ä`, `ö`, `ü`) and strips `D-`/`DE-` PLZ prefixes", () => {
		const res = standardizeComponents(
			{
				street: "Hauptstraße",
				house_number: "12a",
				locality: "München",
				postcode: "D-80331",
			},
			"DE",
			{ standard: PostalStandard.DIN5008 }
		)

		expect(res.resolvedStandard).toBe("din-5008")
		expect(res.lines).toEqual(["Hauptstraße 12a", "80331 München"])
		expect(res.formatted).toBe("Hauptstraße 12a\n80331 München")
		expect(res.issues).toEqual([])

		expect(res.changes).toContainEqual(
			expect.objectContaining({ field: "postcode", before: "D-80331", after: "80331" })
		)
	})

	it("formats Postfach numbers with right-aligned digit-pair spacing", () => {
		const cases: ReadonlyArray<readonly [string, string]> = [
			["Postfach 106438", "Postfach 10 64 38"],
			["PF 12345", "Postfach 1 23 45"],
			["Postf. 1234", "Postfach 12 34"],
			["postfach 123", "Postfach 1 23"],
			["Postfach 42", "Postfach 42"],
		]

		for (const [input, expected] of cases) {
			const res = standardizeComponents({ po_box: input, postcode: "DE-53225", locality: "Bonn" }, "DE", {
				standard: "din-5008",
			})

			expect(res.lines, input).toEqual([expected, "53225 Bonn"])
			expect(res.issues, input).toEqual([])
		}
	})
})

describe("standardizeComponents — UPU S42", () => {
	it("renders across all 72 S42_TEMPLATE_JURISDICTIONS with s42Elements and zero unsupported issues", () => {
		expect(S42_TEMPLATE_JURISDICTIONS).toHaveLength(72)

		const sample: ComponentDict = {
			house_number: "12",
			street: "Main",
			street_suffix: "Road",
			locality: "Springfield",
			region: "Midland",
			dependent_locality: "Elmside",
			postcode: "ZZ1 1ZZ",
			country: "Nowhere",
		}

		for (const code of S42_TEMPLATE_JURISDICTIONS) {
			const res = standardizeComponents(sample, code, { standard: PostalStandard.UPUS42 })
			const record = S42_LAYOUT_RECORDS[code]!

			expect(res.resolvedStandard, code).toBe("upu-s42")
			expect(res.issues, code).toEqual([])
			expect(res.formatted.length, code).toBeGreaterThan(0)
			expect(res.lines.length, code).toBeGreaterThan(0)
			expect(res.s42Elements, code).toBeDefined()
			expect(res.s42Elements!["U40.13.00.00"], code).toBe("ZZ1 1ZZ")

			if (record.postcode === "absent") {
				expect(res.formatted, code).not.toContain("ZZ1 1ZZ")
			} else {
				const postcodeAt = res.formatted.indexOf("ZZ1 1ZZ")
				const localityAt = res.formatted.indexOf("Springfield")

				expect(postcodeAt, code).toBeGreaterThanOrEqual(0)
				expect(localityAt, code).toBeGreaterThanOrEqual(0)

				if (record.postcode === "before-locality") {
					expect(postcodeAt, code).toBeLessThan(localityAt)
				} else {
					expect(postcodeAt, code).toBeGreaterThan(localityAt)
				}
			}
		}
	})

	it("applies country-specific UPU S42 crosswalk overrides and reports non-S42 jurisdictions", () => {
		const cz = standardizeComponents(
			{ street: "Hrušovská", house_number: "455/10", locality: "Praha 102", postcode: "102 00" },
			"CZ",
			{ standard: "upu-s42" }
		)

		expect(cz.s42Elements?.["U40.35.00.00"]).toBe("Praha 102")

		const jp = standardizeComponents(
			{ region: "東京都", locality: "千代田区", house_number: "1-9-1", postcode: "100-0005" },
			"JP",
			{ standard: "upu-s42" }
		)

		expect(jp.issues).toEqual([expect.objectContaining({ code: StandardizationIssueCode.UnsupportedS42Jurisdiction })])

		expect(jp.formatted).toContain("100-0005")
		expect(jp.s42Elements?.["U40.13.00.00"]).toBe("100-0005")
	})

	it("honors explicit includeS42Elements true and false", () => {
		const withS42 = standardizeComponents(
			{ house_number: "1600", street: "Pennsylvania Ave", locality: "Washington", region: "DC", postcode: "20500" },
			"US",
			{ standard: "usps-pub28", includeS42Elements: true }
		)

		expect(withS42.s42Elements?.["U40.13.00.00"]).toBe("20500")

		const withoutS42 = standardizeComponents(
			{ house_number: "1600", street: "Pennsylvania Ave", locality: "Washington", region: "DC", postcode: "20500" },
			"US",
			{ standard: "upu-s42", includeS42Elements: false }
		)

		expect(withoutS42.s42Elements).toBeUndefined()
	})
})

describe("national standard resolution and formatAddress integration", () => {
	it("resolves national profiles for US, PR, FR, DE and keeps GB/CA on national normalization", () => {
		expect(POSTAL_STANDARDS).toEqual(["national", "usps-pub28", "afnor-nf-z-10-011", "din-5008", "upu-s42"])
		expect(isPostalStandard("usps-pub28")).toBe(true)
		expect(isPostalStandard("unknown")).toBe(false)

		expect(resolvePostalStandard("US")).toBe("usps-pub28")
		expect(resolvePostalStandard("PR")).toBe("usps-pub28")
		expect(resolvePostalStandard("FR")).toBe("afnor-nf-z-10-011")
		expect(resolvePostalStandard("DE")).toBe("din-5008")
		expect(resolvePostalStandard("GB")).toBe("national")
		expect(resolvePostalStandard("CA")).toBe("national")

		const gb = standardizeComponents(
			{ house_number: "49", street: "Featherstone Street", locality: "London", postcode: "ec1y8sy" },
			"GB",
			{ standard: "national" }
		)

		expect(gb.lines).toEqual(["49 Featherstone Street", "LONDON", "EC1Y 8SY"])

		const ca = standardizeComponents(
			{ house_number: "123", street: "Main St.", locality: "Montreal", region: "Québec", postcode: "h3z2y7" },
			"CA",
			{ standard: "national" }
		)

		expect(ca.lines).toEqual(["123 MAIN ST", "MONTREAL QC  H3Z 2Y7"])
	})

	it("wires formatAddress and formatAddressRow with `{ standard }`", () => {
		const row = formatAddressRow(
			{
				house_number: "1600",
				street: "North Avenue",
				locality: "Washington",
				region: "District of Columbia",
				postcode: "20500",
			},
			"US",
			{ standard: "usps-pub28", singleLine: true }
		)!

		expect(row.raw).toBe("1600 NORTH AVE WASHINGTON DC  20500")

		expect(row.components).toEqual({
			house_number: "1600",
			street: "NORTH AVE",
			locality: "WASHINGTON",
			region: "DC",
			postcode: "20500",
		})
	})
})
