// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`, builds a
 * version-bound `RBQ1` binary index, and writes the `fp32` vs `int8` vs `RBQ1` comparison report.
 *
 * Usage:
 *   node packages/mailwoman/tools/training/span-embed/build-index.run.ts \
 *     --model <span-embed.mwn1> --candidates <candidates.jsonl> \
 *     --out <index.rbq1> [--report <report.json>] [--bit-depth 2] [--k 10]
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { writeLocalFile, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import type { RaBitQBitDepth } from "@mailwoman/neural/rabitq/format"
import { resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

import { buildSpanEmbedRaBitQIndex, type SpanIndexCandidate } from "#tools/training/span-embed/rabitq-index"

const { values } = parseArguments({
	options: {
		model: { type: "string" },
		candidates: { type: "string" },
		out: { type: "string" },
		report: { type: "string" },
		"bit-depth": { type: "string", default: "2" },
		k: { type: "string", default: "10" },
		"rotation-seed": { type: "string" },
		"encoder-version": { type: "string" },
	},
})

if (!values.model || !values.candidates || !values.out) {
	throw new Error("missing required --model <span-embed.mwn1>, --candidates <jsonl>, and --out <index.rbq1>")
}

const SUPPORTED_RABITQ_BIT_DEPTHS = new Set<number>([1, 2, 4])
const rawBitDepth = integerArgument(values["bit-depth"], "--bit-depth")

if (!SUPPORTED_RABITQ_BIT_DEPTHS.has(rawBitDepth)) {
	throw new Error(`--bit-depth must be 1, 2, or 4; got ${rawBitDepth}`)
}

const mwn1Bytes = new Uint8Array(await readLocalBuffer(resolvePath(values.model)))

const candidates = await Array.fromAsync(
	JSONSpliterator.fromAsync<SpanIndexCandidate>(resolvePath(values.candidates).toString())
)

const built = await buildSpanEmbedRaBitQIndex({
	mwn1Bytes,
	candidates,
	bitDepth: rawBitDepth as RaBitQBitDepth,
	k: integerArgument(values.k, "--k"),
	...(values["rotation-seed"] ? { rotationSeed: values["rotation-seed"] } : {}),
	...(values["encoder-version"] ? { encoderVersion: values["encoder-version"] } : {}),
})

await writeLocalFile(built.blob, resolvePath(values.out))

const reportPath = values.report ? resolvePath(values.report) : resolvePath(`${values.out}.manifest.json`)

await writeLocalJSONFile(built.manifest, reportPath)

console.log(
	`wrote ${values.out}: ${built.blob.byteLength} bytes (${built.header.recordCount} records, dim=${built.header.dim}, ` +
		`${built.header.bitDepth}-bit, encoder=${built.header.encoderVersion}); report ${reportPath}`
)
