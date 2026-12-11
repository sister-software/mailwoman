// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	fromS42Elements,
	S42_COUNTRY_OVERRIDES,
	S42_ELEMENTS,
	S42ElementGroup,
	s42ElementForCode,
	s42ElementForName,
	s42MappingForCountry,
	toS42Elements,
	type S42ElementCode,
} from "#address/crosswalk"
import { COMPONENT_TAGS } from "#component"
import { ISO2_TO_NAME } from "#country"

const KNOWN_TAGS = new Set<string>(COMPONENT_TAGS)
const KNOWN_GROUPS = new Set<string>(Object.values(S42ElementGroup))

describe("UPU S42 U40.* element table", () => {
	it("contains all 76 distinct U40.* codes in ascending order with valid groups and tags", () => {
		expect(S42_ELEMENTS).toHaveLength(76)

		const codes = S42_ELEMENTS.map((spec) => spec.code)
		const names = S42_ELEMENTS.map((spec) => spec.name)

		expect(new Set(codes).size).toBe(76)
		expect(new Set(names).size).toBe(76)
		expect(codes.toSorted((a, b) => a.localeCompare(b))).toEqual(codes)

		for (const spec of S42_ELEMENTS) {
			expect(spec.code).toMatch(/^U40\.\d{2}\.\d{2}\.\d{2}$/u)
			expect(KNOWN_GROUPS.has(spec.group), spec.code).toBe(true)

			if (spec.defaultTag !== null) {
				expect(KNOWN_TAGS.has(spec.defaultTag), `${spec.code} -> ${spec.defaultTag}`).toBe(true)
			}
		}
	})

	it("resolves every one of the 76 codes by code and by canonical name, case-insensitively", () => {
		for (const spec of S42_ELEMENTS) {
			expect(s42ElementForCode(spec.code)).toEqual(spec)
			expect(s42ElementForCode(` ${spec.code.toLowerCase()} `)).toEqual(spec)
			expect(s42ElementForName(spec.name)).toEqual(spec)
			expect(s42ElementForName(`  ${spec.name.toUpperCase()}  `)).toEqual(spec)
		}

		// Recognized SAFD U40 element name variants resolve to canonical specs.
		expect(s42ElementForName("postcode pos 1 part 3")?.code).toBe("U40.13.11.21")
		expect(s42ElementForName("del serv type")?.code).toBe("U40.19.11.11")
		expect(s42ElementForName("del serv ind")?.code).toBe("U40.19.11.21")
		expect(s42ElementForName("prec sec thoro type")?.code).toBe("U40.21.21.11")
		expect(s42ElementForName("terti thoro qualifier")?.code).toBe("U40.21.21.11")

		// Non-U40 addressee/mailee codes and unknown strings return null.
		expect(s42ElementForCode("U10.06.00.00")).toBeNull()
		expect(s42ElementForCode("U20.00.00.00")).toBeNull()
		expect(s42ElementForCode("U40.99.99.99")).toBeNull()
		expect(s42ElementForName("given name")).toBeNull()
		expect(s42ElementForName("mailee org name")).toBeNull()
		expect(s42ElementForName("")).toBeNull()
	})

	it("marks supplementary delivery point metadata, multi-country region, and default delivery service qualifier as unmapped", () => {
		const unmappedByDefault: readonly S42ElementCode[] = [
			"U40.34.00.00",
			"U40.34.11.00",
			"U40.34.12.00",
			"U40.35.00.00",
			"U40.43.00.00",
		]

		for (const code of unmappedByDefault) {
			expect(s42ElementForCode(code)?.defaultTag, code).toBeNull()
			expect(fromS42Elements({ [code]: "sample" })).toEqual({})
		}
	})
})

