// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies a frozen multilingual address-correction split directory: checks every SHA-256
 * checksum and manifest version, re-audits zero cross-split overlap by entity/alias group,
 * folded input text, and canonical address key, and reports per-script statistical power.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/audit.run.ts \
 *     [--dir <frozen split dir>] [--json]
 */

import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"

import {
	DEFAULT_CORRECTION_SPLIT_VERSION,
	defaultCorrectionSplitDir,
	verifyFrozenCorrectionSplits,
} from "#tools/eval-harness/correction/freeze"

const { values } = parseArguments({
	options: {
		dir: {
			type: "string",
			description: "Frozen split directory (defaults to $MAILWOMAN_DATA_ROOT/eval/correction-splits/<version>)",
		},
		version: {
			type: "string",
			default: DEFAULT_CORRECTION_SPLIT_VERSION,
			description: "Split version subdirectory when --dir is omitted (default: v2)",
		},
		json: {
			type: "boolean",
			description: "Print the full verification result as JSON",
		},
	},
})

const targetDir = values.dir ?? defaultCorrectionSplitDir(undefined, values.version)
const result = await verifyFrozenCorrectionSplits(targetDir)

if (values.json === true) {
	console.log(
		prettyJSON(
			{
				dir: result.dir.toString(),
				datasetID: result.manifest.datasetID,
				version: result.manifest.version,
				checksumsVerified: result.checksumsVerified,
				overlapAudit: result.overlapAudit,
				cleanScriptPowerAudit: result.cleanScriptPowerAudit,
				hardNegativeAudit: result.hardNegativeAudit,
			},
			false,
			2
		)
	)
} else {
	console.log(
		`Verified ${result.manifest.datasetID}@${result.manifest.version} at ${result.dir.toString()} (${result.checksumsVerified} checksums verified)`
	)

	console.log(
		`Overlap audit: passed=${result.overlapAudit.passed} (group=${result.overlapAudit.collisionsByKind.group}, folded_text=${result.overlapAudit.collisionsByKind.folded_text}, address_key=${result.overlapAudit.collisionsByKind.address_key})`
	)

	console.log(
		`Hard-negative audit (required >= ${result.hardNegativeAudit.minConfirmHardNegatives}): confirm_groups=${result.hardNegativeAudit.confirmIndependentHardNegativeGroups} (absent=${result.hardNegativeAudit.confirmAbsentCount}) -> ${result.hardNegativeAudit.status}`
	)

	console.log(
		`Sufficient scripts (>= ${result.cleanScriptPowerAudit.requiredIndependentCleanGroups}): ${result.cleanScriptPowerAudit.sufficientScripts.join(", ") || "none"}`
	)

	console.log(`Insufficient scripts: ${result.cleanScriptPowerAudit.insufficientScripts.join(", ") || "none"}`)
}
