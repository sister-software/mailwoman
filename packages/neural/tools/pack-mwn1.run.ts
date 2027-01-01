// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Packs a byte-stem `model.onnx` or `safetensors` checkpoint into `model.mwn1` or `span-embed.mwn1`.
 *
 * Also attaches a trained frozen-backbone `CORRUPTION` head onto `model.mwn1`
 * without mutating parser weights.
 *
 * Usage:
 * - `node packages/neural/tools/pack-mwn1.run.ts --onnx <model.onnx> --out <model.mwn1>`
 * - `node packages/neural/tools/pack-mwn1.run.ts --checkpoint <dir> --out <span-embed.mwn1>`
 * - `node packages/neural/tools/pack-mwn1.run.ts --base-mwn1 <model.mwn1> --attach-corruption-head <head.json> --out <out.mwn1>`
 */

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer, readLocalJSONFile, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { resolvePath } from "path-ts"

import { convertONNXToMWN1 } from "#mwn1/convert"
import { attachCorruptionHeadToMWN1 } from "#mwn1/corruption"
import { convertSafetensorsToMWN1 } from "#tools/mwn1/safetensors"

interface SerializedCorruptionHeadJSON {
	numClasses: number
	bottleneckDim: number
	bottleneckWeight?: number[]
	bottleneckBias?: number[]
	headWeight: number[]
	headBias: number[]
}

const { values } = parseArguments({
	options: {
		onnx: { type: "string" },
		checkpoint: { type: "string" },
		"base-mwn1": { type: "string" },
		"attach-corruption-head": { type: "string" },
		out: { type: "string" },
		"max-seq-len": { type: "string" },
		"byte-window": { type: "string" },
	},
})

if (!values.out) {
	throw new Error("missing required --out <path>")
}

const modeCount = (values.onnx ? 1 : 0) + (values.checkpoint ? 1 : 0) + (values["base-mwn1"] ? 1 : 0)

if (modeCount !== 1) {
	throw new Error("specify exactly one of --onnx <model.onnx>, --checkpoint <dir>, or --base-mwn1 <model.mwn1>")
}

let packed: Uint8Array<ArrayBuffer>

if (values.onnx) {
	const onnxBytes = new Uint8Array(await readLocalBuffer(values.onnx))

	packed = convertONNXToMWN1(onnxBytes, {
		...(values["max-seq-len"] ? { maxSeqLen: Number(values["max-seq-len"]) } : {}),
		...(values["byte-window"] ? { byteWindow: Number(values["byte-window"]) } : {}),
	})
} else if (values.checkpoint) {
	const dir = values.checkpoint
	const configText = await readLocalTextFile(resolvePath(dir, "config.json"))
	const stBytes = new Uint8Array(await readLocalBuffer(resolvePath(dir, "model.safetensors")))
	packed = convertSafetensorsToMWN1(configText, stBytes)
} else {
	if (!values["attach-corruption-head"]) {
		throw new Error("--base-mwn1 requires --attach-corruption-head <head.json>")
	}

	const baseBytes = new Uint8Array(await readLocalBuffer(values["base-mwn1"]!))
	const head = await readLocalJSONFile<SerializedCorruptionHeadJSON>(values["attach-corruption-head"])

	const attached = attachCorruptionHeadToMWN1(baseBytes, {
		numClasses: head.numClasses,
		bottleneckDim: head.bottleneckDim,
		...(head.bottleneckWeight ? { bottleneckWeight: Float32Array.from(head.bottleneckWeight) } : {}),
		...(head.bottleneckBias ? { bottleneckBias: Float32Array.from(head.bottleneckBias) } : {}),
		headWeight: Float32Array.from(head.headWeight),
		headBias: Float32Array.from(head.headBias),
	})

	packed = attached.bytes

	console.log(
		`attached corruption head (${attached.bottleneckDim > 0 ? `bottleneck ${attached.bottleneckDim}` : "direct"} -> ${attached.numClasses} classes): ` +
			`+${attached.byteDelta} bytes (weights ${attached.weightBytes} B, biases ${attached.biasBytes} B, directory ${attached.directoryBytes} B)`
	)
}

await writeLocalFile(packed, values.out)

const digest = sha256Hex(packed)

console.log(`wrote ${values.out}: ${packed.byteLength} bytes (sha256 ${digest})`)
