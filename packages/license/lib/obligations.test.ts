// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	assertAdmissibleLicenseExpression,
	LicenseObligation,
	licenseIdentifiers,
	summarizeLicense,
} from "#obligations"

describe("summarizeLicense", () => {
	it("reports an empty obligation list for a public-domain dedication as a statement, not an absence", () => {
		const summary = summarizeLicense("CC0-1.0")

		expect(summary.recognized).toBe(true)
		expect(summary.obligations).toEqual([])
	})

	it("separates the two Datenlizenz Deutschland grants by their attribution term", () => {
		const zero = summarizeLicense("DL-DE-ZERO-2.0")
		const by = summarizeLicense("DL-DE-BY-2.0")

		expect(zero.recognized).toBe(true)
		expect(zero.obligations).toEqual([])
		expect(by.recognized).toBe(true)
		expect(by.obligations).toEqual([LicenseObligation.Attribution])
	})

	it("refuses to guess at NOASSERTION or a vendor-suffixed identifier", () => {
		for (const expression of ["NOASSERTION", "PDDL-1.0-USGov-NRCS"]) {
			const summary = summarizeLicense(expression)

			expect(summary.recognized).toBe(false)
			expect(summary.unrecognized).toEqual([expression])
		}
	})

	it("takes the union across an AND and an OR before a branch is chosen", () => {
		const summary = summarizeLicense("AGPL-3.0-only OR LicenseRef-Commercial")

		expect(summary.identifiers).toEqual(["AGPL-3.0-only", "LicenseRef-Commercial"])

		expect(summary.obligations).toEqual([
			LicenseObligation.Attribution,
			LicenseObligation.ShareAlike,
			LicenseObligation.SourceOffer,
		])

		expect(summarizeLicense("(OGL-UK-3.0 AND ODbL-1.0)").obligations).toEqual([
			LicenseObligation.Attribution,
			LicenseObligation.ShareAlike,
		])
	})

	it("keeps a WITH exception attached to its license", () => {
		expect(licenseIdentifiers("Apache-2.0 WITH LLVM-exception AND MIT")).toEqual([
			"Apache-2.0 WITH LLVM-exception",
			"MIT",
		])

		expect(summarizeLicense("Apache-2.0 WITH LLVM-exception").recognized).toBe(true)
	})

	it("records attribution and use_restriction without share_alike for LicenseRef-Open-GNAF-EULA-2016", () => {
		const summary = summarizeLicense("LicenseRef-Open-GNAF-EULA-2016")

		expect(summary.recognized).toBe(true)
		expect(summary.unrecognized).toEqual([])
		expect(summary.obligations).toEqual([LicenseObligation.Attribution, LicenseObligation.UseRestriction])
		expect(summary.obligations).not.toContain(LicenseObligation.ShareAlike)
		expect(() => assertAdmissibleLicenseExpression("LicenseRef-Open-GNAF-EULA-2016")).not.toThrow()
	})

	it("records attribution, data_residency, and use_restriction without share_alike for LicenseRef-KR-Juso-Coordinates-Domestic-Only", () => {
		const summary = summarizeLicense("LicenseRef-KR-Juso-Coordinates-Domestic-Only")

		expect(summary.recognized).toBe(true)
		expect(summary.unrecognized).toEqual([])

		expect(summary.obligations).toEqual([
			LicenseObligation.Attribution,
			LicenseObligation.DataResidency,
			LicenseObligation.UseRestriction,
		])

		expect(summary.obligations).not.toContain(LicenseObligation.ShareAlike)
		expect(() => assertAdmissibleLicenseExpression("LicenseRef-KR-Juso-Coordinates-Domestic-Only")).not.toThrow()
	})

	it("records confidentiality, deletion_on_termination, third_party_software_restriction, and use_restriction for LicenseRef-UPU-POSTCODE-Proprietary", () => {
		const summary = summarizeLicense("LicenseRef-UPU-POSTCODE-Proprietary")

		expect(summary.recognized).toBe(true)
		expect(summary.unrecognized).toEqual([])

		expect(summary.obligations).toEqual([
			LicenseObligation.Confidentiality,
			LicenseObligation.DeletionOnTermination,
			LicenseObligation.ThirdPartySoftwareRestriction,
			LicenseObligation.UseRestriction,
		])

		expect(summary.obligations).not.toContain(LicenseObligation.ShareAlike)
		expect(() => assertAdmissibleLicenseExpression("LicenseRef-UPU-POSTCODE-Proprietary")).not.toThrow()
	})

	it("recognizes verified national address-register LicenseRef identifiers with zero share-alike", () => {
		for (const id of [
			"LicenseRef-Vlaanderen-Gratis-Hergebruik-1.0",
			"LicenseRef-swisstopo-OGD",
			"LicenseRef-PDL-1.0",
			"LicenseRef-StatCan-Open-Licence",
			"LicenseRef-OGL-Yukon-2.0",
			"LicenseRef-BR-IBGE-Open-Data",
			"LicenseRef-GODL-India",
			"CC-BY-3.0-IGO",
		]) {
			const summary = summarizeLicense(id)

			expect(summary.recognized, id).toBe(true)
			expect(summary.obligations, id).toEqual([LicenseObligation.Attribution])
			expect(summary.obligations, id).not.toContain(LicenseObligation.ShareAlike)
			expect(() => assertAdmissibleLicenseExpression(id)).not.toThrow()
		}

		const poland = summarizeLicense("LicenseRef-PL-GUGiK-Open")

		expect(poland.recognized).toBe(true)
		expect(poland.obligations).toEqual([])

		const singapore = summarizeLicense("LicenseRef-Singapore-Open-Data-1.0")

		expect(singapore.recognized).toBe(true)
		expect(singapore.obligations).toEqual([LicenseObligation.Attribution, LicenseObligation.Indemnity])
		expect(singapore.obligations).not.toContain(LicenseObligation.ShareAlike)
		expect(() => assertAdmissibleLicenseExpression("LicenseRef-Singapore-Open-Data-1.0")).not.toThrow()

		const liechtenstein = summarizeLicense("LicenseRef-LI-LLV-OGD-2")

		expect(liechtenstein.recognized).toBe(true)

		expect(liechtenstein.obligations).toEqual([
			LicenseObligation.Attribution,
			LicenseObligation.NoticePassThrough,
			LicenseObligation.UseRestriction,
		])

		expect(liechtenstein.obligations).not.toContain(LicenseObligation.ShareAlike)
		expect(() => assertAdmissibleLicenseExpression("LicenseRef-LI-LLV-OGD-2")).not.toThrow()
	})
})

