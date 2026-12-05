// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Packs a byte-stem `model.onnx` or `safetensors` checkpoint into `model.mwn1`.
 *
 * Writes a flat, 16-byte-aligned weight bundle for `WebNeuralWASMRunner`.
 *
 * Usage:
 * - `node packages/neural/tools/pack-mwn1.run.ts --onnx <model.onnx> --out <model.mwn1>`
 * - `node packages/neural/tools/pack-mwn1.run.ts --checkpoint <dir> --out <model.mwn1>`
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { writeLocalFile } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { resolvePath } from "path-ts"

import { convertONNXToMWN1 } from "#tools/mwn1/convert"
import { convertSafetensorsToMWN1 } from "#tools/mwn1/safetensors"

const { values } = parseArguments({
	options: {
		onnx: { type: "string" },
		checkpoint: { type: "string" },
		out: { type: "string" },
		"max-seq-len": { type: "string" },
		"byte-window": { type: "string" },
	},
})

if (!values.out) {
	throw new Error("missing required --out <path>")
}

if (Boolean(values.onnx) === Boolean(values.checkpoint)) {
	throw new Error("specify exactly one of --onnx <model.onnx> or --checkpoint <dir>")
}

let packed: Uint8Array<ArrayBuffer>

if (values.onnx) {
	const onnxBytes = new Uint8Array(await readLocalBuffer(values.onnx))

	packed = convertONNXToMWN1(onnxBytes, {
		...(values["max-seq-len"] ? { maxSeqLen: Number(values["max-seq-len"]) } : {}),
		...(values["byte-window"] ? { byteWindow: Number(values["byte-window"]) } : {}),
	})
} else {
	const dir = values.checkpoint!
	const configText = await readLocalTextFile(resolvePath(dir, "config.json"))
	const stBytes = new Uint8Array(await readLocalBuffer(resolvePath(dir, "model.safetensors")))
	packed = convertSafetensorsToMWN1(configText, stBytes)
}

await writeLocalFile(packed, values.out)

const digest = sha256Hex(packed)

console.log(`wrote ${values.out}: ${packed.byteLength} bytes (sha256 ${digest})`)
