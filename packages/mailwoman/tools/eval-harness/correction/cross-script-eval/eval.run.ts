// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Parallel paired `v6` vs. `v7` cross-script `CONFIRM` dev evaluation runner.
 *
 * Refuses `confirm.jsonl` unconditionally via {@link assertNotConfirmSplitPath}.
 * Evaluates rows through `parallelMapWorkers` with `allowConfirmSuggestions: true`
 * and `DEFAULT_PROMOTED_CORRECTION_SCRIPTS` (`["Latin"]`).
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import { availableParallelism } from "@mailwoman/core/utils/system"
import { validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder } from "path-ts"
import { JSONSpliterator, parallelMapWorkers } from "spliterator"

import { DEFAULT_PROMOTED_CORRECTION_SCRIPTS } from "#geocode/correction/learned-routing"
import {
	aggregateCrossScriptPairedEval,
	type CrossScriptPairedRowOutput,
} from "#tools/eval-harness/correction/cross-script-eval"
import type {
	CrossScriptEvalWorkerData,
	CrossScriptEvalWorkItem,
} from "#tools/eval-harness/correction/cross-script-eval/worker"
import { assertNotConfirmSplitPath } from "#tools/eval-harness/correction/headroom/types"
import { type CorrectionEvalCase, CorrectionEvalCaseSchema } from "#tools/eval-harness/correction/schema"

const WORKER_URL = new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url)

const DEFAULT_WORKERS = Math.min(6, Math.max(1, availableParallelism() - 2))

