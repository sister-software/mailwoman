// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Trains a lightweight frozen-backbone `CORRUPTION` head on `model.mwn1` hidden states over
 * `train.jsonl` groups, stamps `model.mwn1`'s disclosed ODbL lineage from `model-card.json`,
 * attaches the head to a copy of `model.mwn1`, and verifies bit-for-bit parser parity.
 *
 * Usage:
 *   node packages/mailwoman/tools/training/span-embed/train-corruption-head.run.ts \
 *     --base-mwn1 <model.mwn1> --out-mwn1 <model-with-corruption.mwn1> \
 *     [--out-meta <corruption-head.json>] [--splits-dir <dir>] [--model-card <path>] \
 *     [--bottleneck-dim 0] [--epochs 8] [--max-cases 2000]
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { writeLocalFile, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { integerArgument, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { resolvePath } from "path-ts"

import { trainFrozenBackboneCorruptionHead } from "#tools/training/span-embed/corruption-head"

const { values } = parseArguments({
	options: {
		"base-mwn1": { type: "string" },
		"out-mwn1": { type: "string" },
		"out-meta": { type: "string" },
		"splits-dir": { type: "string" },
		"model-card": { type: "string" },
		"bottleneck-dim": { type: "string", default: "0" },
		epochs: { type: "string", default: "8" },
		"max-cases": { type: "string", default: "2000" },
		seed: { type: "string", default: "42" },
	},
})

if (!values["base-mwn1"] || !values["out-mwn1"]) {
	throw new Error("missing required --base-mwn1 <model.mwn1> and --out-mwn1 <out.mwn1>")
}

const baseMWN1Bytes = new Uint8Array(await readLocalBuffer(resolvePath(values["base-mwn1"])))

const splitsDir = values["splits-dir"]
	? resolvePath(values["splits-dir"])
	: dataRootPath("eval", "correction-splits", "v1")

const modelCardPath = values["model-card"]
	? resolvePath(values["model-card"])
	: workspacePath("neural-weights-en-us", "model-card.json")

const result = await trainFrozenBackboneCorruptionHead({
	baseMWN1Bytes,
	modelCardPath,
	splitsDir,
	bottleneckDim: integerArgument("bottleneck-dim", values["bottleneck-dim"]),
	epochs: integerArgument("epochs", values.epochs),
	maxCases: integerArgument("max-cases", values["max-cases"]),
	seed: integerArgument("seed", values.seed),
})

const outMWN1Path = resolvePath(values["out-mwn1"])

const outMetaPath = values["out-meta"]
	? resolvePath(values["out-meta"])
	: resolvePath(`${values["out-mwn1"]}.corruption-head.json`)

await writeLocalFile(result.attached.bytes, outMWN1Path)

await writeLocalJSONFile(
	{
		baseModelLineage: result.baseModelLineage,
		baseModelSHA256: result.baseModelSHA256,
		attachedModelSHA256: result.attachedModelSHA256,
		parserParityVerified: result.parserParityVerified,
		maxParserLogitDiff: result.maxParserLogitDiff,
		classes: result.classes,
		hiddenSize: result.hiddenSize,
		bottleneckDim: result.bottleneckDim,
		byteDelta: result.attached.byteDelta,
		weightBytes: result.attached.weightBytes,
		biasBytes: result.attached.biasBytes,
		directoryBytes: result.attached.directoryBytes,
		metrics: result.metrics,
		numClasses: result.classes.length,
		headWeight: Array.from(result.headWeight),
		headBias: Array.from(result.headBias),
		...(result.bottleneckWeight ? { bottleneckWeight: Array.from(result.bottleneckWeight) } : {}),
		...(result.bottleneckBias ? { bottleneckBias: Array.from(result.bottleneckBias) } : {}),
	},
	outMetaPath
)

console.log(
	`wrote ${outMWN1Path}: +${result.attached.byteDelta} bytes (weights ${result.attached.weightBytes} B, ` +
		`biases ${result.attached.biasBytes} B, parserParity=${result.parserParityVerified}, ` +
		`loss ${result.metrics.initialLoss.toFixed(4)} -> ${result.metrics.finalLoss.toFixed(4)}); metadata ${outMetaPath}`
)
