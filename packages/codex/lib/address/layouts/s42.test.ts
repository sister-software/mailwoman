// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { ConventionSource } from "#address/convention-claims"
import { layoutCitationForCountry, layoutForCountry } from "#address/layouts"
import { GENERATED_ADDRESS_LAYOUTS } from "#address/layouts/generated"
import {
	S42_ADDRESS_LAYOUTS,
	S42_LAYOUT_RECORDS,
	S42_READ_LAYOUTS,
	S42_SUPERSEDING_LAYOUTS,
} from "#address/layouts/s42"
import { joinRendering, renderAddress } from "#address/render"
import { S42_TEMPLATE_JURISDICTIONS } from "#address/s42-templates"

describe("layouts read from a UPU Standardized Address Format Description", () => {
	it("covers a rendered jurisdiction only where libaddressinput states no print order", () => {
		// `S42_ADDRESS_LAYOUTS` fills only the gap the generated skeletons leave.
		// An entry for a country that already has a `fmt` belongs in `S42_READ_LAYOUTS`
		// so `layoutForCountry` stays unchanged while `conventionClaimForCountry` reports both readings.
		for (const code of Object.keys(S42_ADDRESS_LAYOUTS)) {
			expect(GENERATED_ADDRESS_LAYOUTS[code], code).toBeUndefined()
		}
	})

	it("keeps S42_ADDRESS_LAYOUTS and S42_READ_LAYOUTS disjoint and complete across all 72 inventory jurisdictions", () => {
		const renderedCodes = Object.keys(S42_ADDRESS_LAYOUTS)
		const comparisonCodes = Object.keys(S42_READ_LAYOUTS)

		expect(renderedCodes.toSorted()).toEqual(["BW", "DJ", "KM", "LC", "QA", "TT", "UG", "ZW"])
		expect(comparisonCodes).toHaveLength(64)

		for (const code of renderedCodes) {
			expect(S42_READ_LAYOUTS[code], code).toBeUndefined()
		}

		expect([...renderedCodes, ...comparisonCodes].toSorted()).toEqual([...S42_TEMPLATE_JURISDICTIONS].toSorted())
	})

	it("carries a metadata record for every one of the 72 S42 jurisdictions", () => {
		expect(Object.keys(S42_LAYOUT_RECORDS).toSorted()).toEqual([...S42_TEMPLATE_JURISDICTIONS].toSorted())
	})

	it("gives a country in S42_ADDRESS_LAYOUTS a rendered layout where libaddressinput had none", () => {
		for (const code of Object.keys(S42_ADDRESS_LAYOUTS)) {
			expect(layoutForCountry(code), code).toBe(S42_ADDRESS_LAYOUTS[code])
		}
	})

	it("records what each SAFD states about its own registration and archive receipt", () => {
		for (const [code, record] of Object.entries(S42_LAYOUT_RECORDS)) {
			if (record.approvedAt !== null) {
				expect(record.approvedAt, code).toMatch(/^\d{4}-\d{1,2}$/u)
			}

			if (record.reviewedAt !== null) {
				expect(record.reviewedAt, code).toMatch(/^\d{4}-\d{1,2}$/u)
			}

			expect(record.retrievedAt, code).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
			expect(record.sha256, code).toMatch(/^[0-9a-f]{64}$/u)
			expect(record.sampleSize, code).toBeGreaterThanOrEqual(0)
			expect(record.unexpressed.length, code).toBeGreaterThan(0)
		}
	})

	it("prints a postcode in each SAFD layout exactly where its metadata record says", () => {
		const rendered = (code: string): string => {
			const layout = S42_ADDRESS_LAYOUTS[code] ?? S42_READ_LAYOUTS[code]

			expect(layout, code).toBeDefined()

			return joinRendering(
				renderAddress(layout!, {
					house_number: "1",
					street: "Main",
					street_suffix: "Road",
					po_box: "PO Box 10",
					locality: "Springfield",
					region: "Midland",
					dependent_locality: "Elmside",
					postcode: "ZZ1 1ZZ",
					country: "Nowhere",
				})
			)
		}

		for (const [code, record] of Object.entries(S42_LAYOUT_RECORDS)) {
			const text = rendered(code)

			if (record.postcode === "absent") {
				expect(text, code).not.toContain("ZZ1 1ZZ")

				continue
			}

			expect(text, code).toContain("ZZ1 1ZZ")

			const postcodeAt = text.indexOf("ZZ1 1ZZ")
			const localityAt = text.indexOf("Springfield")

			expect(localityAt, code).toBeGreaterThanOrEqual(0)

			if (record.postcode === "before-locality") {
				expect(postcodeAt, code).toBeLessThan(localityAt)
			} else {
				expect(postcodeAt, code).toBeGreaterThan(localityAt)
			}
		}
	})

	it("renders reconciled S42 active layouts for RO, EC, and ZM with S42 primary citations", () => {
		for (const code of Object.keys(S42_SUPERSEDING_LAYOUTS)) {
			expect(layoutForCountry(code), code).toBe(S42_SUPERSEDING_LAYOUTS[code])
		}

		for (const code of ["EC", "RO", "ZM"]) {
			const citation = layoutCitationForCountry(code)

			expect(citation, code).not.toBeNull()
			expect(citation!.source, code).toBe(ConventionSource.PostalStandardS42)
			expect(citation!.sha256, code).toBe(S42_LAYOUT_RECORDS[code]!.sha256)
		}

		// Romania prints county on its own line when present and omits it for Bucharest.
		const bucharest = joinRendering(
			renderAddress(layoutForCountry("RO")!, {
				street: "Calea Giulesti",
				house_number: "6-8",
				postcode: "060274",
				locality: "BUCHAREST",
			})
		)

		expect(bucharest).toBe("Calea Giulesti 6-8\n060274 BUCHAREST")

		const cluj = joinRendering(
			renderAddress(layoutForCountry("RO")!, {
				street: "Bd. Libertății",
				house_number: "25",
				postcode: "400015",
				locality: "Cluj-Napoca",
				region: "Jud. Cluj",
			})
		)

		expect(cluj).toBe("Bd. Libertății 25\n400015 Cluj-Napoca\nJud. Cluj")

		// Ecuador drops the literal hyphen between postcode and locality and prints optional province below.
		const quito = joinRendering(
			renderAddress(layoutForCountry("EC")!, {
				street: "Francisco Dalmau",
				house_number: "547",
				postcode: "170303",
				locality: "Quito",
			})
		)

		expect(quito).toBe("Francisco Dalmau 547\n170303 Quito")

		const cuenca = joinRendering(
			renderAddress(layoutForCountry("EC")!, {
				street: "Av. 12 de Abril",
				house_number: "233",
				postcode: "010203",
				locality: "CUENCA",
				region: "AZUAY",
			})
		)

		expect(cuenca).toBe("Av. 12 de Abril 233\n010203 CUENCA\nAZUAY")

		// Zambia prints the 5-digit postcode before the locality (`10101 LUSAKA`).
		const lusaka = joinRendering(
			renderAddress(layoutForCountry("ZM")!, {
				house_number: "148A",
				street: "Cairo Road",
				dependent_locality: "Northmead",
				postcode: "10101",
				locality: "LUSAKA",
			})
		)

		expect(lusaka).toBe("148A Cairo Road\nNorthmead\n10101 LUSAKA")
	})
})
