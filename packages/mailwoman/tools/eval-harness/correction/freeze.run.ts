// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Freezes grouped multilingual address-correction evaluation splits and writes
 * SHA-256 checksums, `MANIFEST.json`, and `AUDIT_RECEIPT.json`.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/freeze.run.ts \
 *     [--out <dir>] [--data-root <dir>] [--dataset-id <id>] [--seed <seed>] \
 *     [--input <cases.jsonl>] [--no-heldout-collections] [--no-atlas-verify] \
 *     [--train-share 0.4] [--dev-share 0.2] [--calibration-share 0.15] [--confirm-share 0.25] \
 *     [--json]
 */

import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { JSONSpliterator } from "spliterator"

import {
	DEFAULT_CORRECTION_FREEZE_SEED,
	DEFAULT_CORRECTION_SPLIT_VERSION,
	defaultCorrectionSplitDir,
	freezeCorrectionSplits,
} from "#tools/eval-harness/correction/freeze"
import { DEFAULT_SPLIT_RATIOS, type SplitRatios } from "#tools/eval-harness/correction/grouping"
import { ALL_CORRECTION_SPLITS, type CorrectionEvalCase } from "#tools/eval-harness/correction/schema"
import { loadLocalCorrectionSources } from "#tools/eval-harness/correction/sources"
import { DEFAULT_HARD_NEGATIVE_TARGET_COUNT } from "#tools/eval-harness/correction/sources/hard-negatives"
import type { LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

const { values } = parseArguments({
	options: {
		out: {
			type: "string",
			description: "Output directory (defaults to $MAILWOMAN_DATA_ROOT/eval/correction-splits/<version>)",
		},
		version: {
			type: "string",
			default: DEFAULT_CORRECTION_SPLIT_VERSION,
			description: "Split version subdirectory name (default: v2)",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT for reading local evaluation sources and candidate.db",
		},
		"dataset-id": {
			type: "string",
			description:
				"Identifier recorded in MANIFEST.json and AUDIT_RECEIPT.json (defaults to correction-splits-<version>)",
		},
		seed: {
			type: "string",
			default: DEFAULT_CORRECTION_FREEZE_SEED,
			description: "Deterministic split allocation seed",
		},
		input: {
			type: "string",
			description: "Optional JSONL file of CorrectionEvalCase records instead of scanning local sources",
		},
		"heldout-collections": {
			type: "boolean",
			default: true,
			description: "Include frozen corpus held-out multilingual collections from $MAILWOMAN_DATA_ROOT/corpus/heldout",
		},
		"no-heldout-collections": {
			type: "boolean",
			description: "Exclude frozen corpus held-out multilingual collections",
		},
		"hard-negatives": {
			type: "boolean",
			default: true,
			description: "Include live-verified absent_from_register hard negatives from keyed address layers",
		},
		"no-hard-negatives": {
			type: "boolean",
			description: "Exclude verified absent_from_register hard negatives",
		},
		"hard-negative-target": {
			type: "string",
			default: String(DEFAULT_HARD_NEGATIVE_TARGET_COUNT),
			description: "Target count of verified absent_from_register hard negatives across splits",
		},
		"wof-expansion": {
			type: "boolean",
			default: true,
			description: "Include zero-ODbL WOF native-script clean-cluster expansion from candidate.db",
		},
		"no-wof-expansion": {
			type: "boolean",
			description: "Exclude zero-ODbL WOF native-script clean-cluster expansion",
		},
		"preserve-v1-pins": {
			type: "boolean",
			default: true,
			description: "Preserve prior v1 train/dev/calibration/confirm split assignments for base cases",
		},
		"no-preserve-v1-pins": {
			type: "boolean",
			description: "Do not pin base cases to their prior v1 split assignments",
		},
		"atlas-verify": {
			type: "boolean",
			default: true,
			description: "Verify WOF record presence against local candidate.db",
		},
		"no-atlas-verify": {
			type: "boolean",
			description: "Skip local candidate.db searchability verification",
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
			description: "Print the full manifest and audit receipt summary as JSON",
		},
	},
})

const ratios: SplitRatios = {
	train: Number(values["train-share"]),
	dev: Number(values["dev-share"]),
	calibration: Number(values["calibration-share"]),
	confirm: Number(values["confirm-share"]),
}

const version = values.version
const datasetID = values["dataset-id"] ?? `correction-splits-${version}`
const outDir = values.out ?? defaultCorrectionSplitDir(values["data-root"], version)
const includeHeldout = values["no-heldout-collections"] !== true && values["heldout-collections"] !== false
const includeHardNegatives = values["no-hard-negatives"] !== true && values["hard-negatives"] !== false
const includeWOFExpansion = values["no-wof-expansion"] !== true && values["wof-expansion"] !== false
const preserveV1Pins = values["no-preserve-v1-pins"] !== true && values["preserve-v1-pins"] !== false
const verifyAtlas = values["no-atlas-verify"] !== true && values["atlas-verify"] !== false

let cases: CorrectionEvalCase[]
let sources: LoadedSourceSummary[]

if (values.input != null) {
	cases = await Array.fromAsync(JSONSpliterator.fromAsync<CorrectionEvalCase>(values.input))

	sources = [
		{
			source: "custom-input",
			path: values.input,
			loaded: true,
			rowsLoaded: cases.length,
			reason: null,
		},
	]
} else {
	const loaded = await loadLocalCorrectionSources({
		...(values["data-root"] != null ? { dataRoot: values["data-root"] } : {}),
		includeHeldoutCollections: includeHeldout,
		includeHardNegatives,
		hardNegativeTargetCount: Number(values["hard-negative-target"]),
		includeWOFScriptExpansion: includeWOFExpansion,
		preserveV1SplitPins: preserveV1Pins,
	})

	cases = loaded.cases
	sources = loaded.sources
}

const result = await freezeCorrectionSplits({
	cases,
	sources,
	outDir,
	datasetID,
	seed: values.seed,
	ratios,
	verifyAtlas,
	...(values["data-root"] != null ? { dataRoot: values["data-root"] } : {}),
})

if (values.json === true) {
	console.log(prettyJSON({ manifest: result.manifest, receipt: result.receipt }, false, 2))
} else {
	const { manifest, receipt } = result

	console.log(`Frozen ${manifest.datasetID}@${manifest.version} -> ${result.outDir.toString()}`)
	console.log(
		`Total cases: ${manifest.counts.totalCases} (real=${manifest.counts.realCases}, synthetic_stress=${manifest.counts.syntheticStressCases}, excluded_stress_collisions=${manifest.excludedSyntheticStressCollisions.length})`
	)

	console.log("Splits:")

	for (const split of ALL_CORRECTION_SPLITS) {
		const file = manifest.files[split]

		console.log(`  ${split}: ${file.rows} rows (${file.clusters} clusters) sha256=${file.sha256.slice(0, 12)}`)
	}

	console.log(
		`Overlap audit: passed=${receipt.overlapAudit.passed} (group=${receipt.overlapAudit.collisionsByKind.group}, folded_text=${receipt.overlapAudit.collisionsByKind.folded_text}, address_key=${receipt.overlapAudit.collisionsByKind.address_key}, synthetic_stress_isolation=${receipt.overlapAudit.syntheticStressIsolationPassed})`
	)

	console.log(
		`Hard-negative audit (required >= ${receipt.hardNegativeAudit.minConfirmHardNegatives} independent absent/abstain groups in confirm): confirm_groups=${receipt.hardNegativeAudit.confirmIndependentHardNegativeGroups} (absent=${receipt.hardNegativeAudit.confirmAbsentCount}, expectAbstain=${receipt.hardNegativeAudit.confirmExpectAbstainCount}) -> ${receipt.hardNegativeAudit.status}`
	)

	console.log(
		`Clean script power (required >= ${receipt.cleanScriptPowerAudit.requiredIndependentCleanGroups} independent clean groups in confirm for 95% upper bound < ${(receipt.cleanScriptPowerAudit.maxErrorRate * 100).toFixed(2)}%):`
	)

	for (const entry of receipt.cleanScriptPowerAudit.byScript) {
		console.log(
			`  ${entry.script}: confirm_groups=${entry.confirmIndependentCleanGroups} (rows=${entry.confirmCleanRows}, total_real_groups=${entry.totalRealIndependentCleanGroups}, ub95=${(entry.zeroErrorUpperBound95 * 100).toFixed(4)}%) -> ${entry.status}`
		)
	}
}