describe("toS42Elements and fromS42Elements default crosswalk", () => {
	it("round-trips standard Western address components losslessly", () => {
		const input = {
			house_number: "6220",
			street_prefix: "SE",
			street: "Salmon",
			street_suffix: "St",
			unit: "Apt 4B",
			building_name: "Cedar Court",
			building_number: "2",
			dependent_locality: "Sunnyside",
			locality: "Portland",
			subregion: "Multnomah County",
			region: "OR",
			postcode: "97215",
			country: "United States",
		}

		const s42 = toS42Elements(input, { country: "US" })

		expect(s42).toEqual({
			"U40.24.00.00": "6220",
			"U40.21.11.11": "SE",
			"U40.21.00.00": "Salmon",
			"U40.21.11.22": "St",
			"U40.32.00.00": "Apt 4B",
			"U40.26.00.00": "Cedar Court",
			"U40.26.11.21": "2",
			"U40.17.00.00": "Sunnyside",
			"U40.16.00.00": "Portland",
			"U40.15.21.00": "Multnomah County",
			"U40.15.00.00": "OR",
			"U40.13.00.00": "97215",
			"U40.14.00.00": "United States",
		})

		expect(fromS42Elements(s42, { country: "US" })).toEqual(input)
	})

	it("accepts canonical S42 element names and joins multi-part elements projecting onto one tag", () => {
		const parsed = fromS42Elements({
			"given name": "Jane",
			surname: "Doe",
			"prim del serv type": "P.O. Box",
			"prim del serv ind": "309",
			"postcode pos 1 part 1": "97215",
			"postcode pos 1 part 2": "1234",
			floor: "Floor 3",
			door: "Suite 302",
			town: "Portland",
			region: "OR",
			"supp del point data": "+1 503 555 0100",
		})

		expect(parsed).toEqual({
			po_box: "P.O. Box 309",
			postcode: "97215 1234",
			unit: "Floor 3 Suite 302",
			locality: "Portland",
			region: "OR",
		})
	})

	it("omits null, undefined, whitespace-only, non-U40, and unknown keys without fabricating fields", () => {
		expect(
			toS42Elements({
				house_number: " 10 ",
				street: "  ",
				locality: null,
				region: undefined,
				attention: "c/o Jane Doe",
				unknown_field: "ignored",
			})
		).toEqual({ "U40.24.00.00": "10" })

		expect(
			fromS42Elements({
				"U40.13.00.00": " 75008 ",
				"U40.16.00.00": "   ",
				"U40.15.00.00": null,
				"U10.08.00.00": "Martin",
				"U40.34.00.00": "Doorbell 1234",
			})
		).toEqual({ postcode: "75008" })
	})

	it("maps venue and building_name to distinct building U40 codes without collision", () => {
		const s42 = toS42Elements({
			venue: "Blue Heron Clinic",
			building_name: "Building A",
			house_number: "42",
			street: "Fictional Way",
			locality: "London",
		})

		expect(s42["U40.26.11.00"]).toBe("Blue Heron Clinic")
		expect(s42["U40.26.00.00"]).toBe("Building A")
	})

	it("maps every one of the 76 U40.* codes consistently through fromS42Elements", () => {
		for (const spec of S42_ELEMENTS) {
			const result = fromS42Elements({ [spec.code]: "VAL" })

			if (spec.defaultTag === null) {
				expect(result, spec.code).toEqual({})
			} else {
				expect(result, spec.code).toEqual({ [spec.defaultTag]: "VAL" })
			}
		}
	})
})

