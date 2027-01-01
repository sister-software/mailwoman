// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds a runtime shape-exposure index (`mailwoman.shape-exposure-index/v1`) from
 * a completed training run directory and writes it to disk.
 *
 * Usage:
 *   node packages/mailwoman/tools/training/exposure/shape/builder.run.ts \
 *     --run-dir <dir> --out <shape-exposure-index.json> \
 *     [--model-version <ver>] [--model-path <model.onnx>] [--model-card <model-card.json>] \
 *     [--source auto|realized-rows|shape-counts]
 */

import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"

import { buildShapeExposureIndexFromRunDir, type ShapeExposureBuildSource } from "./builder.ts"

const SOURCES = new Set<ShapeExposureBuildSource>(["auto", "realized-rows", "shape-counts"])

const { values } = parseArguments({
	options: {
		"run-dir": { type: "string" },
		out: { type: "string" },
		"model-version": { type: "string" },
		"model-path": { type: "string" },
		"model-card": { type: "string" },
		"run-id": { type: "string" },
		source: { type: "string", default: "auto" },
	},
})

if (!values["run-dir"] || !values.out) {
	throw new Error("shape-index: pass --run-dir <dir> and --out <shape-exposure-index.json>")
}

const source = values.source as ShapeExposureBuildSource

if (!SOURCES.has(source)) {
	throw new Error(`shape-index: invalid --source "${values.source}"; expected auto, realized-rows, or shape-counts`)
}

const artifact = await buildShapeExposureIndexFromRunDir(values["run-dir"], {
	source,
	...(values["model-path"] ? { modelPath: values["model-path"] } : {}),
	...(values["model-card"] ? { modelCardPath: values["model-card"] } : {}),
	model: {
		...(values["model-version"] ? { model_version: values["model-version"] } : {}),
		...(values["run-id"] ? { run_id: values["run-id"] } : {}),
	},
})

await writeLocalJSONFile(artifact, values.out)

const countries = Object.keys(artifact.by_country).length

console.log(
	`[shape-index] wrote ${values.out}: ${artifact.training.total_consumed_rows} consumed rows, ` +
		`${artifact.shapes.length} distinct shapes across ${countries} countries ` +
		`(steps 0..${artifact.training.final_step}, segments=${artifact.training.segments.length}, ` +
		`run_id=${artifact.model.run_id ?? "none"}, model_version=${artifact.model.model_version ?? "none"})`
)
