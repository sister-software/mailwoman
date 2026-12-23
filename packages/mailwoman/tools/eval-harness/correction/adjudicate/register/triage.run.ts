// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for Mailwoman-free register auto-triage over the blinded `v2.1` adjudication packet.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/adjudicate/register/triage.run.ts \
 *     [--input <blinded-adjudication-sample.jsonl>] [--out-dir <dir>] \
 *     [--review-md <spot-check-review.md>] [--data-root <dir>] [--clean-audit <n>] [--json]
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { PathBuilder } from "path-ts"

import {
	DEFAULT_TRIAGE_AUDIT_SEED,
	DEFAULT_TRIAGE_CLEAN_AUDIT_COUNT,
	runRegisterTriagePipeline,
} from "#tools/eval-harness/correction/adjudicate/register/triage"
import { REGISTER_TRIAGE_BUCKETS } from "#tools/eval-harness/correction/adjudicate/register/types"

const { values } = parseArguments({
	options: {
		input: {
			type: "string",
			description: "Path to blinded-adjudication-sample.jsonl",
		},
		"out-dir": {
			type: "string",
			description: "Directory where triage-results.jsonl, triage-summary.json, and blinded-spot-check.* are written",
		},
		"review-md": {
			type: "string",
			description: "Optional path to write the compact markdown human spot-check review document",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT when locating db/addresses and db/wof/candidate.db",
		},
		"clean-audit": {
			type: "string",
			default: String(DEFAULT_TRIAGE_CLEAN_AUDIT_COUNT),
			description: "Number of fixed-seed register_exact_clean rows included in the spot-check packet",
		},
		seed: {
			type: "string",
			default: DEFAULT_TRIAGE_AUDIT_SEED,
			description: "Fixed seed for selecting the clean audit spot-check sample",
		},
		json: {
			type: "boolean",
			description: "Print triage summary as JSON",
		},
	},
})

const dataRoot = PathBuilder.from(values["data-root"] ?? dataRootPath())
const defaultDir = dataRoot("eval", "correction-splits", "v2.1-preregistration")
const inputPath = values.input ?? defaultDir("blinded-adjudication-sample.jsonl")
const outDir = values["out-dir"] ?? defaultDir
const auditCleanSampleSize = Number.parseInt(values["clean-audit"], 10)

if (!Number.isSafeInteger(auditCleanSampleSize) || auditCleanSampleSize < 0) {
	throw new Error(`--clean-audit must be a non-negative integer, received "${values["clean-audit"]}"`)
}

const result = await runRegisterTriagePipeline({
	inputPath,
	outDir,
	reviewMarkdownPath: values["review-md"] ?? null,
	dataRoot,
	auditCleanSampleSize,
	auditSeed: values.seed,
})

if (values.json === true) {
	console.log(
		prettyJSON(
			{
				resultsPath: result.resultsPath.toString(),
				summaryPath: result.summaryPath.toString(),
				spotCheckJSONLPath: result.spotCheckJSONLPath.toString(),
				spotCheckCSVPath: result.spotCheckCSVPath.toString(),
				reviewMarkdownPath: result.reviewMarkdownPath?.toString() ?? null,
				summary: result.summary,
			},
			false,
			2
		)
	)
} else {
	console.log(`Triaged ${result.summary.totalRows} rows -> ${result.resultsPath.toString()}`)

	for (const bucket of REGISTER_TRIAGE_BUCKETS) {
		console.log(`  ${bucket}: ${result.summary.byBucket[bucket]}`)
	}

	console.log(
		`Spot-check packet: ${result.summary.spotCheckRowCount} rows ` +
			`(including ${result.summary.spotCheckAuditCleanCount} clean audit rows) -> ${result.spotCheckCSVPath.toString()}`
	)
}
