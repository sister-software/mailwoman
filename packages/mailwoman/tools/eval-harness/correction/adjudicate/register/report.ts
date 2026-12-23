// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CSV and Markdown formatters for the blinded `v2.1` register auto-triage spot-check packet.
 */

import { escapeCSVCell, escapeMarkdownCell } from "#tools/eval-harness/correction/adjudicate/register/queries"
import {
	type BlindedSpotCheckRow,
	REGISTER_TRIAGE_BUCKETS,
	type RegisterTriageSummary,
	type TriageRegisterEvidenceRecord,
} from "#tools/eval-harness/correction/adjudicate/register/types"

function formatRegisterRecordsText(records: readonly TriageRegisterEvidenceRecord[]): string {
	if (!records.length) return ""

	return records.map((rec) => `${rec.recordID} (${rec.releaseDate}): ${rec.summary}`).join(" | ")
}

/**
 * Formats the compact human spot-check packet as RFC 4180 CSV with zero Mailwoman model outputs.
 */
export function formatBlindedSpotCheckCSV(rows: readonly BlindedSpotCheckRow[]): string {
	const header = [
		"caseID",
		"country",
		"stratum",
		"input",
		"triageBucket",
		"triageReason",
		"selectionReason",
		"candidateRepair",
		"registerRecords",
	]

	const lines = [header.join(",")]

	for (const row of rows) {
		const repairText =
			row.candidateRepair != null
				? `${row.candidateRepair.field}: ${row.candidateRepair.from} -> ${row.candidateRepair.to} (${row.candidateRepair.kind})`
				: ""

		const cells = [
			row.caseID,
			row.country,
			row.stratum,
			row.input,
			row.triageBucket,
			row.triageReason,
			row.selectionReason,
			repairText,
			formatRegisterRecordsText(row.registerRecords),
		]

		lines.push(cells.map(escapeCSVCell).join(","))
	}

	return `${lines.join("\n")}\n`
}

/**
 * Formats the compact blinded spot-check summary markdown document for human review.
 */
export function formatBlindedSpotCheckMarkdown(params: {
	readonly summary: RegisterTriageSummary
	readonly spotCheck: readonly BlindedSpotCheckRow[]
	readonly inputPath: string
}): string {
	const { summary, spotCheck, inputPath } = params

	const lines: string[] = [
		"# Blinded `v2.1` Register Auto-Triage & Spot-Check Packet",
		"",
		`Input: \`${inputPath}\` (${summary.totalRows} rows). Generated via direct zero-ODbL keyed register lookups (` +
			"`db/addresses/` and `db/wof/candidate.db`) with zero Mailwoman parser, geocoder, or ranker calls.",
		"",
		"## Triage Bucket Counts",
		"",
		"| Triage Bucket | Rows |",
		"| --- | ---: |",
	]

	for (const bucket of REGISTER_TRIAGE_BUCKETS) {
		lines.push(`| \`${bucket}\` | ${summary.byBucket[bucket]} |`)
	}

	lines.push(
		"",
		"## Counts by Stratum and Bucket",
		"",
		"| Stratum | `register_exact_clean` | `register_absent_confirmed` | `register_single_typo_candidate` | `register_ambiguous_or_conflict` | `register_unverified_no_layer` |",
		"| --- | ---: | ---: | ---: | ---: | ---: |"
	)

	for (const [stratum, counts] of Object.entries(summary.byStratumAndBucket)) {
		lines.push(
			`| \`${stratum}\` | ${counts.register_exact_clean} | ${counts.register_absent_confirmed} | ` +
				`${counts.register_single_typo_candidate} | ${counts.register_ambiguous_or_conflict} | ${counts.register_unverified_no_layer} |`
		)
	}

	lines.push(
		"",
		`## Human Spot-Check Rows (${spotCheck.length} total: all \`register_single_typo_candidate\` and \`register_ambiguous_or_conflict\` rows plus ${summary.spotCheckAuditCleanCount} fixed-seed \`register_exact_clean\` audit rows)`,
		"",
		"| `caseID` | Country | Stratum | Input | Bucket | Dated Register Record(s) |",
		"| --- | --- | --- | --- | --- | --- |"
	)

	for (const row of spotCheck) {
		const repairNote =
			row.candidateRepair != null
				? ` [candidate ${row.candidateRepair.field}: ${row.candidateRepair.from} -> ${row.candidateRepair.to}]`
				: ""

		const evidence = formatRegisterRecordsText(row.registerRecords) || "(none)"

		lines.push(
			`| \`${escapeMarkdownCell(row.caseID)}\` | ${escapeMarkdownCell(row.country)} | \`${escapeMarkdownCell(row.stratum)}\` | ` +
				`${escapeMarkdownCell(row.input)} | \`${row.triageBucket}\` (${escapeMarkdownCell(row.triageReason)})${escapeMarkdownCell(repairNote)} | ` +
				`${escapeMarkdownCell(evidence)} |`
		)
	}

	lines.push("")

	return lines.join("\n")
}
