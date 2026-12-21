// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic `float32`, symmetric `int8`, and packed RaBitQ comparison helper.
 *
 * Measures Recall@1, Recall@K, top-1 flips, lost candidates, and byte footprint.
 * Evaluates all modes over identical record IDs and imports no `node:` modules.
 */

import { buildRaBitQIndex, openRaBitQIndex, type RaBitQSearchHit } from "#rabitq/codec"
import type { RaBitQBitDepth, RaBitQExpectedBinding } from "#rabitq/format"
import type { RaBitQRotation } from "#rabitq/rotation"

const MIN_NORM_SQ = 1e-24
const MIN_SCALE_EPS = 1e-12
const INT8_MIN = -127
const INT8_MAX = 127

/**
 * Input dataset and settings for {@link compareRaBitQQuantization}.
 *
 * @public
 */
export interface RaBitQComparisonOpts {
	readonly recordIDs: ArrayLike<number>
	readonly vectors: ReadonlyArray<ArrayLike<number>>
	readonly queries: ReadonlyArray<ArrayLike<number>>
	readonly k: number
	readonly bitDepths: readonly RaBitQBitDepth[]
	readonly rotation: RaBitQRotation
	readonly encoderVersion: string
	readonly normalizerVersion: string
	readonly sourceSnapshotHash: string
}

/**
 * Accuracy and footprint metrics for one quantized representation measured against exact `float32`.
 *
 * @public
 */
export interface RaBitQModeMetrics {
	readonly recallAt1: number
	readonly recallAtK: number
	readonly top1FlipCount: number
	readonly lostCandidateCount: number
	readonly totalIndexBytes: number
	readonly bytesPerRecord: number
	readonly compressionRatioVsFloat32: number
}

/**
 * Per-bit-depth metrics for a packed `RBQ1` RaBitQ index.
 *
 * @public
 */
export interface RaBitQBitDepthMetrics extends RaBitQModeMetrics {
	readonly bitDepth: RaBitQBitDepth
}

/**
 * Full comparison report across exact `float32`, symmetric `int8`, and packed `RBQ1` RaBitQ modes.
 *
 * @public
 */
export interface RaBitQComparisonReport {
	readonly dim: number
	readonly recordCount: number
	readonly queryCount: number
	readonly k: number
	readonly float32TotalBytes: number
	readonly float32TopK: readonly (readonly RaBitQSearchHit[])[]
	readonly int8: RaBitQModeMetrics
	readonly rabitq: readonly RaBitQBitDepthMetrics[]
}

function normalizeRows(vectors: ReadonlyArray<ArrayLike<number>>, dim: number): Float32Array {
	const out = new Float32Array(vectors.length * dim)

	for (let i = 0; i < vectors.length; i++) {
		const v = vectors[i]!
		let normSq = 0

		for (let j = 0; j < dim; j++) {
			const val = v[j]!

			normSq += val * val
		}

		if (normSq <= MIN_NORM_SQ) continue

		const inv = 1 / Math.sqrt(normSq)
		const base = i * dim

		for (let j = 0; j < dim; j++) {
			out[base + j] = v[j]! * inv
		}
	}

	return out
}

function topKByScore(
	recordIDs: ArrayLike<number>,
	recordCount: number,
	k: number,
	scoreAt: (index: number) => number
): RaBitQSearchHit[] {
	if (recordCount === 0 || k <= 0) return []

	const limit = Math.min(Math.floor(k), recordCount)
	const topScores = new Float64Array(limit)
	const topIndices = new Int32Array(limit)
	let filled = 0

	for (let i = 0; i < recordCount; i++) {
		const score = scoreAt(i)

		if (filled < limit) {
			let pos = filled

			while (pos > 0 && score > topScores[pos - 1]!) {
				topScores[pos] = topScores[pos - 1]!
				topIndices[pos] = topIndices[pos - 1]!

				pos--
			}

			topScores[pos] = score
			topIndices[pos] = i

			filled++
		} else if (score > topScores[limit - 1]!) {
			let pos = limit - 1

			while (pos > 0 && score > topScores[pos - 1]!) {
				topScores[pos] = topScores[pos - 1]!
				topIndices[pos] = topIndices[pos - 1]!

				pos--
			}

			topScores[pos] = score
			topIndices[pos] = i
		}
	}

	const hits: RaBitQSearchHit[] = new Array(filled)

	for (let i = 0; i < filled; i++) {
		const idx = topIndices[i]!

		hits[i] = { recordID: recordIDs[idx]!, score: topScores[i]!, index: idx }
	}

	return hits
}

