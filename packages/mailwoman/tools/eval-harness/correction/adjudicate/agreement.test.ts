// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONLFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { describe, expect, it } from "vitest"

import {
	AdjudicationPermittedAction,
	AdjudicationScope,
	AdjudicationStatus,
	loadAndValidateAdjudicationFile,
	validateAdjudicationRows,
} from "#tools/eval-harness/correction/adjudicate/agreement"

interface ReviewFields {
	permittedAction: string
	field: string
	originalValue: string
	targetValue: string
	acceptableRecordID: string
	locale: string
	scope: string
	adjudicationStatus: string
	registerSourceDate: string
	notes: string
}

function makeFlatRow(params: {
	caseID: string
	stratum?: string
	inclusionWeight: number
	r1: Partial<ReviewFields>
	r2: Partial<ReviewFields>
	consensus: Partial<ReviewFields>
}): Record<string, unknown> {
	const defaults: ReviewFields = {
		permittedAction: AdjudicationPermittedAction.Accept,
		field: "none",
		originalValue: "",
		targetValue: "",
		acceptableRecordID: "wof:101729803",
		locale: "en-US",
		scope: AdjudicationScope.Premise,
		adjudicationStatus: AdjudicationStatus.Clean,
		registerSourceDate: "usgov-nad 2026-12-21",
		notes: "verified against NAD",
	}

	const r1 = { ...defaults, ...params.r1 }
	const r2 = { ...defaults, ...params.r2 }
	const consensus = { ...defaults, ...params.consensus }

	return {
		caseID: params.caseID,
		stratum: params.stratum ?? "gleif_clean",
		inclusionWeight: params.inclusionWeight,
		reviewer1_permittedAction: r1.permittedAction,
		reviewer1_field: r1.field,
		reviewer1_originalValue: r1.originalValue,
		reviewer1_targetValue: r1.targetValue,
		reviewer1_acceptableRecordID: r1.acceptableRecordID,
		reviewer1_locale: r1.locale,
		reviewer1_scope: r1.scope,
		reviewer1_adjudicationStatus: r1.adjudicationStatus,
		reviewer1_registerSourceDate: r1.registerSourceDate,
		reviewer1_notes: r1.notes,
		reviewer2_permittedAction: r2.permittedAction,
		reviewer2_field: r2.field,
		reviewer2_originalValue: r2.originalValue,
		reviewer2_targetValue: r2.targetValue,
		reviewer2_acceptableRecordID: r2.acceptableRecordID,
		reviewer2_locale: r2.locale,
		reviewer2_scope: r2.scope,
		reviewer2_adjudicationStatus: r2.adjudicationStatus,
		reviewer2_registerSourceDate: r2.registerSourceDate,
		reviewer2_notes: r2.notes,
		consensus_permittedAction: consensus.permittedAction,
		consensus_field: consensus.field,
		consensus_originalValue: consensus.originalValue,
		consensus_targetValue: consensus.targetValue,
		consensus_acceptableRecordID: consensus.acceptableRecordID,
		consensus_locale: consensus.locale,
		consensus_scope: consensus.scope,
		consensus_adjudicationStatus: consensus.adjudicationStatus,
		consensus_registerSourceDate: consensus.registerSourceDate,
		consensus_notes: consensus.notes,
	}
}

