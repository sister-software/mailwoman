// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner that builds and freezes the disjoint zero-ODbL `v4-cross-script` evaluation splits.
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { PathBuilder } from "path-ts"

import { freezeCorrectionSplits, verifyFrozenCorrectionSplits } from "#tools/eval-harness/correction/freeze"
import {
	auditCrossVersionOverlap,
	DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS,
	loadCrossScriptEvalCases,
	loadPriorCorrectionSplitExclusions,
} from "#tools/eval-harness/correction/sources/cross-script"

const { values } = parseArguments({
	options: {
		"data-root": { type: "string", description: "Override $MAILWOMAN_DATA_ROOT" },
		out: {
			type: "string",
			description: "Output directory (defaults to <data-root>/eval/correction-splits/v4-cross-script)",
		},
		"rbq1-dir": { type: "string", description: "Optional span-embed-v1-by-country-v2 directory" },
		seed: { type: "string", default: "v4-cross-script-2026-12-26", description: "Deterministic freeze seed" },
		"scenario-quota": { type: "string", default: "240", description: "Target clusters per cross-script scenario" },
		"jp-tw-hn-quota": {
			type: "string",
			default: "620",
			description: "Target native hard-negative clusters per country (JP and TW)",
		},
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()

const outDir =
	values.out != null ? PathBuilder.from(values.out) : dataRoot("eval", "correction-splits", "v4-cross-script")

const scenarioQuota = integerArgument("scenario-quota", values["scenario-quota"])
const jpTWHNQuota = integerArgument("jp-tw-hn-quota", values["jp-tw-hn-quota"])

console.error(
	`Building zero-ODbL v4-cross-script dataset (scenarioQuota=${scenarioQuota}, jpTWHNQuota=${jpTWHNQuota})…`
)

const priorExclusions = await loadPriorCorrectionSplitExclusions(dataRoot, DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS)

const loaded = await loadCrossScriptEvalCases({
	dataRoot,
	...(values["rbq1-dir"] != null ? { rbq1Dir: values["rbq1-dir"] } : {}),
	seed: values.seed,
	priorExclusions,
	scenarioQuota,
	jpTWHardNegativeTargetPerCountry: jpTWHNQuota,
})

console.error(
	`Loaded ${loaded.cases.length} disjoint zero-ODbL cases ` +
		`(prior exclusions scanned=${loaded.priorExclusions.rowsScanned} rows across ${loaded.priorExclusions.filesRead.length} files)`
)

// Ratios chosen so `dev` gets >= 100 JP and >= 100 TW hard negatives and `confirm` gets >= 150 each.
const frozen = await freezeCorrectionSplits({
	cases: loaded.cases,
	sources: loaded.summaries,
	outDir,
	datasetID: "correction-splits-v4-cross-script",
	seed: values.seed,
	ratios: {
		train: 0.35,
		calibration: 0.15,
		dev: 0.22,
		confirm: 0.28,
	},
	verifyAtlas: false,
	dataRoot,
})

const crossVersionOverlap = auditCrossVersionOverlap(
	frozen.splits,
	loaded.priorExclusions,
	DEFAULT_PRIOR_CORRECTION_SPLIT_VERSIONS
)

if (!crossVersionOverlap.passed) {
	throw new Error(`cross-version overlap audit failed: ${stringifyJSON(crossVersionOverlap)}`)
}

// Verify frozen checksums and internal zero-overlap before writing the cross-version audit extension.
const verified = await verifyFrozenCorrectionSplits(outDir)

function countHardNegativesBySplit(countryCode: string) {
	return {
		train: frozen.splits.train.filter((c) => c.country === countryCode && c.expectAbstain).length,
		calibration: frozen.splits.calibration.filter((c) => c.country === countryCode && c.expectAbstain).length,
		dev: frozen.splits.dev.filter((c) => c.country === countryCode && c.expectAbstain).length,
		confirm: frozen.splits.confirm.filter((c) => c.country === countryCode && c.expectAbstain).length,
	}
}

const extendedReceipt = {
	...frozen.receipt,
	zeroODbLVerified: true,
	crossVersionOverlapAudit: crossVersionOverlap,
	scenarioCounts: loaded.countsByScenario,
	jpTWHardNegativeCountsBySplit: {
		JP: countHardNegativesBySplit("JP"),
		TW: countHardNegativesBySplit("TW"),
	},
}

const receiptPath = outDir("AUDIT_RECEIPT.json")

await writeLocalJSONFileAtomically(extendedReceipt, receiptPath)

const newReceiptSHA = await sha256File(receiptPath)

const updatedManifest = {
	...frozen.manifest,
	auditReceiptFile: {
		filename: "AUDIT_RECEIPT.json",
		sha256: newReceiptSHA,
	},
}

const manifestPath = outDir("MANIFEST.json")

await writeLocalJSONFileAtomically(updatedManifest, manifestPath)

const newManifestSHA = await sha256File(manifestPath)

const checksumLines = [
	`${updatedManifest.files.train.sha256}  train.jsonl`,
	`${updatedManifest.files.dev.sha256}  dev.jsonl`,
	`${updatedManifest.files.calibration.sha256}  calibration.jsonl`,
	`${updatedManifest.files.confirm.sha256}  confirm.jsonl`,
	`${updatedManifest.files.synthetic_stress.sha256}  synthetic_stress.jsonl`,
	`${newReceiptSHA}  AUDIT_RECEIPT.json`,
	`${newManifestSHA}  MANIFEST.json`,
]

await writeLocalTextFile(`${checksumLines.join("\n")}\n`, outDir("CHECKSUMS.sha256"))

const reVerified = await verifyFrozenCorrectionSplits(outDir)

console.log(
	`Frozen ${updatedManifest.datasetID}@${updatedManifest.version} to ${outDir.toString()} ` +
		`(checksumsVerified=${reVerified.checksumsVerified}, internalCollisions=${verified.overlapAudit.totalCollisions}, crossVersionPassed=${crossVersionOverlap.passed})`
)
console.log(`Split rows: ${stringifyJSON(updatedManifest.counts.bySplit)}`)
console.log(`JP/TW hard negatives: ${stringifyJSON(extendedReceipt.jpTWHardNegativeCountsBySplit)}`)
console.log(`Scenario counts: ${stringifyJSON(loaded.countsByScenario)}`)
console.log(`Script counts: ${stringifyJSON(loaded.countsByScript)}`)
