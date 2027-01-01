// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reads one or more runtime mask profile snapshots and prints row share, time share,
 * slowest stage mean, label-sequence spread, and administrative-tail repetition per mask.
 *
 * ```sh
 * node packages/mailwoman/tools/dev-tools/census/mask/profile/report.run.ts snapshot.json --top 25 --out-json report.json
 * ```
 */

import { type MaskProfileSnapshot, mergeMaskProfileSnapshots } from "@mailwoman/core/pipeline"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"

import { buildMaskProfileReport, formatMaskProfileReport } from "#tools/dev-tools/census/mask/profile/report"

const { values, positionals } = parseArguments({
	allowPositionals: true,
	options: {
		/**
		 * Snapshot JSON path (alternative to positional paths).
		 */
		snapshot: { type: "string" },
		/**
		 * Number of masks to print in the markdown table, ordered by descending time share.
		 */
		top: { type: "string", default: "25" },
		/**
		 * Optional output path to write the full report as JSON.
		 */
		"out-json": { type: "string" },
	},
})

const paths = [...(values.snapshot ? [values.snapshot] : []), ...positionals]

if (!paths.length) {
	process.stderr.write(
		"Usage: node packages/mailwoman/tools/dev-tools/census/mask/profile/report.run.ts <snapshot.json...> [--top 25] [--out-json report.json]\n"
	)

	process.exitCode = 1
} else {
	const top = Number(values.top)

	if (!Number.isInteger(top) || top <= 0) {
		throw new RangeError(`--top must be a positive integer; received ${String(values.top)}.`)
	}

	const snapshots = await Promise.all(paths.map((filePath) => readLocalJSONFile<MaskProfileSnapshot>(filePath)))
	const merged = snapshots.length === 1 ? snapshots[0]! : mergeMaskProfileSnapshots(snapshots)
	const report = buildMaskProfileReport(merged)

	process.stdout.write(formatMaskProfileReport(report, { top }))

	if (values["out-json"]) {
		await writeLocalJSONFile(report, values["out-json"])
	}
}
