// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Runs the pre-training corpus schema-invariant audit against a training config or corpus directory.
 *
 *   Prints per-source denominators, violation counts, and concrete failing sample rows.
 *   Exits non-zero when any invariant fails after writing `--json`.
 *
 *   Usage:
 *     node packages/mailwoman/tools/training/audits/schema/invariants.run.ts --config <yaml> [--json <path>] \
 *       [--corpus-dir <dir>] [--all-sources]
 *     node packages/mailwoman/tools/training/audits/schema/invariants.run.ts --corpus-dir <dir> [--json <path>]
 */

import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

import { loadTrainingConfig } from "../../config.ts"
import { writeAuditReport } from "../receipt.ts"
import { corpusSchemaInvariantsReport } from "./invariants.ts"

const { values, positionals } = parseArguments({
	allowPositionals: true,
	options: {
		config: { type: "string" },
		"corpus-dir": { type: "string" },
		json: { type: "string" },
		"all-sources": { type: "boolean", default: false },
	},
})

const configPath = values.config ?? positionals[0]
const corpusDir = values["corpus-dir"]

if (!configPath && !corpusDir) {
	throw new Error("expected --config <yaml> or --corpus-dir <dir>")
}

const config = configPath ? await loadTrainingConfig(configPath) : null

const { report, error } = await corpusSchemaInvariantsReport(config, {
	corpusDir,
	allSources: values["all-sources"],
})

const count = (n: number) => n.toLocaleString("en-US")

console.log(`corpus schema invariants — ${configPath ? configPath.split("/").at(-1) : report.corpus_dir}`)
console.log(`  manifest ${report.manifest_path} (${count(report.files_scanned)} files)`)

for (const inv of report.invariants) {
	const pct = (inv.violation_rate * 100).toFixed(2)

	console.log(
		`  ${inv.id}: ${inv.status} (${count(inv.violation_rows)} / ${count(inv.total_checked_rows)} US prefixed rows, ${pct}%, across ${count(inv.total_us_rows)} US rows)`
	)

	for (const [source, stats] of Object.entries(inv.by_source)) {
		if (stats.violation_rows === 0) continue

		const srcPct = (stats.violation_rate * 100).toFixed(2)

		console.log(`    ${source}: ${count(stats.violation_rows)} / ${count(stats.checked_rows)} (${srcPct}%)`)

		for (const item of stats.top_prefixes.slice(0, 8)) {
			console.log(`      ${stringifyJSON(item.prefix)} (${item.offending_token}): ${count(item.count)}`)
		}

		for (const sample of stats.samples) {
			console.log(
				`      sample ${sample.source_id}: raw=${stringifyJSON(sample.raw)} street_prefix=${stringifyJSON(sample.street_prefix)} street=${stringifyJSON(sample.street)}`
			)
		}
	}
}

if (values.json) {
	await writeAuditReport(values.json, report, { trailingNewline: true })
}

if (error) {
	console.error(error.message)

	process.exitCode = 1
}
