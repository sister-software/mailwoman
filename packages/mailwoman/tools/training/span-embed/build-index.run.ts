// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`, builds a
 * version-bound `RBQ1` binary index (defaulting to `8`-bit `int8`), and writes the comparison report.
 *
 * Usage:
 *   node packages/mailwoman/tools/training/span-embed/build-index.run.ts \
 *     --model <span-embed.mwn1> --out <index.rbq1> \
 *     [--candidates <candidates.jsonl> | --candidate-db <candidate.db>] \
 *     [--scope global-places|country:US] [--max-wof 200000] \
 *     [--bit-depth 8] [--report <report.json>] [--k 10]
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { writeLocalFile, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import type { RaBitQBitDepth } from "@mailwoman/neural/rabitq/format"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	buildSpanEmbedRaBitQIndex,
	DEFAULT_SPAN_INDEX_BIT_DEPTH,
	DEFAULT_SPAN_INDEX_MAX_WOF,
	filterSpanIndexCandidates,
	loadScopedWOFCandidates,
	parseSpanIndexScope,
	type SpanIndexCandidate,
} from "#tools/training/span-embed/rabitq-index"

const { values } = parseArguments({
	options: {
		model: { type: "string" },
		candidates: { type: "string" },
		"candidate-db": { type: "string" },
		scope: { type: "string" },
		"max-wof": { type: "string", default: String(DEFAULT_SPAN_INDEX_MAX_WOF) },
		out: { type: "string" },
		report: { type: "string" },
		"bit-depth": { type: "string", default: String(DEFAULT_SPAN_INDEX_BIT_DEPTH) },
		k: { type: "string", default: "10" },
		"rotation-seed": { type: "string" },
		"encoder-version": { type: "string" },
	},
})

if (!values.model || !values.out) {
	throw new Error("missing required --model <span-embed.mwn1> and --out <index.rbq1>")
}

if (!values.candidates && !values["candidate-db"] && !values.scope) {
	throw new Error("provide --candidates <jsonl>, --candidate-db <candidate.db>, or --scope <global-places|country:CC>")
}

const SUPPORTED_RABITQ_BIT_DEPTHS = new Set<number>([1, 2, 4, 8])
const rawBitDepth = integerArgument("bit-depth", values["bit-depth"])

if (!SUPPORTED_RABITQ_BIT_DEPTHS.has(rawBitDepth)) {
	throw new Error(`--bit-depth must be 1, 2, 4, or 8; got ${rawBitDepth}`)
}

const maxWOF = integerArgument("max-wof", values["max-wof"])

if (maxWOF <= 0) {
	throw new Error(`--max-wof must be a positive integer; got ${maxWOF}`)
}

const parsedScope = values.scope ? parseSpanIndexScope(values.scope) : null
const mwn1Bytes = new Uint8Array(await readLocalBuffer(resolvePath(values.model)))

let candidates: SpanIndexCandidate[]

if (values.candidates) {
	const loaded = await Array.fromAsync(
		JSONSpliterator.fromAsync<SpanIndexCandidate>(resolvePath(values.candidates).toString())
	)

	candidates = filterSpanIndexCandidates(loaded, {
		scope: parsedScope,
		maxCandidates: maxWOF,
	})
} else {
	const candidateDBPath = values["candidate-db"] ? resolvePath(values["candidate-db"]) : wofDatabasePath("candidate.db")

	candidates = await loadScopedWOFCandidates({
		candidateDBPath,
		scope: parsedScope ?? { kind: "global-places", label: "global-places" },
		maxWOF,
	})
}

const built = await buildSpanEmbedRaBitQIndex({
	mwn1Bytes,
	candidates,
	bitDepth: rawBitDepth as RaBitQBitDepth,
	k: integerArgument("k", values.k),
	scope: parsedScope?.label ?? (values.candidates ? null : "global-places"),
	...(values["rotation-seed"] ? { rotationSeed: values["rotation-seed"] } : {}),
	...(values["encoder-version"] ? { encoderVersion: values["encoder-version"] } : {}),
})

await writeLocalFile(built.blob, resolvePath(values.out))

const reportPath = values.report ? resolvePath(values.report) : resolvePath(`${values.out}.manifest.json`)

await writeLocalJSONFile(built.manifest, reportPath)

console.log(
	`wrote ${values.out}: ${built.blob.byteLength} bytes (${built.header.recordCount} records, dim=${built.header.dim}, ` +
		`${built.header.bitDepth}-bit, scope=${built.manifest.scope ?? "unscoped"}, encoder=${built.header.encoderVersion}); ` +
		`report ${reportPath}`
)
