// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stratified spot-check sampler and CSV/Markdown report formatters for mined real-filing repairs.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"

import {
	FILING_REPAIR_TYPES,
	type FilingMinerSummary,
	type FilingRepairType,
	type MinedFilingRepairCandidate,
} from "#tools/eval-harness/correction/adjudicate/filing/types"
import { escapeCSVCell, escapeMarkdownCell } from "#tools/eval-harness/correction/adjudicate/register/queries"

function emptyRepairCounts(): Record<FilingRepairType, number> {
	return {
		street_typo_edit1: 0,
		locality_typo_edit1: 0,
		postcode_typo_edit1: 0,
	}
}

/**
 * Selects a fixed-seed stratified spot-check sample balanced across repair types and countries.
 */
export function selectMinedRepairSpotCheckSample(
	candidates: readonly MinedFilingRepairCandidate[],
	sampleSize: number,
	seed: string
): MinedFilingRepairCandidate[] {
	if (!candidates.length || sampleSize <= 0) return []

	const buckets = new Map<string, MinedFilingRepairCandidate[]>()

	for (const item of candidates) {
		const bucketKey = `${item.repairType}|${item.country}`
		const list = buckets.get(bucketKey)

		if (list != null) {
			list.push(item)
		} else {
			buckets.set(bucketKey, [item])
		}
	}

	for (const list of buckets.values()) {
		list.sort((left, right) => sha256Hex(`${seed}:${left.caseID}`).localeCompare(sha256Hex(`${seed}:${right.caseID}`)))
	}

	const orderedBucketKeys = [...buckets.keys()].toSorted((left, right) =>
		sha256Hex(`${seed}:bucket:${left}`).localeCompare(sha256Hex(`${seed}:bucket:${right}`))
	)

	const selected: MinedFilingRepairCandidate[] = []
	let round = 0

	while (selected.length < sampleSize) {
		let addedThisRound = false

		for (const key of orderedBucketKeys) {
			if (selected.length >= sampleSize) break

			const list = buckets.get(key)!

			if (round < list.length) {
				selected.push(list[round]!)
				addedThisRound = true
			}
		}

		if (!addedThisRound) break

		round += 1
	}

	return selected
}

/**
 * Formats the mined-repair human spot-check sample as RFC 4180 CSV.
 */
export function formatMinedRepairsSpotCheckCSV(rows: readonly MinedFilingRepairCandidate[]): string {
	const header = [
		"caseID",
		"country",
		"repairType",
		"filingSource",
		"input",
		"field",
		"from",
		"to",
		"kind",
		"acceptableRecordIDs",
		"registerSourceDate",
	]

	const lines = [header.join(",")]

	for (const row of rows) {
		const change = row.acceptableFieldChanges[0]

		const cells = [
			row.caseID,
			row.country,
			row.repairType,
			row.provenance.filingSource,
			row.input,
			change?.field ?? "",
			change?.from ?? "",
			change?.to ?? "",
			change?.kind ?? "",
			row.acceptableRecordIDs.join(" | "),
			row.registerSourceDate,
		]

		lines.push(cells.map(escapeCSVCell).join(","))
	}

	return `${lines.join("\n")}\n`
}

/**
 * Formats a markdown section summarizing mined repairs and the fixed-seed human spot-check table.
 */
export function formatMinedRepairsSpotCheckMarkdown(params: {
	readonly summary: FilingMinerSummary
	readonly spotCheck: readonly MinedFilingRepairCandidate[]
	readonly outputPath: string
}): string {
	const { summary, spotCheck, outputPath } = params

	const lines: string[] = [
		"## Zero-ODbL Real-Filing Typo Miner Summary",
		"",
		`Output: \`${outputPath}\` (${summary.minedCount} unique-entity Latin verified repair candidates mined from ` +
			`${summary.scannedFilings} zero-ODbL filings; ${summary.totalQuarantinedCollisions} ` +
			`v2 split collisions quarantined via SHA-256 digests: ` +
			`train=${summary.quarantinedCollisionsBySplit.train}, ` +
			`calibration=${summary.quarantinedCollisionsBySplit.calibration}, ` +
			`dev=${summary.quarantinedCollisionsBySplit.dev}, ` +
			`confirm=${summary.quarantinedCollisionsBySplit.confirm}).`,
		"",
		"### Mined Repair Counts by Type",
		"",
		"| Repair Type | Count |",
		"| --- | ---: |",
	]

	for (const repairType of FILING_REPAIR_TYPES) {
		lines.push(`| \`${repairType}\` | ${summary.byRepairType[repairType]} |`)
	}

	lines.push(
		"",
		"### Mined Repair Counts by Country",
		"",
		"| Country | Total | `street_typo_edit1` | `locality_typo_edit1` | `postcode_typo_edit1` |",
		"| --- | ---: | ---: | ---: | ---: |"
	)

	for (const [country, total] of Object.entries(summary.byCountry)) {
		const breakdown = summary.byCountryAndRepairType[country] ?? emptyRepairCounts()

		lines.push(
			`| ${country} | ${total} | ${breakdown.street_typo_edit1} | ` +
				`${breakdown.locality_typo_edit1} | ${breakdown.postcode_typo_edit1} |`
		)
	}

	lines.push(
		"",
		`### ${spotCheck.length}-Row Fixed-Seed Mined Repair Spot-Check Sample`,
		"",
		"| `caseID` | Country | Repair Type | Filing Source | Input | Edit (`from` -> `to`) | Register Evidence |",
		"| --- | --- | --- | --- | --- | --- | --- |"
	)

	for (const row of spotCheck) {
		const change = row.acceptableFieldChanges[0]
		const editText = change ? `${change.field}: ${change.from ?? ""} -> ${change.to ?? ""}` : ""
		const evidence = `${row.acceptableRecordIDs[0] ?? ""} (${row.registerSourceDate})`

		lines.push(
			`| \`${escapeMarkdownCell(row.caseID)}\` | ${escapeMarkdownCell(row.country)} | \`${row.repairType}\` | ` +
				`\`${escapeMarkdownCell(row.provenance.filingSource)}\` | ${escapeMarkdownCell(row.input)} | ` +
				`${escapeMarkdownCell(editText)} | ${escapeMarkdownCell(evidence)} |`
		)
	}

	lines.push("")

	return lines.join("\n")
}
