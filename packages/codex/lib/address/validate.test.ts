// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { addr, either, fixedSlot, SLOTS } from "#address/layout"
import { ADDRESS_LAYOUTS, addressSystemMembers, layoutForCountry } from "#address/layouts"
import { S42_ADDRESS_LAYOUTS, S42_LAYOUT_RECORDS, S42_READ_LAYOUTS } from "#address/layouts/s42"
import { UNADDRESSED_JURISDICTIONS } from "#address/layouts/unaddressed"
import { S42TemplateStatus } from "#address/s42-templates"
import { RequiredComponentsStatus, validateRequiredComponents, type ValidationComponentInput } from "#address/validate"
import type { ComponentTag } from "#component"

describe("validateRequiredComponents across postal regimes", () => {
	it("validates US street, intersection, P.O. Box, and incomplete addresses", () => {
		const valid = validateRequiredComponents(
			{
				house_number: "1600",
				street: "Pennsylvania Ave NW",
				locality: "Washington",
				region: "DC",
				postcode: "20500",
			},
			" us "
		)

		expect(valid).toEqual({
			status: RequiredComponentsStatus.Valid,
			country: "US",
			missing: [],
			present: ["house_number", "street", "locality", "region", "postcode"],
			expected: ["house_number", "street", "locality", "region", "postcode"],
			s42TemplateStatus: S42TemplateStatus.Read,
		})

		const intersection = validateRequiredComponents(
			{
				intersection_a: "Market St",
				intersection_b: "Castro St",
				locality: "San Francisco",
				region: "CA",
				postcode: "94114",
			},
			"US"
		)

		expect(intersection.status).toBe(RequiredComponentsStatus.Valid)
		expect(intersection.missing).toEqual([])

		const partialIntersection = validateRequiredComponents(
			{
				intersection_a: "Market St",
				locality: "San Francisco",
				region: "CA",
				postcode: "94114",
			},
			"US"
		)

		expect(partialIntersection.status).toBe(RequiredComponentsStatus.Incomplete)
		expect(partialIntersection.missing).toEqual(["intersection_b"])

		const poBox = validateRequiredComponents(
			{
				po_box: "PO Box 123",
				locality: "Washington",
				region: "DC",
				postcode: "20500",
			},
			"US"
		)

		expect(poBox.status).toBe(RequiredComponentsStatus.Valid)
		expect(poBox.missing).toEqual([])

		const incomplete = validateRequiredComponents(
			{
				house_number: "1600",
				street: "Pennsylvania Ave NW",
				locality: "Washington",
				region: "   ",
				postcode: null,
				unit: undefined,
			},
			"US"
		)

		expect(incomplete.status).toBe(RequiredComponentsStatus.Incomplete)
		expect(incomplete.missing).toEqual(["region", "postcode"])
		expect(incomplete.present).toEqual(["house_number", "street", "locality"])
	})

	it("validates GB, FR, DE, ZA, and NZ without demanding region or secondary slots", () => {
		const cases: ReadonlyArray<{
			readonly country: string
			readonly valid: ValidationComponentInput
			readonly omittedTag: ComponentTag
			readonly s42: S42TemplateStatus
		}> = [
			{
				country: "GB",
				valid: { house_number: "64", street: "Middlesex Street", locality: "London", postcode: "E1 7EZ" },
				omittedTag: "postcode",
				s42: S42TemplateStatus.Read,
			},
			{
				country: "FR",
				valid: {
					house_number: "55",
					street: "Rue du Faubourg Saint-Honoré",
					locality: "Paris",
					postcode: "75008",
				},
				omittedTag: "postcode",
				s42: S42TemplateStatus.Read,
			},
			{
				country: "DE",
				valid: { street: "Pariser Platz", house_number: "1", locality: "Berlin", postcode: "10117" },
				omittedTag: "street",
				s42: S42TemplateStatus.Read,
			},
			{
				country: "ZA",
				valid: { house_number: "1", street: "Adderley Street", locality: "Cape Town", postcode: "8001" },
				omittedTag: "postcode",
				s42: S42TemplateStatus.Read,
			},
			{
				country: "NZ",
				valid: { house_number: "31", street: "Rawene Road", locality: "Auckland", postcode: "0626" },
				omittedTag: "locality",
				s42: S42TemplateStatus.Read,
			},
		]

		for (const entry of cases) {
			const ok = validateRequiredComponents(entry.valid, entry.country)

			expect(ok.status, entry.country).toBe(RequiredComponentsStatus.Valid)
			expect(ok.missing, entry.country).toEqual([])
			expect(ok.expected, entry.country).not.toContain("region")
			expect(ok.expected, entry.country).not.toContain("unit")
			expect(ok.expected, entry.country).not.toContain("venue")
			expect(ok.expected, entry.country).not.toContain("country")
			expect(ok.s42TemplateStatus, entry.country).toBe(entry.s42)

			const reduced: ValidationComponentInput = { ...entry.valid, [entry.omittedTag]: "" }
			const incomplete = validateRequiredComponents(reduced, entry.country)

			expect(incomplete.status, entry.country).toBe(RequiredComponentsStatus.Incomplete)
			expect(incomplete.missing, entry.country).toEqual([entry.omittedTag])
		}
	})

	it("validates IN, BR, and KR with region and postcode", () => {
		const india = validateRequiredComponents(
			{
				house_number: "12",
				street: "Barakhamba Road",
				locality: "New Delhi",
				region: "Delhi",
				postcode: "110001",
			},
			"IN"
		)

		expect(india.status).toBe(RequiredComponentsStatus.Valid)
		expect(india.s42TemplateStatus).toBe(S42TemplateStatus.None)

		expect(
			validateRequiredComponents({ house_number: "12", street: "Barakhamba Road", locality: "New Delhi" }, "IN").missing
		).toEqual(["region", "postcode"])

		const brazil = validateRequiredComponents(
			{
				street: "Avenida Paulista",
				house_number: "1578",
				locality: "São Paulo",
				region: "SP",
				postcode: "01310-200",
			},
			"BR"
		)

		expect(brazil.status).toBe(RequiredComponentsStatus.Valid)
		expect(brazil.s42TemplateStatus).toBe(S42TemplateStatus.Read)

		expect(
			validateRequiredComponents({ street: "Avenida Paulista", house_number: "1578", locality: "São Paulo" }, "BR")
				.missing
		).toEqual(["region", "postcode"])

		const korea = validateRequiredComponents(
			{
				region: "서울특별시",
				locality: "서초구",
				street: "서초대로",
				house_number: "325",
				postcode: "06600",
			},
			"KR"
		)

		expect(korea.status).toBe(RequiredComponentsStatus.Valid)
		expect(korea.s42TemplateStatus).toBe(S42TemplateStatus.Read)

		expect(
			validateRequiredComponents(
				{ region: "서울특별시", locality: "서초구", street: "서초대로", house_number: "325" },
				"KR"
			).missing
		).toEqual(["postcode"])
	})

	it("validates block-based JP addresses without demanding a street and accepts subregion for locality", () => {
		const tokyoWithSubregion = validateRequiredComponents(
			{
				postcode: "100-0005",
				region: "東京都",
				subregion: "千代田区",
				dependent_locality: "丸の内",
				house_number: "1-9-1",
			},
			"JP"
		)

		expect(tokyoWithSubregion.status).toBe(RequiredComponentsStatus.Valid)
		expect(tokyoWithSubregion.missing).toEqual([])
		expect(tokyoWithSubregion.expected).toEqual(["postcode", "region", "locality", "house_number"])
		expect(tokyoWithSubregion.s42TemplateStatus).toBe(S42TemplateStatus.None)

		const tokyoWithLocality = validateRequiredComponents(
			{
				postcode: "100-0005",
				region: "東京都",
				locality: "千代田区",
				house_number: "1-9-1",
			},
			"JP"
		)

		expect(tokyoWithLocality.status).toBe(RequiredComponentsStatus.Valid)

		const missingMunicipality = validateRequiredComponents(
			{
				postcode: "100-0005",
				region: "東京都",
				house_number: "1-9-1",
			},
			"JP"
		)

		expect(missingMunicipality.status).toBe(RequiredComponentsStatus.Incomplete)
		expect(missingMunicipality.missing).toEqual(["locality"])
	})

	it("handles postcode-less countries (HK and AE) without requiring a postcode", () => {
		const hongKong = validateRequiredComponents(
			{
				house_number: "21",
				street: "Jordan Road",
				locality: "Yau Tsim Mong",
				region: "Kowloon",
			},
			"HK"
		)

		expect(hongKong.status).toBe(RequiredComponentsStatus.Valid)
		expect(hongKong.expected).not.toContain("postcode")

		const emirates = validateRequiredComponents(
			{
				house_number: "1",
				street: "Sheikh Mohammed bin Rashid Blvd",
				locality: "Dubai",
			},
			"AE"
		)

		expect(emirates.status).toBe(RequiredComponentsStatus.Valid)
		expect(emirates.expected).toEqual(["house_number", "street", "locality"])
	})

	it("skips fixedSlot fallback fields such as PR region, GU region, and GI locality", () => {
		const pr = validateRequiredComponents(
			{
				house_number: "100",
				street: "Calle Fortaleza",
				locality: "San Juan",
				postcode: "00901",
			},
			"PR"
		)

		expect(pr.status).toBe(RequiredComponentsStatus.Valid)
		expect(pr.expected).not.toContain("region")
		expect(pr.missing).toEqual([])

		const gu = validateRequiredComponents(
			{
				house_number: "123",
				street: "Marine Corps Dr",
				locality: "Hagatna",
				postcode: "96910",
			},
			"GU"
		)

		expect(gu.status).toBe(RequiredComponentsStatus.Valid)
		expect(gu.expected).not.toContain("region")

		const gi = validateRequiredComponents(
			{
				house_number: "10",
				street: "Main Street",
				postcode: "GX11 1AA",
			},
			"GI"
		)

		expect(gi.status).toBe(RequiredComponentsStatus.Valid)
		expect(gi.expected).not.toContain("locality")
	})

	it("validates all 72 SAFD-read S42 layouts according to their documented postcode presence", () => {
		for (const [code, record] of Object.entries(S42_LAYOUT_RECORDS)) {
			const layout = S42_ADDRESS_LAYOUTS[code] ?? S42_READ_LAYOUTS[code]

			expect(layout, code).toBeDefined()

			const base: ValidationComponentInput = {
				house_number: "10",
				street: "Main Road",
				po_box: "PO Box 10",
				locality: "Capital",
				region: "Central",
				...(record.postcode === "absent" ? {} : { postcode: "10001" }),
			}

			const result = validateRequiredComponents(base, code, { layout })

			expect(result.status, code).toBe(RequiredComponentsStatus.Valid)
			expect(result.s42TemplateStatus, code).toBe(S42TemplateStatus.Read)

			if (record.postcode === "absent") {
				expect(result.expected, code).not.toContain("postcode")
			} else {
				expect(result.expected, code).toContain("postcode")
			}
		}
	})

	it("returns no_layout for countries with no registered layout without falling back to US defaults", () => {
		for (const code of [
			"AG",
			"AQ",
			"BQ",
			"BV",
			"MS",
			"SX",
			"TF",
			...Object.keys(UNADDRESSED_JURISDICTIONS),
			"ZZ",
			"",
		]) {
			const result = validateRequiredComponents({ house_number: "1", street: "Main St", locality: "Town" }, code)

			expect(result.status, code).toBe(RequiredComponentsStatus.NoLayout)
			expect(result.country, code).toBe(code.trim().toUpperCase())
			expect(result.expected, code).toEqual([])
			expect(result.missing, code).toEqual([])
			expect(result.present, code).toEqual(["house_number", "street", "locality"])
			expect(result.s42TemplateStatus, code).toBe(S42TemplateStatus.None)
		}
	})

	it("supports custom layout overrides with either alternations and fixed slots", () => {
		const custom = addr`${either(addr`${SLOTS.street} ${SLOTS.house_number}`, addr`${SLOTS.block}`)}
${fixedSlot("region", "FIXED")}
${SLOTS.locality}`

		expect(validateRequiredComponents({ block: "B-4", locality: "District 1" }, "US", { layout: custom }).status).toBe(
			RequiredComponentsStatus.Valid
		)

		expect(
			validateRequiredComponents({ street: "Main", house_number: "5", locality: "District 1" }, "US", {
				layout: custom,
			}).status
		).toBe(RequiredComponentsStatus.Valid)

		expect(validateRequiredComponents({ locality: "District 1" }, "US", { layout: custom }).missing).toEqual([
			"street",
			"house_number",
		])
	})

	it("supports explicit script selection for two-script countries", () => {
		const jpLatin = validateRequiredComponents(
			{
				house_number: "1-9-1",
				street: "Marunouchi",
				locality: "Chiyoda-ku",
				region: "Tokyo",
				postcode: "100-0005",
			},
			"JP",
			{ script: "latin" }
		)

		expect(jpLatin.status).toBe(RequiredComponentsStatus.Valid)
		expect(jpLatin.expected).toContain("street")
		expect(jpLatin.expected).toContain("locality")
	})

	it("treats region as optional for capital-city and domestic postal rules in AZ, BY, CR, EC, KM, and RO", () => {
		const cases: ReadonlyArray<{
			readonly country: string
			readonly withoutRegion: ValidationComponentInput
			readonly withRegion: ValidationComponentInput
		}> = [
			{
				country: "AZ",
				withoutRegion: {
					street: "Zərifə Əliyeva küç.",
					house_number: "9",
					postcode: "AZ1000",
					locality: "Bakı şəh.",
				},
				withRegion: {
					street: "Rashid Behbudov küç.",
					house_number: "55",
					postcode: "AZ6715",
					locality: "Nehrəm kəndi",
					region: "Naxçivan Muxtar Respublikasi",
				},
			},
			{
				country: "BY",
				withoutRegion: {
					street: "пр-т Машерова",
					house_number: "1",
					postcode: "220005",
					locality: "г. Минск",
				},
				withRegion: {
					street: "пр-т Мира",
					house_number: "28",
					postcode: "223709",
					locality: "г. Солигорск",
					region: "Минская обл.",
				},
			},
			{
				country: "CR",
				withoutRegion: {
					street: "Av 16 Ca 50",
					house_number: "#50",
					locality: "Mata Redonda",
					postcode: "10108",
				},
				withRegion: {
					street: "Ca 15 Av 37",
					house_number: "#55",
					region: "Heredia",
					locality: "San Rafael",
					postcode: "40501",
				},
			},
			{
				country: "EC",
				withoutRegion: {
					street: "Francisco Dalmau",
					house_number: "547",
					postcode: "170303",
					locality: "Quito",
				},
				withRegion: {
					street: "10 de Agosto",
					house_number: "1926",
					postcode: "090303",
					locality: "GUAYAQUIL",
					region: "GUAYAS",
				},
			},
			{
				country: "KM",
				withoutRegion: {
					house_number: "15",
					street: "Rue Ahmed Djoumoi",
					postcode: "KM 30141",
					locality: "Moroni",
				},
				withRegion: {
					po_box: "BP 53",
					postcode: "KM 20110",
					locality: "Fomboni",
					region: "Mohéli",
				},
			},
			{
				country: "RO",
				withoutRegion: {
					street: "Calea Giulesti",
					house_number: "6-8",
					postcode: "060274",
					locality: "BUCHAREST",
				},
				withRegion: {
					street: "Bulevard Averescu Alexandru",
					house_number: "3-A",
					postcode: "435602",
					locality: "Baia Mare",
					region: "Jud. Maramureş",
				},
			},
		]

		for (const entry of cases) {
			const noRegion = validateRequiredComponents(entry.withoutRegion, entry.country)

			expect(noRegion.status, `${entry.country} without region`).toBe(RequiredComponentsStatus.Valid)
			expect(noRegion.missing, `${entry.country} without region`).toEqual([])
			expect(noRegion.expected, `${entry.country} expected`).not.toContain("region")

			const full = validateRequiredComponents(entry.withRegion, entry.country)

			expect(full.status, `${entry.country} with region`).toBe(RequiredComponentsStatus.Valid)
			expect(full.missing, `${entry.country} with region`).toEqual([])
		}
	})

	it("validates KY island-as-region semantics without requiring a separate locality", () => {
		const poBoxWithRegion = validateRequiredComponents(
			{
				po_box: "P.O. Box 802",
				region: "Grand Cayman",
				postcode: "KY1-1103",
			},
			"KY"
		)

		expect(poBoxWithRegion.status).toBe(RequiredComponentsStatus.Valid)
		expect(poBoxWithRegion.missing).toEqual([])
		expect(poBoxWithRegion.expected).toEqual(["house_number", "street", "region", "postcode"])
		expect(poBoxWithRegion.expected).not.toContain("locality")

		const streetWithRegion = validateRequiredComponents(
			{
				house_number: "121",
				street: "South Church Street",
				region: "Cayman Brac",
				postcode: "KY2-2101",
			},
			"KY"
		)

		expect(streetWithRegion.status).toBe(RequiredComponentsStatus.Valid)
		expect(streetWithRegion.missing).toEqual([])

		// UPU S42 (`cymEn.pdf`) maps the island name to `town` (`locality`); accept it for the island slot too.
		const s42WithLocality = validateRequiredComponents(
			{
				house_number: "27",
				street: "Hospital Road",
				locality: "Grand Cayman",
				postcode: "KY1-9001",
			},
			"KY"
		)

		expect(s42WithLocality.status).toBe(RequiredComponentsStatus.Valid)
		expect(s42WithLocality.missing).toEqual([])

		const missingIsland = validateRequiredComponents(
			{
				po_box: "P.O. Box 802",
				postcode: "KY1-1103",
			},
			"KY"
		)

		expect(missingIsland.status).toBe(RequiredComponentsStatus.Incomplete)
		expect(missingIsland.missing).toEqual(["region"])
	})

	it("validates every registered country layout cleanly when fed its expected slots", () => {
		for (const code of Object.keys(ADDRESS_LAYOUTS)) {
			const empty = validateRequiredComponents({}, code)

			expect(empty.status, code).toBe(RequiredComponentsStatus.Incomplete)
			expect(empty.expected.length, code).toBeGreaterThan(0)
			expect(empty.missing, code).toEqual(empty.expected)

			const filled: ValidationComponentInput = Object.fromEntries(empty.expected.map((tag) => [tag, `sample-${tag}`]))
			const valid = validateRequiredComponents(filled, code)

			expect(valid.status, code).toBe(RequiredComponentsStatus.Valid)
			expect(valid.missing, code).toEqual([])
		}

		for (const member of addressSystemMembers()) {
			const layout = layoutForCountry(member.country, member.script)

			expect(layout, `${member.country}/${member.script}`).not.toBeNull()

			const empty = validateRequiredComponents({}, member.country, { script: member.script })

			expect(empty.status, `${member.country}/${member.script}`).toBe(RequiredComponentsStatus.Incomplete)
			expect(empty.missing, `${member.country}/${member.script}`).toEqual(empty.expected)

			const filled: ValidationComponentInput = Object.fromEntries(empty.expected.map((tag) => [tag, `val-${tag}`]))
			const full = validateRequiredComponents(filled, member.country, { script: member.script })

			expect(full.status, `${member.country}/${member.script}`).toBe(RequiredComponentsStatus.Valid)
			expect(full.missing, `${member.country}/${member.script}`).toEqual([])

			for (const tag of empty.expected) {
				const dropped: ValidationComponentInput = { ...filled, [tag]: undefined }
				const partial = validateRequiredComponents(dropped, member.country, { script: member.script })

				expect(partial.status, `${member.country}/${member.script} missing ${tag}`).toBe(
					RequiredComponentsStatus.Incomplete
				)

				expect(partial.missing, `${member.country}/${member.script} missing ${tag}`).toContain(tag)
			}
		}
	})
})