function summarizeAgainstFloat32(
	referenceTopK: readonly (readonly RaBitQSearchHit[])[],
	candidateTopK: readonly (readonly RaBitQSearchHit[])[],
	recordCount: number,
	float32TotalBytes: number,
	totalIndexBytes: number
): RaBitQModeMetrics {
	const queryCount = referenceTopK.length
	let top1Hits = 0
	let top1Flips = 0
	let recalledTotal = 0
	let expectedTotal = 0

	for (let q = 0; q < queryCount; q++) {
		const ref = referenceTopK[q]!
		const cand = candidateTopK[q]!

		if (ref.length && cand.length) {
			if (ref[0]!.recordID === cand[0]!.recordID) {
				top1Hits++
			} else {
				top1Flips++
			}
		}

		const candSet = new Set(cand.map((hit) => hit.recordID))

		for (const hit of ref) {
			expectedTotal++

			if (candSet.has(hit.recordID)) {
				recalledTotal++
			}
		}
	}

	const recallAt1 = queryCount > 0 ? top1Hits / queryCount : 1
	const recallAtK = expectedTotal > 0 ? recalledTotal / expectedTotal : 1
	const lostCandidateCount = expectedTotal - recalledTotal
	const bytesPerRecord = recordCount > 0 ? totalIndexBytes / recordCount : 0
	const compressionRatioVsFloat32 = totalIndexBytes > 0 ? float32TotalBytes / totalIndexBytes : 1

	return {
		recallAt1,
		recallAtK,
		top1FlipCount: top1Flips,
		lostCandidateCount,
		totalIndexBytes,
		bytesPerRecord,
		compressionRatioVsFloat32,
	}
}

/**
 * Evaluates exact `float32`, symmetric `int8`, and packed `RBQ1` RaBitQ search on identical IDs.
 *
 * @public
 */
export function compareRaBitQQuantization(opts: RaBitQComparisonOpts): RaBitQComparisonReport {
	const { recordIDs, vectors, queries, k, bitDepths, rotation } = opts
	const dim = rotation.dim
	const recordCount = recordIDs.length
	const queryCount = queries.length
	const effectiveK = Math.min(Math.max(1, Math.floor(k)), recordCount)

	const normDB = normalizeRows(vectors, dim)
	const normQueries = normalizeRows(queries, dim)

	// 1. Exact float32 cosine search.
	const float32TopK: RaBitQSearchHit[][] = new Array(queryCount)

	for (let q = 0; q < queryCount; q++) {
		const qBase = q * dim

		float32TopK[q] = topKByScore(recordIDs, recordCount, effectiveK, (i) => {
			const dBase = i * dim
			let dot = 0

			for (let j = 0; j < dim; j++) {
				dot += normQueries[qBase + j]! * normDB[dBase + j]!
			}

			return dot
		})
	}

	const float32TotalBytes = recordCount * (dim * 4 + 4)

	// 2. Symmetric per-vector int8 quantization (`[-127, 127]`, 4-byte scale + 4-byte record ID).
	const int8Codes = new Int8Array(recordCount * dim)
	const int8Scales = new Float32Array(recordCount)

	for (let i = 0; i < recordCount; i++) {
		const base = i * dim
		let maxAbs = 0

		for (let j = 0; j < dim; j++) {
			const a = Math.abs(normDB[base + j]!)

			if (a > maxAbs) {
				maxAbs = a
			}
		}

		const scale = maxAbs > MIN_SCALE_EPS ? maxAbs / INT8_MAX : 0

		int8Scales[i] = scale

		if (scale > 0) {
			const invScale = 1 / scale

			for (let j = 0; j < dim; j++) {
				const qVal = Math.round(normDB[base + j]! * invScale)

				int8Codes[base + j] = Math.max(INT8_MIN, Math.min(INT8_MAX, qVal))
			}
		}
	}

	const int8TopK: RaBitQSearchHit[][] = new Array(queryCount)

	for (let q = 0; q < queryCount; q++) {
		const qBase = q * dim

		int8TopK[q] = topKByScore(recordIDs, recordCount, effectiveK, (i) => {
			const dBase = i * dim
			let dot = 0

			for (let j = 0; j < dim; j++) {
				dot += normQueries[qBase + j]! * int8Codes[dBase + j]!
			}

			return dot * int8Scales[i]!
		})
	}

	const int8TotalBytes = recordCount * (dim + 8)
	const int8Metrics = summarizeAgainstFloat32(float32TopK, int8TopK, recordCount, float32TotalBytes, int8TotalBytes)

	// 3. Packed RBQ1 RaBitQ for every requested bit depth.
	const rabitqMetrics: RaBitQBitDepthMetrics[] = []

	for (const bitDepth of bitDepths) {
		const blob = buildRaBitQIndex({
			recordIDs,
			vectors,
			rotation,
			bitDepth,
			encoderVersion: opts.encoderVersion,
			normalizerVersion: opts.normalizerVersion,
			sourceSnapshotHash: opts.sourceSnapshotHash,
		})

		const expected: RaBitQExpectedBinding = {
			encoderVersion: opts.encoderVersion,
			normalizerVersion: opts.normalizerVersion,
			rotationSeedHash: rotation.seedHash,
			bitDepth,
			sourceSnapshotHash: opts.sourceSnapshotHash,
			dim,
		}

		const index = openRaBitQIndex(blob, expected, rotation)
		const modeTopK = queries.map((query) => index.search(query, effectiveK))
		const summary = summarizeAgainstFloat32(float32TopK, modeTopK, recordCount, float32TotalBytes, blob.byteLength)

		rabitqMetrics.push({ bitDepth, ...summary })
	}

	return {
		dim,
		recordCount,
		queryCount,
		k: effectiveK,
		float32TotalBytes,
		float32TopK,
		int8: int8Metrics,
		rabitq: rabitqMetrics,
	}
}