describe("per-country S42 semantic overrides (10 audited edge countries)", () => {
	const AUDITED_COUNTRIES = ["CZ", "SK", "MK", "RS", "KY", "CL", "KR", "MN", "TZ", "UG"] as const

	it("registers overrides for all 10 audited edge countries and validates every code and tag", () => {
		expect(Object.keys(S42_COUNTRY_OVERRIDES).toSorted()).toEqual(AUDITED_COUNTRIES.toSorted())

		for (const cc of AUDITED_COUNTRIES) {
			const override = S42_COUNTRY_OVERRIDES[cc]

			expect(override, cc).toBeDefined()
			expect(override?.country).toBe(cc)
			expect(ISO2_TO_NAME.get(cc), cc).toBeDefined()
			expect(override?.rationale.length, cc).toBeGreaterThan(20)

			const resolved = s42MappingForCountry(cc.toLowerCase())

			expect(resolved.country).toBe(cc)
			expect(resolved.hasCountryOverride).toBe(true)

			for (const [code, tag] of Object.entries(override!.codeToTag)) {
				expect(s42ElementForCode(code), `${cc}:${code}`).not.toBeNull()

				if (tag !== null) {
					expect(KNOWN_TAGS.has(tag!), `${cc}:${code}->${tag}`).toBe(true)
				}
			}

			for (const [tag, code] of Object.entries(override!.tagToCode)) {
				expect(KNOWN_TAGS.has(tag), `${cc}:${tag}`).toBe(true)
				expect(s42ElementForCode(code!), `${cc}:${tag}->${code}`).not.toBeNull()
			}
		}

		expect(s42MappingForCountry("FR").hasCountryOverride).toBe(false)
		expect(s42MappingForCountry(null)).toMatchObject({ country: null, hasCountryOverride: false })
	})

	it("maps delivery post office (U40.35.00.00) to locality and town (U40.16.00.00) to dependent_locality in CZ, SK, MK, RS", () => {
		const cases = [
			{ country: "CZ", locality: "PRAHA 916", dependent: "Roprachtice", postcode: "190 16" },
			{ country: "SK", locality: "Poprad", dependent: "Laštek", postcode: "058 06" },
			{ country: "MK", locality: "Drugovo", dependent: "Drenovo", postcode: "6261" },
			{ country: "RS", locality: "15000 Šabac", dependent: "Mišar", postcode: "271113" },
		] as const

		for (const item of cases) {
			const fromS42 = fromS42Elements(
				{
					"del serv qualifier": item.locality,
					town: item.dependent,
					postcode: item.postcode,
				},
				{ country: item.country }
			)

			expect(fromS42, item.country).toEqual({
				locality: item.locality,
				dependent_locality: item.dependent,
				postcode: item.postcode,
			})

			const toS42 = toS42Elements(fromS42, { country: item.country })

			expect(toS42, item.country).toEqual({
				"U40.35.00.00": item.locality,
				"U40.16.00.00": item.dependent,
				"U40.13.00.00": item.postcode,
			})

			expect(fromS42Elements(toS42, { country: item.country }), item.country).toEqual(fromS42)
		}
	})

	it("maps KY island name (U40.16.00.00 town) to region and round-trips", () => {
		const components = fromS42Elements(
			{ town: "Grand Cayman", postcode: "KY1-1104", "prim del serv type": "P.O. Box", "prim del serv ind": "309" },
			{ country: "KY" }
		)

		expect(components).toEqual({
			region: "Grand Cayman",
			postcode: "KY1-1104",
			po_box: "P.O. Box 309",
		})

		const s42 = toS42Elements({ region: "Grand Cayman", postcode: "KY1-1104" }, { country: "KY" })

		expect(s42).toEqual({ "U40.16.00.00": "Grand Cayman", "U40.13.00.00": "KY1-1104" })
		expect(fromS42Elements(s42, { country: "KY" })).toEqual({ region: "Grand Cayman", postcode: "KY1-1104" })
	})

	it("maps CL comuna (U40.15.21.00) to locality, region (U40.15.11.00) to region, and rural town (U40.16.00.00) to dependent_locality", () => {
		const components = fromS42Elements(
			{
				"region lev 1 pos 1": "REGION METROPOLITANA",
				"region lev 2 pos 1": "PROVIDENCIA",
				town: "LOS PELLINES",
				postcode: "7500646",
			},
			{ country: "CL" }
		)

		expect(components).toEqual({
			region: "REGION METROPOLITANA",
			locality: "PROVIDENCIA",
			dependent_locality: "LOS PELLINES",
			postcode: "7500646",
		})

		const s42 = toS42Elements(components, { country: "CL" })

		expect(s42).toEqual({
			"U40.15.11.00": "REGION METROPOLITANA",
			"U40.15.21.00": "PROVIDENCIA",
			"U40.16.00.00": "LOS PELLINES",
			"U40.13.00.00": "7500646",
		})

		expect(fromS42Elements(s42, { country: "CL" })).toEqual(components)
	})

	it("maps KR si/do, si/gun/gu, eup/myeon, bonbeon, and bubeon cleanly and round-trips", () => {
		const components = fromS42Elements(
			{
				"region lev 1 pos 1": "Seoul",
				"region lev 2 pos 1": "Seocho-gu",
				"region lev 3 pos 1": "Changnyeong-eup",
				thoro: "Seocho-daero",
				"prem id pos 1": "325",
				"extension designation": "12",
				postcode: "06600",
			},
			{ country: "KR" }
		)

		expect(components).toEqual({
			region: "Seoul",
			locality: "Seocho-gu",
			dependent_locality: "Changnyeong-eup",
			street: "Seocho-daero",
			house_number: "325",
			building_number: "12",
			postcode: "06600",
		})

		const s42 = toS42Elements(components, { country: "KR" })

		expect(s42).toEqual({
			"U40.15.11.00": "Seoul",
			"U40.15.21.00": "Seocho-gu",
			"U40.15.31.00": "Changnyeong-eup",
			"U40.21.00.00": "Seocho-daero",
			"U40.24.11.00": "325",
			"U40.28.00.00": "12",
			"U40.13.00.00": "06600",
		})

		expect(fromS42Elements(s42, { country: "KR" })).toEqual(components)
	})

	it("maps MN aimag/Ulaanbaatar, urban duureg and rural sum, and khoroo/bagh sub-districts", () => {
		const urban = fromS42Elements(
			{
				"region lev 1 pos 1": "Ulaanbaatar",
				"district lev 1 pos 1": "Sukhbaatar Dist",
				"district lev 2 pos 1": "15th khoroo",
				postcode: "15120",
			},
			{ country: "MN" }
		)

		expect(urban).toEqual({
			region: "Ulaanbaatar",
			locality: "Sukhbaatar Dist",
			dependent_locality: "15th khoroo",
			postcode: "15120",
		})

		const s42 = toS42Elements(urban, { country: "MN" })

		expect(s42).toEqual({
			"U40.15.11.00": "Ulaanbaatar",
			"U40.17.11.00": "Sukhbaatar Dist",
			"U40.17.21.00": "15th khoroo",
			"U40.13.00.00": "15120",
		})

		expect(fromS42Elements(s42, { country: "MN" })).toEqual(urban)

		const rural = fromS42Elements(
			{
				"region lev 1 pos 1": "Uvs",
				"region lev 2 pos 1": "Tarialan sum",
				"region lev 3 pos 1": "Tavan tolgoin bag",
			},
			{ country: "MN" }
		)

		expect(rural).toEqual({
			region: "Uvs",
			locality: "Tarialan sum",
			dependent_locality: "Tavan tolgoin bag",
		})
	})

	it("maps TZ region, district (wilaya), and ward (kata) cleanly and round-trips", () => {
		const components = fromS42Elements(
			{
				"region lev 1 pos 1": "DAR ES SALAAM",
				"region lev 2 pos 1": "Ilala",
				"region lev 3 pos 1": "Kivukoni",
				"prim thoro": "Samora",
				"succ prim thoro type": "Avenue",
				"prem id": "22",
				postcode: "11101",
			},
			{ country: "TZ" }
		)

		expect(components).toEqual({
			region: "DAR ES SALAAM",
			subregion: "Ilala",
			locality: "Kivukoni",
			street: "Samora",
			street_suffix: "Avenue",
			house_number: "22",
			postcode: "11101",
		})

		const s42 = toS42Elements(components, { country: "TZ" })

		expect(s42).toEqual({
			"U40.15.11.00": "DAR ES SALAAM",
			"U40.15.21.00": "Ilala",
			"U40.15.31.00": "Kivukoni",
			"U40.21.00.00": "Samora",
			"U40.21.11.22": "Avenue",
			"U40.24.00.00": "22",
			"U40.13.00.00": "11101",
		})

		expect(fromS42Elements(s42, { country: "TZ" })).toEqual(components)
	})

	it("maps UG region (U40.15.00.00) to locality and town (U40.16.00.00) to dependent_locality and round-trips", () => {
		const components = fromS42Elements(
			{
				region: "Kampala",
				town: "Nabbingo Village",
				thoro: "Kampala Road",
				"prem id": "22",
				postcode: "10000",
			},
			{ country: "UG" }
		)

		expect(components).toEqual({
			locality: "Kampala",
			dependent_locality: "Nabbingo Village",
			street: "Kampala Road",
			house_number: "22",
			postcode: "10000",
		})

		const s42 = toS42Elements(components, { country: "UG" })

		expect(s42).toEqual({
			"U40.15.00.00": "Kampala",
			"U40.16.00.00": "Nabbingo Village",
			"U40.21.00.00": "Kampala Road",
			"U40.24.00.00": "22",
			"U40.13.00.00": "10000",
		})

		expect(fromS42Elements(s42, { country: "UG" })).toEqual(components)
	})
})