describe("assertAdmissibleLicenseExpression", () => {
	it("admits a known identifier, a defined LicenseRef, NOASSERTION, and expressions over them", () => {
		for (const expression of [
			"AGPL-3.0-only OR LicenseRef-Commercial",
			"LicenseRef-USGov-Public-Domain",
			"NOASSERTION",
			"OGL-UK-3.0",
			"CC-BY-4.0 AND ODbL-1.0",
		]) {
			expect(() => assertAdmissibleLicenseExpression(expression)).not.toThrow()
		}
	})

	it("refuses a vendor-suffixed identifier and a bare phrase, naming the identifier", () => {
		expect(() => assertAdmissibleLicenseExpression("PDDL-1.0-USGov-NRCS", "layer manifest")).toThrow(
			/layer manifest: "PDDL-1.0-USGov-NRCS" is not an admissible/u
		)

		expect(() => assertAdmissibleLicenseExpression("public-domain")).toThrow(/"public-domain"/u)
	})

	it("admits a known license with a WITH exception, as summarizeLicense recognizes it", () => {
		expect(summarizeLicense("Apache-2.0 WITH LLVM-exception").recognized).toBe(true)
		expect(() => assertAdmissibleLicenseExpression("Apache-2.0 WITH LLVM-exception AND MIT")).not.toThrow()
		expect(() => assertAdmissibleLicenseExpression("public-domain WITH LLVM-exception")).toThrow(/"public-domain/u)
	})
})
