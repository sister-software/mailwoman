// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for freezing `correction-splits/v2.1` from an immutable `v2` directory,
 * a completed two-reviewer consensus adjudication file, and optional zero-ODbL candidates.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/adjudicate/freeze/v21.run.ts \
 *     --adjudication <completed.jsonl|csv> [--v2-dir <dir>] [--out <dir>] \
 *     [--candidates <new-candidates.jsonl>] [--operator-sign-off <note>] [--json]
 */

import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { JSONSpliterator } from "spliterator"

import {
	DEFAULT_V21_FREEZE_SEED,
	freezeV21CorrectionSplits,
} from "#tools/eval-harness/correction/adjudicate/freeze/v21"
import { defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import { DEFAULT_SPLIT_RATIOS, type SplitRatios } from "#tools/eval-harness/correction/grouping"
import { ALL_CORRECTION_SPLITS, type CorrectionEvalCase } from "#tools/eval-harness/correction/schema"

const { values } = parseArguments({
	options: {
		"v2-dir": {
			type: "string",
			description: "Immutable baseline v2 directory (defaults to $MAILWOMAN_DATA_ROOT/eval/correction-splits/v2)",
		},
		out: {
			type: "string",
			description: "Output directory for v2.1 (defaults to $MAILWOMAN_DATA_ROOT/eval/correction-splits/v2.1)",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT when resolving default v2 and v2.1 directories",
		},
		adjudication: {
			type: "string",
			description: "Required path to completed two-reviewer consensus adjudication JSONL or CSV file",
		},
		candidates: {
			type: "string",
			description: "Optional JSONL file of new zero-ODbL v2.1 CorrectionEvalCase candidates",
		},
		"dataset-id": {
			type: "string",
			default: "correction-splits-v2.1",
			description: "Dataset identifier recorded in MANIFEST.json and AUDIT_RECEIPT.json",
		},
		seed: {
			type: "string",
			default: DEFAULT_V21_FREEZE_SEED,
			description: "Deterministic split allocation seed for new unpinned clusters",
		},
		"operator-sign-off": {
			type: "string",
			description: "Optional operator sign-off note recorded in the frozen v2.1 manifest and receipt",
		},
		"train-share": {
			type: "string",
			default: String(DEFAULT_SPLIT_RATIOS.train),
			description: "Target cluster share for train",
		},
		"dev-share": {
			type: "string",
			default: String(DEFAULT_SPLIT_RATIOS.dev),
			description: "Target cluster share for dev",
		},
		"calibration-share": {
			type: "string",
			default: String(DEFAULT_SPLIT_RATIOS.calibration),
			description: "Target cluster share for calibration",
		},
		"confirm-share": {
			type: "string",
			default: String(DEFAULT_SPLIT_RATIOS.confirm),
			description: "Target cluster share for confirm",
		},
		json: {
			type: "boolean",
			description: "Print manifest and audit receipt summary as JSON",
		},
	},
})

if (!values.adjudication?.trim()) {
	throw new Error(
		"missing required --adjudication <path>; v2.1 cannot freeze without completed two-reviewer consensus adjudication"
	)
}

const v2Dir = values["v2-dir"] ?? defaultCorrectionSplitDir(values["data-root"], "v2")
const outDir = values.out ?? defaultCorrectionSplitDir(values["data-root"], "v2.1")

const ratios: SplitRatios = {
	train: Number(values["train-share"]),
	dev: Number(values["dev-share"]),
	calibration: Number(values["calibration-share"]),
	confirm: Number(values["confirm-share"]),
}

const newCandidates: CorrectionEvalCase[] =
	values.candidates != null
		? await Array.fromAsync(JSONSpliterator.fromAsync<CorrectionEvalCase>(values.candidates))
		: []

const result = await freezeV21CorrectionSplits({
	v2Dir,
	outDir,
	adjudicationPath: values.adjudication,
	newCandidates,
	datasetID: values["dataset-id"],
	seed: values.seed,
	ratios,
	operatorSignOff: values["operator-sign-off"] ?? null,
})

if (values.json === true) {
	console.log(prettyJSON({ manifest: result.manifest, receipt: result.receipt }, false, 2))
} else {
	const { manifest, receipt } = result

	console.log(`Frozen ${manifest.datasetID}@${manifest.version} -> ${result.outDir.toString()}`)
	console.log(
		`Baseline v2=${manifest.baselineV2.version} confirm_sha256=${manifest.baselineV2.confirmSHA256.slice(0, 12)}`
	)
	console.log(
		`Adjudication rows=${manifest.adjudicationReport.rowCount} ` +
			`status_kappa_unweighted=${manifest.adjudicationReport.adjudicationStatusAgreement.unweightedCohenKappa.toFixed(4)} ` +
			`status_kappa_weighted=${manifest.adjudicationReport.adjudicationStatusAgreement.weightedCohenKappa.toFixed(4)}`
	)
	console.log(
		`Quarantined confirm collisions=${manifest.quarantinedConfirmCollisions.length} ` +
			`excluded_stress_collisions=${manifest.excludedSyntheticStressCollisions.length} ` +
			`unknown_consensus=${manifest.quarantinedUnknownCaseIDs.length}`
	)

	for (const split of ALL_CORRECTION_SPLITS) {
		const file = manifest.files[split]

		console.log(`  ${split}: ${file.rows} rows (${file.clusters} clusters) sha256=${file.sha256.slice(0, 12)}`)
	}

	console.log(
		`Overlap audit: passed=${receipt.overlapAudit.passed} (collisions=${receipt.overlapAudit.totalCollisions})`
	)
}
