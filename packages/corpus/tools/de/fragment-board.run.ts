// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Writes the DE fragment board and its reserved surfaces from Overture-DE.
 *
 *   Usage:
 *     node packages/corpus/tools/de/fragment-board.run.ts [--per-class 400] [--seed 42]
 *       [--parquet $MAILWOMAN_DATA_ROOT/snapshots/overture/2026-06-17.0/addresses-de.parquet]
 *       [--lexicon $MAILWOMAN_DATA_ROOT/gazetteer/locality-surface-lexicon-v7.json]
 *       [--out packages/mailwoman/tools/eval-harness/fixtures/overture-fragments-de.jsonl]
 */

import { dataRootPath, snapshotSourcePath } from "@mailwoman/platform-node/data-root"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { integerArgument, parseArguments } from "@mailwoman/platform-node/scripting/arguments"

import { buildDEFragmentBoard } from "#sdk/de/fragment-board"

const { values } = parseArguments({
	options: {
		"per-class": { type: "string", default: "400" },
		seed: { type: "string", default: "42" },
		parquet: { type: "string" },
		lexicon: { type: "string" },
		out: { type: "string" },
	},
})

const counts = await buildDEFragmentBoard({
	parquet: values.parquet ?? snapshotSourcePath("overture", "2026-06-17.0", "addresses-de.parquet").toString(),
	lexicon: values.lexicon ?? dataRootPath("gazetteer", "locality-surface-lexicon-v7.json").toString(),
	out:
		values.out ??
		repoRootPath(
			"packages",
			"mailwoman",
			"tools",
			"eval-harness",
			"fixtures",
			"overture-fragments-de.jsonl"
		).toString(),
	perClass: integerArgument("per-class", values["per-class"]),
	seed: integerArgument("seed", values.seed),
})

for (const [klass, count] of counts) {
	console.log(`  ${klass.padEnd(22)} ${count}`)
}
