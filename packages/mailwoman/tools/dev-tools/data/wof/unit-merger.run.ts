// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Applies mergers of administrative units to a `mailwoman` WOF fork: each merged unit
 *   takes the union of its predecessors' boundaries, and each predecessor is ceased.
 *
 *   The library is `@mailwoman/gazetteer/tools/pipeline/wof/unit-merger`.
 *
 *   The specification is a JSON file such as `packages/gazetteer/tools/pipeline/au/unit-merger.json`.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/data/wof/unit-merger.run.ts --spec <file> [--dry-run]
 */

import { applyUnitMergers, type UnitMergerSpec } from "@mailwoman/gazetteer/tools/pipeline/wof/unit-merger"
import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"

const { values } = parseArguments({
	options: {
		spec: { type: "string", description: "The merger specification, a JSON file" },
		repos: { type: "string", description: "WOF repos root. Default <cache-root>/sources/wof-repos" },
		report: { type: "string", description: "Write the whole result to this JSON file" },
		"dry-run": { type: "boolean", default: false, description: "Report the changes and write no record" },
	},
})

const result = await applyUnitMergers({
	spec: await readLocalJSONFile<UnitMergerSpec>(requiredArgument("wof-unit-merger", "spec", values.spec)),
	reposRoot: values.repos ?? wofReposPath,
	dryRun: values["dry-run"],
	lastModified: Math.floor(Date.now() / 1000),
})

if (values.report) {
	await writeLocalJSONFile(result, values.report)
}

console.log(`${values["dry-run"] ? "dry run" : "applied"}: ${result.repoDir}`)

for (const unit of result.merged) {
	console.log(`${unit.id} ${unit.name} ← ${unit.predecessors.join(", ")}`)
}

console.log(`units already merged: ${result.alreadyMerged}`)
console.log(`records below a predecessor that now state the unit: ${result.moved}`)
