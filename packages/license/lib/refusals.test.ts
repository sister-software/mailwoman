// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	assertOSMStandardizationAccepted,
	obligationFindings,
	ObligationRefusal,
	OSMStandardizationRefusedError,
	parseDataPolicy,
	refusesShareAlike,
} from "#refusals"

describe("parseDataPolicy", () => {
	it("expands standard to no refusals and strict to every refusal class", () => {
		expect(parseDataPolicy("standard")).toEqual([])
		expect(parseDataPolicy(undefined)).toEqual([])
		expect(parseDataPolicy("")).toEqual([])

		expect(parseDataPolicy("strict")).toEqual([
			ObligationRefusal.ShareAlike,
			ObligationRefusal.DataResidency,
			ObligationRefusal.Confidentiality,
			ObligationRefusal.DeletionOnTermination,
			ObligationRefusal.ThirdPartySoftwareRestriction,
			ObligationRefusal.Unresolved,
		])
	})

	it("reads repeated flags and comma-separated rules alike, deduplicated", () => {
		expect(
			parseDataPolicy([
				"no-share-alike,no-data-residency,no-confidentiality,no-deletion-on-termination,no-third-party-software-restriction,no-unresolved",
				"no-share-alike",
				"no-data-residency",
				"no-confidentiality",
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

	it("refuses an unknown token rather than ignoring it", () => {
		expect(() => parseDataPolicy(["no-share-alike", "copyleft"])).toThrow(/unknown data policy "copyleft"/)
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

	it("recognizes LicenseRef-Customer-Private with zero obligations under strict policy", () => {
		expect(obligationFindings("LicenseRef-Customer-Private", parseDataPolicy("strict"))).toEqual([])
	})
})

describe("assertOSMStandardizationAccepted", () => {
	it("permits false under every policy and permits true when share-alike is not refused", () => {
		expect(refusesShareAlike(parseDataPolicy("standard"))).toBe(false)
		expect(refusesShareAlike(parseDataPolicy("no-share-alike"))).toBe(true)
		expect(refusesShareAlike(parseDataPolicy("strict"))).toBe(true)

		expect(() => assertOSMStandardizationAccepted(false, "no-share-alike")).not.toThrow()
		expect(() => assertOSMStandardizationAccepted(false, "strict")).not.toThrow()
		expect(() => assertOSMStandardizationAccepted(true, undefined)).not.toThrow()
		expect(() => assertOSMStandardizationAccepted(true, "standard")).not.toThrow()
		expect(() => assertOSMStandardizationAccepted(true, "no-unresolved")).not.toThrow()
	})

	it("refuses allowOSMStandardization=true under no-share-alike and strict", () => {
		expect(() => assertOSMStandardizationAccepted(true, "no-share-alike")).toThrow(OSMStandardizationRefusedError)
		expect(() => assertOSMStandardizationAccepted(true, "strict")).toThrow(OSMStandardizationRefusedError)
	})
})
