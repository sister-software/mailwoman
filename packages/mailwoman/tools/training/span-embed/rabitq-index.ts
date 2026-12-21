// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Encodes zero-ODbL candidate strings through `span-embed.mwn1` via `neural-infer`.
 *
 * Builds a version-bound `RBQ1` RaBitQ index and compares `fp32`, `int8`, and `RBQ1` search.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { isoSecondsUTC } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import { buildRaBitQIndex, openRaBitQIndex } from "@mailwoman/neural/rabitq/codec"
import { compareRaBitQQuantization, type RaBitQComparisonReport } from "@mailwoman/neural/rabitq/compare"
import type { RaBitQBitDepth, RaBitQExpectedBinding, RaBitQHeader } from "@mailwoman/neural/rabitq/format"
import { createRaBitQRotation, type RaBitQRotation } from "@mailwoman/neural/rabitq/rotation"
import { WebNeuralWASMRunner, type WebNeuralWASMInstance } from "@mailwoman/neural/web/wasm-runner"

/**
 * Normalizer version stamped into `RBQ1` headers for `segmentByteUnits`.
 */
export const SPAN_EMBED_NORMALIZER_VERSION = "byte-units-v1"

/**
 * One zero-ODbL candidate string indexed in an `RBQ1` blob.
 */
export interface SpanIndexCandidate {
	readonly recordID: number
	readonly text: string
}

/**
 * Options for {@linkcode buildSpanEmbedRaBitQIndex}.
 */
export interface BuildSpanIndexOptions {
	readonly mwn1Bytes: Uint8Array
	readonly candidates: readonly SpanIndexCandidate[]
	readonly queries?: readonly string[]
	readonly bitDepth?: RaBitQBitDepth
	readonly compareBitDepths?: readonly RaBitQBitDepth[]
	readonly rotationSeed?: string | number
	readonly k?: number
	readonly encoderVersion?: string
	readonly normalizerVersion?: string
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}

/**
 * Built version-bound `RBQ1` binary index, rotation metadata, and `fp32` vs `int8` vs `RBQ1` report.
 */
export interface BuiltSpanEmbedRaBitQIndex {
	readonly blob: Uint8Array<ArrayBuffer>
	readonly header: RaBitQHeader
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly vectors: readonly Float32Array[]
	readonly comparison: RaBitQComparisonReport
	readonly manifest: {
		readonly createdAt: string
		readonly encoderVersion: string
		readonly encoderSHA256: string
		readonly normalizerVersion: string
		readonly rotationSeedHash: string
		readonly bitDepth: RaBitQBitDepth
		readonly dim: number
		readonly recordCount: number
		readonly sourceSnapshotHash: string
		readonly blobByteLength: number
		readonly blobSHA256: string
		readonly comparison: {
			readonly k: number
			readonly queryCount: number
			readonly float32TotalBytes: number
			readonly int8: RaBitQComparisonReport["int8"]
			readonly rabitq: RaBitQComparisonReport["rabitq"]
		}
	}
}

/**
 * Encodes `candidates` through `span-embed.mwn1` and packs a version-bound `RBQ1` index.
 *
 * Verifies header binding and compares `fp32`, `int8`, and packed `RBQ1` on identical record IDs.
 */
export async function buildSpanEmbedRaBitQIndex(opts: BuildSpanIndexOptions): Promise<BuiltSpanEmbedRaBitQIndex> {
	if (!opts.candidates.length) {
		throw new Error("cannot build RBQ1 index from zero candidates")
	}

	const parsed = readMWN1(opts.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow
	const dim = parsed.config.embeddingDim || parsed.config.hiddenSize
	const encoderSHA256 = sha256Hex(opts.mwn1Bytes)
	const encoderVersion = opts.encoderVersion ?? `span-embed:${encoderSHA256.slice(0, 16)}`
	const normalizerVersion = opts.normalizerVersion ?? SPAN_EMBED_NORMALIZER_VERSION
	const bitDepth: RaBitQBitDepth = opts.bitDepth ?? 2
	const compareBitDepths: readonly RaBitQBitDepth[] = opts.compareBitDepths ?? [1, 2, 4]
	const rotationSeed = opts.rotationSeed ?? `mailwoman-rabitq-${encoderVersion}`
	const k = Math.min(opts.k ?? 10, opts.candidates.length)

	const sourceSnapshotHash = sha256Hex(
		stringifyJSON(opts.candidates.map((c) => ({ recordID: c.recordID, text: c.text })))
	)

	const runner = await WebNeuralWASMRunner.fromBytes(opts.mwn1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	const recordIDs = new Uint32Array(opts.candidates.length)
	const vectors: Float32Array[] = []
	const queryVectors: Float32Array[] = []

	try {
		for (let i = 0; i < opts.candidates.length; i++) {
			const candidate = opts.candidates[i]!

			recordIDs[i] = candidate.recordID >>> 0
			const units = segmentByteUnits(candidate.text)
			const vec = await runner.embedByteStem(units, byteWindow)

			vectors.push(vec)
		}

		const queryTexts = opts.queries?.length
			? opts.queries
			: opts.candidates.slice(0, Math.min(32, opts.candidates.length)).map((c) => c.text)

		for (const query of queryTexts) {
			const units = segmentByteUnits(query)

			queryVectors.push(await runner.embedByteStem(units, byteWindow))
		}
	} finally {
		await runner.release()
	}

	const rotation = await createRaBitQRotation(dim, rotationSeed)

	const blob = buildRaBitQIndex({
		recordIDs,
		vectors,
		rotation,
		bitDepth,
		encoderVersion,
		normalizerVersion,
		sourceSnapshotHash,
	})

	const expectedBinding: RaBitQExpectedBinding = {
		encoderVersion,
		normalizerVersion,
		rotationSeedHash: rotation.seedHash,
		bitDepth,
		sourceSnapshotHash,
		dim,
	}

	// Self-verify header binding & container framing immediately after packing.
	const opened = openRaBitQIndex(blob, expectedBinding, rotation)

	const comparison = compareRaBitQQuantization({
		recordIDs,
		vectors,
		queries: queryVectors,
		k,
		bitDepths: compareBitDepths,
		rotation,
		encoderVersion,
		normalizerVersion,
		sourceSnapshotHash,
	})

	return {
		blob,
		header: opened.header,
		expectedBinding,
		rotation,
		vectors,
		comparison,
		manifest: {
			createdAt: isoSecondsUTC(),
			encoderVersion,
			encoderSHA256,
			normalizerVersion,
			rotationSeedHash: rotation.seedHash,
			bitDepth,
			dim,
			recordCount: opts.candidates.length,
			sourceSnapshotHash,
			blobByteLength: blob.byteLength,
			blobSHA256: sha256Hex(blob),
			comparison: {
				k: comparison.k,
				queryCount: comparison.queryCount,
				float32TotalBytes: comparison.float32TotalBytes,
				int8: comparison.int8,
				rabitq: comparison.rabitq,
			},
		},
	}
}
