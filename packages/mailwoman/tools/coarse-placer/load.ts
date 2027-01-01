// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Node filesystem loaders for coarse-placer training, quantization, and evaluation tools.
 */

import {
	CoarsePlacer,
	type CoarsePlacerMeta,
	type CoarsePlacerOpts,
	dequantizeInt8Weights,
} from "@mailwoman/core/coarse-placer"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * Reads `weights.bin` into an array buffer that covers exactly the file's bytes.
 */
export async function readWeightsBin(dir: PathBuilderLike): Promise<ArrayBufferLike> {
	const buf = await readLocalBuffer(PathBuilder.from(dir)("weights.bin"))

	return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}

/**
 * Loads fp32 or per-row int8 coarse-placer weights from a local artifact directory.
 */
export async function loadCoarsePlacer(dir: PathBuilderLike, opts?: CoarsePlacerOpts): Promise<CoarsePlacer> {
	const meta = await readLocalJSONFile<CoarsePlacerMeta>(PathBuilder.from(dir)("meta.json"))
	const bytes = await readWeightsBin(dir)
	let weights: Float32Array

	if (meta.quantization === "int8-per-row") {
		if (!meta.scales) throw new Error(`loadCoarsePlacer: int8 artifact at ${dir} has no scales`)
		weights = dequantizeInt8Weights(new Int8Array(bytes), meta.scales, meta.classes.length, meta.featureDim)
	} else {
		weights = new Float32Array(bytes)
	}

	return new CoarsePlacer(
		{ classes: meta.classes, featureDim: meta.featureDim, temperature: meta.temperature, bias: meta.bias, weights },
		opts
	)
}
