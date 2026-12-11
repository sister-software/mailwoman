// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { obligationFindings, ObligationRefusal, parseObligationRefusals } from "#refusals"

describe("parseObligationRefusals", () => {
	it("reads repeated flags and a comma-separated variable alike, once each", () => {
		expect(
			parseObligationRefusals([
				"share-alike,data-residency,confidentiality,deletion-on-termination,third-party-software-restriction,unresolved",
				"share-alike",
				"data-residency",
				"confidentiality",
			])
		).toEqual([
			ObligationRefusal.ShareAlike,
			ObligationRefusal.DataResidency,
			ObligationRefusal.Confidentiality,
			ObligationRefusal.DeletionOnTermination,
			ObligationRefusal.ThirdPartySoftwareRestriction,
			ObligationRefusal.Unresolved,
		])
	})

	it("reads an empty variable as no refusal", () => {
		expect(parseObligationRefusals([""])).toEqual([])
	})

	it("refuses an unknown class rather than ignoring it", () => {
		expect(() => parseObligationRefusals(["share-alike", "copyleft"])).toThrow(/unknown obligation class "copyleft"/)
	})
})

describe("obligationFindings", () => {
	it("names the identifier that carries share-alike, not the expression as a whole", () => {
		const findings = obligationFindings("ODbL-1.0 AND CDLA-Permissive-2.0 AND CC-BY-4.0", [
			ObligationRefusal.ShareAlike,
		])

		expect(findings).toEqual([
			{ refusal: ObligationRefusal.ShareAlike, identifier: "ODbL-1.0", reason: "ODbL-1.0 carries share-alike" },
		])
	})

	it("names an identifier whose obligations are unrecorded under the unresolved class", () => {
		const findings = obligationFindings("LicenseRef-USGov-Public-Domain AND LicenseRef-OpenAddresses-PerSource", [
			ObligationRefusal.Unresolved,
		])

		expect(findings.map((finding) => finding.identifier)).toEqual(["LicenseRef-OpenAddresses-PerSource"])
	})

	it("finds no share-alike in an unresolved identifier, because its obligations are unknown rather than known", () => {
		expect(obligationFindings("LicenseRef-OpenAddresses-PerSource", [ObligationRefusal.ShareAlike])).toEqual([])
	})

	it("finds no share-alike or unresolved obligation on LicenseRef-Open-GNAF-EULA-2016", () => {
		expect(
			obligationFindings("LicenseRef-Open-GNAF-EULA-2016", [
				ObligationRefusal.ShareAlike,
				ObligationRefusal.DataResidency,
				ObligationRefusal.Unresolved,
			])
		).toEqual([])
	})

	it("names an identifier that carries data-residency under the data-residency class", () => {
		const findings = obligationFindings("CC-BY-4.0 AND LicenseRef-KR-Juso-Coordinates-Domestic-Only", [
			ObligationRefusal.DataResidency,
		])

		expect(findings).toEqual([
			{
				refusal: ObligationRefusal.DataResidency,
				identifier: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				reason: "LicenseRef-KR-Juso-Coordinates-Domestic-Only carries data-residency",
			},
		])

		expect(
			obligationFindings("LicenseRef-KR-Juso-Coordinates-Domestic-Only", [
				ObligationRefusal.ShareAlike,
				ObligationRefusal.Unresolved,
			])
		).toEqual([])
	})

	it("names confidentiality, deletion-on-termination, and third-party-software-restriction on LicenseRef-UPU-POSTCODE-Proprietary", () => {
		const findings = obligationFindings("CC-BY-4.0 AND LicenseRef-UPU-POSTCODE-Proprietary", [
			ObligationRefusal.Confidentiality,
			ObligationRefusal.DeletionOnTermination,
			ObligationRefusal.ThirdPartySoftwareRestriction,
		])

		expect(findings).toEqual([
			{
				refusal: ObligationRefusal.Confidentiality,
				identifier: "LicenseRef-UPU-POSTCODE-Proprietary",
				reason: "LicenseRef-UPU-POSTCODE-Proprietary carries confidentiality",
			},
			{
				refusal: ObligationRefusal.DeletionOnTermination,
				identifier: "LicenseRef-UPU-POSTCODE-Proprietary",
				reason: "LicenseRef-UPU-POSTCODE-Proprietary carries deletion-on-termination",
			},
			{
				refusal: ObligationRefusal.ThirdPartySoftwareRestriction,
				identifier: "LicenseRef-UPU-POSTCODE-Proprietary",
				reason: "LicenseRef-UPU-POSTCODE-Proprietary carries third-party-software-restriction",
			},
		])

		expect(
			obligationFindings("LicenseRef-UPU-POSTCODE-Proprietary", [
				ObligationRefusal.ShareAlike,
				ObligationRefusal.DataResidency,
				ObligationRefusal.Unresolved,
			])
		).toEqual([])
	})

	it("finds no identifier when no class is refused", () => {
		expect(obligationFindings("ODbL-1.0", [])).toEqual([])
	})
})