const { values } = parseArguments({
	options: {
		"data-root": { type: "string", description: "Override $MAILWOMAN_DATA_ROOT" },
		input: { type: "string", description: "Path to v4-cross-script/dev.jsonl (confirm.jsonl is refused)" },
		"ranker-v6": { type: "string", description: "Path to baseline ranker v6 artifact JSON" },
		"ranker-v7": { type: "string", description: "Path to candidate ranker v7 artifact JSON" },
		"span-embed-model": { type: "string", description: "Path to span-embed-v1.mwn1" },
		"rbq1-dir": { type: "string", description: "Path to span-embed-v1-by-country-v2 directory" },
		"top-k": { type: "string", default: "8", description: "Top-K retrieved candidates" },
		workers: { type: "string", default: String(DEFAULT_WORKERS), description: "Worker thread concurrency" },
		"max-loaded-countries": { type: "string", default: "8", description: "Per-worker RBQ1 LRU country cap" },
		out: { type: "string", description: "Output JSON receipt path" },
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()

const inputPath =
	values.input != null
		? PathBuilder.from(values.input)
		: dataRoot("eval", "correction-splits", "v4-cross-script", "dev.jsonl")

assertNotConfirmSplitPath(inputPath)

const rankerV6Path =
	values["ranker-v6"] != null ? PathBuilder.from(values["ranker-v6"]) : dataRoot("models", "correction-ranker-v6.json")

const rankerV7Path =
	values["ranker-v7"] != null ? PathBuilder.from(values["ranker-v7"]) : dataRoot("models", "correction-ranker-v7.json")

const spanEmbedModelPath =
	values["span-embed-model"] != null
		? PathBuilder.from(values["span-embed-model"])
		: dataRoot("models", "span-embed-v1.mwn1")

const rbq1Dir =
	values["rbq1-dir"] != null ? PathBuilder.from(values["rbq1-dir"]) : dataRoot("models", "span-embed-v1-by-country-v2")

const outPath =
	values.out != null
		? PathBuilder.from(values.out)
		: dataRoot("eval", "correction-splits", "v4-cross-script", "paired-v6-vs-v7-dev-report.json")

for (const requiredPath of [inputPath, rankerV6Path, rankerV7Path, spanEmbedModelPath, rbq1Dir("manifest.json")]) {
	if (!(await pathExists(requiredPath))) {
		throw new Error(`Required paired evaluation input missing: ${requiredPath.toString()}`)
	}
}

const [rankerV6, rankerV7, inputSHA256, v6SHA256, v7SHA256, embedSHA256, rbq1ManifestSHA256, gitCommitSHA] =
	await Promise.all([
		readLocalJSONFile<unknown>(rankerV6Path).then(validateLearnedRankerArtifact),
		readLocalJSONFile<unknown>(rankerV7Path).then(validateLearnedRankerArtifact),
		sha256File(inputPath),
		sha256File(rankerV6Path),
		sha256File(rankerV7Path),
		sha256File(spanEmbedModelPath),
		sha256File(rbq1Dir("manifest.json")),
		gitHead(repoRootPath()).catch(() => null),
	])

const workers = Math.max(1, integerArgument("workers", values.workers))
const retrievalTopK = Math.max(1, integerArgument("top-k", values["top-k"]))
const maxLoadedCountries = Math.max(1, integerArgument("max-loaded-countries", values["max-loaded-countries"]))

const rawRows = await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(inputPath))
const cases: CorrectionEvalCase[] = rawRows.map((row) => CorrectionEvalCaseSchema.parse(row))
const casesByID = new Map(cases.map((item) => [item.caseID, item] as const))

const workItems: CrossScriptEvalWorkItem[] = cases.map((evalCase, rowIndex) => ({
	rowIndex,
	evalCase,
}))

const workerData: CrossScriptEvalWorkerData = {
	dataRoot: dataRoot.toString(),
	rankerV6,
	rankerV7,
	spanEmbedModelPath: spanEmbedModelPath.toString(),
	rbq1Dir: rbq1Dir.toString(),
	retrievalTopK,
	maxLoadedCountries,
}

console.error(`Evaluating ${workItems.length} v4-cross-script/dev rows (v6 vs. v7) on ${workers} worker(s)…`)

const started = performance.now()
const rowOutputs: CrossScriptPairedRowOutput[] = []

for await (const out of parallelMapWorkers<CrossScriptEvalWorkItem, CrossScriptPairedRowOutput>(workItems, {
	worker: WORKER_URL,
	concurrency: workers,
	batchSize: 8,
	workerData,
})) {
	rowOutputs.push(out)

	if (rowOutputs.length % 200 === 0 || rowOutputs.length === workItems.length) {
		const elapsedSec = (performance.now() - started) / 1000
		const qps = elapsedSec > 0 ? rowOutputs.length / elapsedSec : 0

		console.error(`  ${rowOutputs.length} / ${workItems.length} (${qps.toFixed(1)} qps)`)
	}
}

const summary = aggregateCrossScriptPairedEval(rowOutputs, casesByID)

const receipt = {
	generatedAt: new Date().toISOString(),
	gitCommitSHA,
	allowedScripts: [...DEFAULT_PROMOTED_CORRECTION_SCRIPTS],
	allowConfirmSuggestions: true,
	artifacts: {
		inputPath: inputPath.toString(),
		inputSHA256,
		rankerV6Path: rankerV6Path.toString(),
		rankerV6SHA256: v6SHA256,
		rankerV6SchemaVersion: rankerV6.featureSchemaVersion,
		rankerV7Path: rankerV7Path.toString(),
		rankerV7SHA256: v7SHA256,
		rankerV7SchemaVersion: rankerV7.featureSchemaVersion,
		spanEmbedModelPath: spanEmbedModelPath.toString(),
		spanEmbedModelSHA256: embedSHA256,
		rbq1ManifestSHA256,
		retrievalTopK,
	},
	summary,
}

await writeLocalJSONFileAtomically(receipt, outPath)

const pct = (v: number | null) => (v == null ? "n/a" : `${(v * 100).toFixed(2)}%`)

console.log(`Wrote paired v6 vs. v7 dev receipt to ${outPath.toString()}`)
console.log(
	`v6: sugTop1=${pct(summary.v6.suggestionTop1Recall)} (${summary.v6.suggestionTop1Hits}/${summary.v6.suggestionEvaluatedQueries}), ` +
		`calTop1=${pct(summary.v6.calibratedTop1ConfirmRecall)} (${summary.v6.calibratedTop1ConfirmHits}/${summary.v6.suggestionEvaluatedQueries}), ` +
		`sugTop5=${pct(summary.v6.suggestionTop5Recall)}, ` +
		`nonLatinFix=${summary.v6.nonLatinAutoFixCount}`
)
console.log(
	`v7: sugTop1=${pct(summary.v7.suggestionTop1Recall)} (${summary.v7.suggestionTop1Hits}/${summary.v7.suggestionEvaluatedQueries}), ` +
		`calTop1=${pct(summary.v7.calibratedTop1ConfirmRecall)} (${summary.v7.calibratedTop1ConfirmHits}/${summary.v7.suggestionEvaluatedQueries}), ` +
		`sugTop5=${pct(summary.v7.suggestionTop5Recall)}, ` +
		`nonLatinFix=${summary.v7.nonLatinAutoFixCount}`
)
console.log(
	`Hard Negatives: JP=${summary.jpHardNegatives.count} (v6 wrong=${summary.jpHardNegatives.v6WrongFixCount}, v7 wrong=${summary.jpHardNegatives.v7WrongFixCount}), ` +
		`TW=${summary.twHardNegatives.count} (v6 wrong=${summary.twHardNegatives.v6WrongFixCount}, v7 wrong=${summary.twHardNegatives.v7WrongFixCount})`
)
console.log(
	`Exact-path zero overhead: checked=${summary.exactPathCheckedCount}, v6Calls=${summary.v6ExactPathLearnedCalls}, v7Calls=${summary.v7ExactPathLearnedCalls}`
)
