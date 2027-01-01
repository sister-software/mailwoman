// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Applies a ledger of checked gazetteer corrections to the Who's On First
 *   records of the `mailwoman` fork clones.
 *
 *   The library is `@mailwoman/gazetteer/tools/pipeline/wof/corrections/apply`.
 *
 *   `--ledger` is a ledger file or a glob of them, given once or several times.
 *   Each entry is applied to its record or refused with a reason, and `--report` writes
 *   every entry's outcome with the diff of the properties it changed.
 *   `--country` keeps one country's entries.
 *
 *   The run writes record files and makes no commit.
 *   With `--dry-run` it writes zero files.
 *
 *   `--last-modified` is the `wof:lastmodified` the changed records take,
 *   so that two runs with the same value write the same bytes.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/data/wof/corrections/apply.run.ts
 *   --ledger '/path/to/corrections/*.checked.jsonl' --dry-run --report corrections.json
 */

import { applyCorrectionLedgers } from "@mailwoman/gazetteer/tools/pipeline/wof/corrections/apply"
import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

const { values } = parseArguments({
	options: {
		ledger: { type: "string", multiple: true, description: "A ledger file or a glob of ledger files, repeatable" },
		repos: { type: "string", description: "WOF repos root. Default <cache-root>/sources/wof-repos" },
		country: { type: "string", description: "Keep the entries of this ISO 3166-1 alpha-2 code" },
		"last-modified": { type: "string", description: "The wof:lastmodified of a changed record, in Unix seconds" },
		report: { type: "string", description: "Write the whole result to this JSON file" },
		"dry-run": { type: "boolean", default: false, description: "Report the changes and write no file" },
	},
})

if (!values.ledger?.length) throw new Error("wof-corrections-apply: --ledger is required")

/**
 * The first glob character of a `--ledger` value, when it is a pattern.
 */
const GLOB_CHARACTER = /[*?[{]/u

const ledgers: string[] = []

for (const given of values.ledger) {
	const wildcard = given.search(GLOB_CHARACTER)

	if (wildcard === -1) {
		ledgers.push(given)

		continue
	}

	// The pattern is matched from the last directory that holds no glob character.
	const split = given.lastIndexOf("/", wildcard)
	const matched = await sortedGlob(split === -1 ? "." : given.slice(0, split) || "/", given.slice(split + 1))

	if (!matched.length) throw new Error(`wof-corrections-apply: --ledger ${given} matches no file`)

	ledgers.push(...matched)
}

const result = await applyCorrectionLedgers({
	ledgers: [...new Set(ledgers)],
	reposRoot: values.repos ?? wofReposPath,
	country: values.country ?? null,
	dryRun: values["dry-run"],
	lastModified: values["last-modified"]
		? integerArgument("last-modified", values["last-modified"])
		: Math.floor(Date.now() / 1000),
})

if (values.report) {
	await writeLocalJSONFile(result, values.report)
}

console.log(`${result.dryRun ? "dry run" : "applied"}: ${result.reposRoot}`)
console.log(`ledgers: ${result.ledgers.length}`)
console.log(`entries read: ${result.read}`)
console.log(`entries of another country: ${result.outsideCountry}`)
console.log(`applied: ${result.applied}`)
console.log(`refused: ${result.refused}`)
console.log(`refused by reason: ${stringifyJSON(result.byRefusal)}`)
console.log(`by op: ${stringifyJSON(result.byOp)}`)
console.log(`by repository: ${stringifyJSON(result.byRepository)}`)
console.log(`records ${result.dryRun ? "that would change" : "written"}: ${result.changedRecords.length}`)
console.log(`wof:lastmodified: ${result.lastModified}`)
