// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Builds the noisy registry corpus for Taiwan (GCIS) or Japan (法人番号), then writes its `SOURCE_RIGHTS.json`.
 *
 *   Usage:
 *     node packages/corpus/tools/registry-corpus.run.ts tw --out-dir $MAILWOMAN_DATA_ROOT/corpus/versioned/v8-tw-registry-<date>
 *     node packages/corpus/tools/registry-corpus.run.ts jp --out-dir $MAILWOMAN_DATA_ROOT/corpus/versioned/v8-jp-registry-<date>
 *       [--rows 500000] [--val-fraction 0.02] [--board-rows 20000] [--postcode-fraction 0.3] [--rows-per-part 250000]
 *       [--stats-sample 50000] [--max-row-groups <n>] [--seed 42] [--force] [--unshippable-reason <why>]
 */

import { integerArgument, parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"
import { orderedJSON } from "@mailwoman/sdk/values/json"
import { openSourceRightsAdmission, writeSourceRightsRecord } from "@mailwoman/source-register/corpus-inputs"

import { buildRegistryCorpus, REGISTRY_LOCALES, type RegistryLocale } from "#sdk/cjk/registry"

const { values, positionals } = parseArguments({
	allowPositionals: true,
	options: {
		"out-dir": { type: "string" },
		rows: { type: "string", default: "500000" },
		"val-fraction": { type: "string", default: "0.02" },
		"board-rows": { type: "string", default: "20000" },
		"postcode-fraction": { type: "string", default: "0.3" },
		"rows-per-part": { type: "string", default: "250000" },
		"stats-sample": { type: "string", default: "50000" },
		"max-row-groups": { type: "string" },
		seed: { type: "string", default: "42" },
		force: { type: "boolean", default: false },
		"unshippable-reason": { type: "string" },
	},
})

const locales = Object.keys(REGISTRY_LOCALES).toSorted()
const locale = positionals[0]

if (!locale || !locales.includes(locale)) throw new Error(`the first argument names a locale: ${locales.join(", ")}`)

const outDir = requiredArgument("registry-corpus", "--out-dir", values["out-dir"])

const admission = await openSourceRightsAdmission({
	context: `${locale} registry build`,
	unshippableReason: values["unshippable-reason"] ?? null,
})

admission.admitAll([REGISTRY_LOCALES[locale as RegistryLocale].source])

const report = await buildRegistryCorpus({
	locale: locale as RegistryLocale,
	outDir,
	rows: integerArgument("rows", values.rows),
	valFraction: Number(values["val-fraction"]),
	boardRows: integerArgument("board-rows", values["board-rows"]),
	postcodeFraction: Number(values["postcode-fraction"]),
	rowsPerPart: integerArgument("rows-per-part", values["rows-per-part"]),
	statsSample: integerArgument("stats-sample", values["stats-sample"]),
	maxRowGroups: values["max-row-groups"] ? integerArgument("max-row-groups", values["max-row-groups"]) : undefined,
	seed: integerArgument("seed", values.seed),
	force: values.force,
})

await writeSourceRightsRecord(admission.record(), outDir)

console.log(orderedJSON(new Map([...report].filter(([key]) => key !== "splits")), { indent: "\t" }))