describe("correction/adjudicate/agreement", () => {
	it("computes exact unweighted and Horvitz-Thompson-weighted agreement and Cohen's kappa across JSONL and CSV", async () => {
		// Four rows with inclusion weights [10, 10, 5, 5] (W = 30) yield exact kappas.
		// Status: unweighted Po=0.5, Pe=0.25, kappa=1/3, weighted Po=2/3, Pe=1/3, kappa=0.5.
		// Action: unweighted Po=0.75, Pe=5/16, kappa=7/11, weighted Po=5/6, Pe=13/36, kappa=17/23.
		const rows = [
			makeFlatRow({
				caseID: "case:1",
				inclusionWeight: 10,
				r1: { adjudicationStatus: "clean", permittedAction: "ACCEPT" },
				r2: { adjudicationStatus: "clean", permittedAction: "ACCEPT" },
				consensus: { adjudicationStatus: "clean", permittedAction: "ACCEPT" },
			}),
			makeFlatRow({
				caseID: "case:2",
				inclusionWeight: 10,
				r1: {
					adjudicationStatus: "verified_repair",
					permittedAction: "FIX",
					field: "locality",
					originalValue: "Redmund",
					targetValue: "Redmond",
				},
				r2: {
					adjudicationStatus: "verified_repair",
					permittedAction: "FIX",
					field: "locality",
					originalValue: "Redmund",
					targetValue: "Redmond",
				},
				consensus: {
					adjudicationStatus: "verified_repair",
					permittedAction: "FIX",
					field: "locality",
					originalValue: "Redmund",
					targetValue: "Redmond",
				},
			}),
			makeFlatRow({
				caseID: "case:3",
				inclusionWeight: 5,
				r1: { adjudicationStatus: "conflict", permittedAction: "CONFIRM", field: "postcode" },
				r2: { adjudicationStatus: "ambiguity", permittedAction: "CONFIRM", field: "postcode" },
				consensus: { adjudicationStatus: "conflict", permittedAction: "CONFIRM", field: "postcode" },
			}),
			makeFlatRow({
				caseID: "case:4",
				inclusionWeight: 5,
				r1: { adjudicationStatus: "clean", permittedAction: "ACCEPT" },
				r2: {
					adjudicationStatus: "verified_repair",
					permittedAction: "FIX",
					field: "postcode",
					originalValue: "98O52",
					targetValue: "98052",
				},
				consensus: { adjudicationStatus: "unknown", permittedAction: "ABSTAIN", field: "none" },
			}),
		]

		const { report } = validateAdjudicationRows(rows)

		expect(report.rowCount).toBe(4)
		expect(report.totalInclusionWeight).toBe(30)
		expect(report.reviewerDisagreementCount).toBe(2)
		expect(report.unresolvedConsensusUnknownCount).toBe(1)

		expect(report.adjudicationStatusAgreement.unweightedExactAgreement).toBeCloseTo(0.5, 10)
		expect(report.adjudicationStatusAgreement.unweightedChanceAgreement).toBeCloseTo(0.25, 10)
		expect(report.adjudicationStatusAgreement.unweightedCohenKappa).toBeCloseTo(1 / 3, 10)
		expect(report.adjudicationStatusAgreement.weightedExactAgreement).toBeCloseTo(2 / 3, 10)
		expect(report.adjudicationStatusAgreement.weightedChanceAgreement).toBeCloseTo(1 / 3, 10)
		expect(report.adjudicationStatusAgreement.weightedCohenKappa).toBeCloseTo(0.5, 10)

		expect(report.permittedActionAgreement.unweightedExactAgreement).toBeCloseTo(0.75, 10)
		expect(report.permittedActionAgreement.unweightedCohenKappa).toBeCloseTo(7 / 11, 10)
		expect(report.permittedActionAgreement.weightedExactAgreement).toBeCloseTo(5 / 6, 10)
		expect(report.permittedActionAgreement.weightedCohenKappa).toBeCloseTo(17 / 23, 10)

		// Round-trip both JSONL and CSV files through loadAndValidateAdjudicationFile.
		await using temp = await temporaryDirectory("adjudicate-agreement-")
		const jsonlPath = temp.path("completed.jsonl")
		const csvPath = temp.path("completed.csv")

		await writeLocalJSONLFile(rows, jsonlPath)

		const headers = Object.keys(rows[0]!)

		const escapeCSV = (value: unknown): string => {
			const text = String(value ?? "")

			return /[",\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text
		}

		const csvText = [
			headers.join(","),
			...rows.map((row) => headers.map((header) => escapeCSV(row[header])).join(",")),
		].join("\n")

		await writeLocalTextFile(`${csvText}\n`, csvPath)

		const fromJSONL = await loadAndValidateAdjudicationFile(jsonlPath)
		const fromCSV = await loadAndValidateAdjudicationFile(csvPath)

		expect(fromJSONL.report.adjudicationStatusAgreement.weightedCohenKappa).toBeCloseTo(0.5, 10)
		expect(fromCSV.report.adjudicationStatusAgreement.weightedCohenKappa).toBeCloseTo(0.5, 10)
		expect(fromCSV.report.permittedActionAgreement.weightedCohenKappa).toBeCloseTo(17 / 23, 10)
	})

	it("refuses incomplete, unreviewed, or schema-invalid adjudication sheets", () => {
		// Empty sheet.
		expect(() => validateAdjudicationRows([])).toThrow(/adjudication sheet is empty/u)

		// Blank reviewer2 / consensus (unreviewed blinded packet).
		const unreviewed = makeFlatRow({
			caseID: "case:blank",
			inclusionWeight: 1,
			r1: { adjudicationStatus: "clean", permittedAction: "ACCEPT" },
			r2: { adjudicationStatus: "", permittedAction: "", scope: "", registerSourceDate: "" },
			consensus: { adjudicationStatus: "", permittedAction: "", scope: "", registerSourceDate: "" },
		})

		expect(() => validateAdjudicationRows([unreviewed])).toThrow(/validation failed/u)

		// verified_repair with empty targetValue must be refused.
		const missingTarget = makeFlatRow({
			caseID: "case:missing-target",
			inclusionWeight: 1,
			r1: { adjudicationStatus: "verified_repair", permittedAction: "FIX", field: "locality", targetValue: "" },
			r2: { adjudicationStatus: "verified_repair", permittedAction: "FIX", field: "locality", targetValue: "Redmond" },
			consensus: {
				adjudicationStatus: "verified_repair",
				permittedAction: "FIX",
				field: "locality",
				targetValue: "Redmond",
			},
		})

		expect(() => validateAdjudicationRows([missingTarget])).toThrow(/targetValue must be non-empty/u)

		// Invalid registerSourceDate format must be refused.
		const badDate = makeFlatRow({
			caseID: "case:bad-date",
			inclusionWeight: 1,
			r1: { registerSourceDate: "usgov-nad" },
			r2: {},
			consensus: {},
		})

		expect(() => validateAdjudicationRows([badDate])).toThrow(/registerSourceDate/u)

		// Missing expected caseIDs must be refused.
		const validRow = makeFlatRow({ caseID: "case:only", inclusionWeight: 1, r1: {}, r2: {}, consensus: {} })

		expect(() =>
			validateAdjudicationRows([validRow], { expectedCaseIDs: new Set(["case:only", "case:missing"]) })
		).toThrow(/missing 1 expected caseID/u)
	})
})
