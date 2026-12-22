// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Generates a balanced, programmatically labeled corruption supervision dataset.
 *
 * Reads strictly from `v2/train.jsonl` and verifies zero overlap against `dev`,
 * `calibration`, and `confirm`.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/error/supervision.run.ts \
 *     [--splits-dir /mnt/mw/eval/correction-splits/v2] \
 *     [--out-dir /mnt/mw/training/corruption-supervision-v2] \
 *     [--target-per-class 2500] [--clean-controls 6000] \
 *     [--gemini] [--gemini-model gemini-2.5-flash-lite] [--gemini-max 200] [--json]
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { CORRUPTION_CLASS_NAMES } from "@mailwoman/neural/mwn1/corruption"
import { PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	loadErrorSupervisionExclusionFilter,
	writeCorruptionSupervisionDataset,
} from "#tools/eval-harness/correction/error/supervision"
import {
	DEFAULT_GEMINI_CORRUPTION_MODEL,
	generateGeminiCorruptions,
} from "#tools/eval-harness/correction/error/supervision/gemini"
import { generateDeterministicCorruptions } from "#tools/eval-harness/correction/error/supervision/generators"
import { defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import { type CorrectionEvalCase, CorrectionEvalCaseSchema } from "#tools/eval-harness/correction/schema"

const { values } = parseArguments({
	options: {
		"splits-dir": {
			type: "string",
			description: "Frozen correction split directory (defaults to $MAILWOMAN_DATA_ROOT/eval/correction-splits/v2)",
		},
		"out-dir": {
			type: "string",
			description: "Output directory (defaults to $MAILWOMAN_DATA_ROOT/training/corruption-supervision-v2)",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT",
		},
		"target-per-class": {
			type: "string",
			default: "2500",
			description: "Target deterministic records per error class",
		},
		"clean-controls": {
			type: "string",
			default: "6000",
			description: "Target clean and valid-attribute control records",
		},
		seed: {
			type: "string",
			default: "corruption-supervision-v2-2026-12-22",
			description: "Deterministic PRNG seed",
		},
		gemini: {
			type: "boolean",
			description: "Enable optional Gemini Flash batch corruption augmentation (requires GEMINI_API_KEY)",
		},
		"gemini-model": {
			type: "string",
			default: DEFAULT_GEMINI_CORRUPTION_MODEL,
			description: "Gemini model identifier used when --gemini is set",
		},
		"gemini-max": {
			type: "string",
			default: "200",
			description: "Maximum clean training examples sent to Gemini when --gemini is set",
		},
		json: {
			type: "boolean",
			description: "Print the full supervision manifest as JSON",
		},
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()

const splitsDir =
	values["splits-dir"] != null ? PathBuilder.from(values["splits-dir"]) : defaultCorrectionSplitDir(dataRoot, "v2")

const outDir =
	values["out-dir"] != null ? PathBuilder.from(values["out-dir"]) : dataRoot("training", "corruption-supervision-v2")

const trainPath = splitsDir("train.jsonl")

if (!(await pathExists(trainPath))) {
	throw new Error(`training split missing at ${trainPath.toString()}`)
}

const [trainSplitSHA256, exclusionFilter, rawTrainRows] = await Promise.all([
	sha256File(trainPath),
	loadErrorSupervisionExclusionFilter(splitsDir),
	Array.fromAsync(JSONSpliterator.fromAsync<unknown>(trainPath)),
])

const trainCases: CorrectionEvalCase[] = rawTrainRows.map((row) => CorrectionEvalCaseSchema.parse(row))

const deterministic = generateDeterministicCorruptions(trainCases, {
	exclusionFilter,
	targetPerErrorClass: Number(values["target-per-class"]),
	cleanControlTarget: Number(values["clean-controls"]),
	seed: values.seed,
})

const combinedRecords = [...deterministic.records]
let totalDropped = deterministic.droppedByExclusionCount

if (values.gemini === true) {
	const geminiResult = await generateGeminiCorruptions(trainCases, {
		model: values["gemini-model"],
		maxExamples: Number(values["gemini-max"]),
		exclusionFilter,
	})

	combinedRecords.push(...geminiResult.records)
	totalDropped += geminiResult.droppedByExclusionCount
}

const written = await writeCorruptionSupervisionDataset({
	records: combinedRecords,
	outDir,
	splitsDir,
	trainSplitSHA256,
	exclusionFilter,
	droppedByExclusionCount: totalDropped,
})

if (values.json === true) {
	console.log(prettyJSON(written.manifest, false, 2))
} else {
	const m = written.manifest
	const errorSharePct = m.totalTokens > 0 ? ((m.errorTokens / m.totalTokens) * 100).toFixed(2) : "0.00"

	console.log(`Wrote ${m.totalRecords} supervision records -> ${written.outFile.toString()}`)
	console.log(
		`Records: error=${m.errorRecords}, clean_control=${m.cleanControlRecords}, gemini=${m.geminiRecords}, dropped_by_exclusion=${m.droppedByExclusionCount}, zero_overlap=${m.verifiedZeroOverlapWithHeldout}`
	)
	console.log(`Tokens: total=${m.totalTokens}, error=${m.errorTokens} (${errorSharePct}%)`)

	for (const cls of CORRUPTION_CLASS_NAMES) {
		console.log(`  ${cls}: ${m.classTokenCounts[cls]}`)
	}
}
