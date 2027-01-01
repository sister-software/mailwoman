// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The place-coverage receipt (`coverage.ts`): the share of the WOF places the `wof-admin`
 *   adapter renders that hold a `wof-admin` train row in the config's corpus.
 *
 *   Exits non-zero when the share is below `data.required_place_coverage`
 *   or the config draws `wof-admin` at zero, after the report is written.
 *
 *   Usage:
 *     node packages/mailwoman/tools/training/audits/place/coverage.run.ts <config> [--json <path>] \
 *       [--wof-repos <path>] [--required <share>]
 *
 *   `--wof-repos` names the WOF clones the corpus build read, by default `<data root>/src/wof-repos`.
 *   `--required` overrides the config's `data.required_place_coverage`, to measure a config that sets none.
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"

import { loadTrainingConfig } from "../../config.ts"
import { hostPath } from "../../sampler.ts"
import { writeAuditReport } from "../receipt.ts"
import { placeCoverageReport } from "./coverage.ts"

const { values, positionals } = parseArguments({
	allowPositionals: true,
	options: {
		json: { type: "string" },
		"wof-repos": { type: "string" },
		required: { type: "string" },
		refresh: { type: "boolean", default: false },
		"memory-gb": { type: "string", default: "6" },
		threads: { type: "string", default: "4" },
	},
})

const [configPath] = positionals

if (!configPath) throw new Error("expected the training config's path")

const config = await loadTrainingConfig(configPath)
const corpusDir = hostPath(config.data.corpus_dir).replace(/\/+$/, "")
const limits = { memoryLimitBytes: Number(values["memory-gb"]) * 1024 ** 3, threads: Number(values.threads) }

const report = await placeCoverageReport({
	config,
	manifest: `${corpusDir}/MANIFEST.json`,
	wofRepos: values["wof-repos"] ?? dataRootPath("src", "wof-repos").toString(),
	limits,
	...(values.required ? { required: Number(values.required) } : {}),
	refresh: values.refresh,
})

const percent = (share: number) => `${(share * 100).toFixed(2)}%`

console.log(`place coverage — ${configPath.split("/").at(-1)}`)

console.log(
	`  all: ${report.all.covered.toLocaleString("en-US")} of ${report.all.renderable.toLocaleString("en-US")} ` +
		`renderable places (${percent(report.all.share)}), required ${percent(report.required_share)} ` +
		`(${report.covered_by_id.toLocaleString("en-US")} by id, ${report.covered_by_twin.toLocaleString("en-US")} by deduplicated twin; ` +
		`${report.unrenderable_dependent_localities.toLocaleString("en-US")} parentless dependent localities excluded)`
)

console.log(
	`  US: ${report.us.covered.toLocaleString("en-US")} of ${report.us.renderable.toLocaleString("en-US")} (${percent(report.us.share)})`
)

for (const [placetype, place] of Object.entries(report.by_placetype)) {
	console.log(
		`    ${placetype}: ${place.covered.toLocaleString("en-US")} of ${place.renderable.toLocaleString("en-US")} (${percent(place.share)})`
	)
}

console.log(
	`  read_order ${report.read_order}, wof-admin weight ${report.source_weight ?? "unset"}; ` +
		`${report.corpus.train_rows.toLocaleString("en-US")} train rows in ${report.corpus.files_read} files, ` +
		`${report.corpus.listed_groups.toLocaleString("en-US")} listed groups left out; ` +
		`${report.covered_outside_store.toLocaleString("en-US")} covered places the store doesn't render`
)

if (values.json) {
	await writeAuditReport(values.json, report)
}

if (!report.passed) {
	console.error("place_coverage: failed")

	process.exitCode = 1
}
