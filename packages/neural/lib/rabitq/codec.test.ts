// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { SeededRandom } from "@mailwoman/core/math/random"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { build } from "esbuild"
import { describe, expect, test } from "vitest"

import {
	buildRaBitQIndex,
	compareRaBitQQuantization,
	computeRotationMatrixHash,
	createRaBitQRotation,
	openRaBitQIndex,
	RABITQ_FORMAT_VERSION,
	RABITQ_MAGIC,
	RaBitQFormatError,
	RaBitQHeaderMismatchError,
	readRaBitQHeader,
	rotateVector,
	type RaBitQExpectedBinding,
} from "#rabitq"

const BASE_BINDING = {
	encoderVersion: "span-embed-v1.0.0",
	normalizerVersion: "mtf-norm-v1",
	sourceSnapshotHash: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
} as const

function generateClusteredVectors(
	recordCount: number,
	queryCount: number,
	dim: number,
	seed: number
): {
	recordIDs: Uint32Array
	vectors: Float32Array[]
	queries: Float32Array[]
} {
	const rng = new SeededRandom(seed)
	const clusterCount = 32
	const centers: Float32Array[] = []

	for (let c = 0; c < clusterCount; c++) {
		const center = new Float32Array(dim)

		for (let j = 0; j < dim; j++) {
			center[j] = rng.random() * 2 - 1
		}

		centers.push(center)
	}

	const recordIDs = new Uint32Array(recordCount)
	const vectors: Float32Array[] = []

	for (let i = 0; i < recordCount; i++) {
		recordIDs[i] = 10_000 + i * 7
		const center = centers[i % clusterCount]!
		const vec = new Float32Array(dim)

		for (let j = 0; j < dim; j++) {
			vec[j] = center[j]! + (rng.random() * 2 - 1) * 0.18
		}

		vectors.push(vec)
	}

	// Build queries as slightly perturbed versions of distinct database records so nearest neighbors are well-defined.
	const queries: Float32Array[] = []

	for (let q = 0; q < queryCount; q++) {
		const target = vectors[(q * 5) % recordCount]!
		const query = new Float32Array(dim)

		for (let j = 0; j < dim; j++) {
			query[j] = target[j]! + (rng.random() * 2 - 1) * 0.08
		}

		queries.push(query)
	}

	return { recordIDs, vectors, queries }
}

describe("Extended RaBitQ version-bound codec and search", () => {
	test("createRaBitQRotation produces an exact orthogonal matrix and deterministic SHA-256 digest", async () => {
		const rotA = await createRaBitQRotation(32, "mailwoman-rabitq-v1")
		const rotB = await createRaBitQRotation(32, "mailwoman-rabitq-v1")
		const rotOther = await createRaBitQRotation(32, "mailwoman-rabitq-v2")

		expect(rotA.seedHash).toMatch(/^[0-9a-f]{64}$/u)
		expect(rotA.seedHash).toBe(rotB.seedHash)
		expect(rotA.seedHash).not.toBe(rotOther.seedHash)
		expect(await computeRotationMatrixHash(32, rotA.matrix)).toBe(rotA.seedHash)

		// Verify P * P^T = I within float32 tolerance.
		for (let r = 0; r < 32; r++) {
			for (let c = 0; c < 32; c++) {
				let dot = 0

				for (let k = 0; k < 32; k++) {
					dot += rotA.matrix[r * 32 + k]! * rotA.matrix[c * 32 + k]!
				}

				const expected = r === c ? 1 : 0

				expect(Math.abs(dot - expected)).toBeLessThan(1e-5)
			}
		}

		// Rotation preserves Euclidean norm.
		const sample = Float32Array.from({ length: 32 }, (_, i) => (i - 15.5) * 0.1)
		const rotated = rotateVector(rotA, sample)
		const normBefore = Math.hypot(...sample)
		const normAfter = Math.hypot(...rotated)

		expect(Math.abs(normBefore - normAfter)).toBeLessThan(1e-5)
	})

	test("encodes and validates version-bound RBQ1 header and rejects every mismatch with RaBitQHeaderMismatchError", async () => {
		const rotation = await createRaBitQRotation(64, "rabitq-header-test")
		const otherRotation = await createRaBitQRotation(64, "rabitq-header-other")
		const { recordIDs, vectors } = generateClusteredVectors(24, 4, 64, 99)

		const blob = buildRaBitQIndex({
			recordIDs,
			vectors,
			rotation,
			bitDepth: 2,
			...BASE_BINDING,
		})

		expect(blob.byteLength % 16).toBe(0)

		const header = readRaBitQHeader(blob)

		expect(header.magic).toBe(RABITQ_MAGIC)
		expect(header.formatVersion).toBe(RABITQ_FORMAT_VERSION)
		expect(header.encoderVersion).toBe(BASE_BINDING.encoderVersion)
		expect(header.normalizerVersion).toBe(BASE_BINDING.normalizerVersion)
		expect(header.rotationSeedHash).toBe(rotation.seedHash)
		expect(header.bitDepth).toBe(2)
		expect(header.dim).toBe(64)
		expect(header.recordCount).toBe(24)
		expect(header.sourceSnapshotHash).toBe(BASE_BINDING.sourceSnapshotHash)

		const expected: RaBitQExpectedBinding = {
			...BASE_BINDING,
			rotationSeedHash: rotation.seedHash,
			bitDepth: 2,
			dim: 64,
		}

		const opened = openRaBitQIndex(blob, expected, rotation)

		expect(opened.header).toEqual(header)

		const mismatchCases: ReadonlyArray<{
			label: string
			binding: RaBitQExpectedBinding
			rot: typeof rotation
			field: string
		}> = [
			{
				label: "encoderVersion",
				binding: { ...expected, encoderVersion: "span-embed-v2.0.0" },
				rot: rotation,
				field: "encoderVersion",
			},
			{
				label: "normalizerVersion",
				binding: { ...expected, normalizerVersion: "mtf-norm-v2" },
				rot: rotation,
				field: "normalizerVersion",
			},
			{
				label: "rotationSeedHash in expected binding",
				binding: { ...expected, rotationSeedHash: otherRotation.seedHash },
				rot: rotation,
				field: "rotationSeedHash",
			},
			{
				label: "rotationSeedHash on mismatched rotation instance",
				binding: expected,
				rot: otherRotation,
				field: "rotationSeedHash",
			},
			{
				label: "bitDepth",
				binding: { ...expected, bitDepth: 4 },
				rot: rotation,
				field: "bitDepth",
			},
			{
				label: "sourceSnapshotHash",
				binding: { ...expected, sourceSnapshotHash: "sha256:ffffffffffffffff" },
				rot: rotation,
				field: "sourceSnapshotHash",
			},
			{
				label: "dim",
				binding: { ...expected, dim: 128 },
				rot: rotation,
				field: "dim",
			},
		]

		for (const testCase of mismatchCases) {
			try {
				openRaBitQIndex(blob, testCase.binding, testCase.rot)
				expect.unreachable(`expected RaBitQHeaderMismatchError for ${testCase.label}`)
			} catch (error) {
				expect(error).toBeInstanceOf(RaBitQHeaderMismatchError)
				const mismatchError = error as RaBitQHeaderMismatchError

				expect(mismatchError.mismatches.some((m) => m.field === testCase.field)).toBe(true)
			}
		}

		// Truncated payload throws RaBitQFormatError.
		expect(() => openRaBitQIndex(blob.subarray(0, blob.byteLength - 32), expected, rotation)).toThrow(RaBitQFormatError)

		// Corrupt magic throws RaBitQFormatError.
		const badMagic = blob.slice()
		badMagic[0] = 0x58
		expect(() => readRaBitQHeader(badMagic)).toThrow(RaBitQFormatError)
	})

	test("compares float32 vs int8 vs 1/2/4-bit packed RaBitQ on identical index IDs", async () => {
		const dim = 128
		const rotation = await createRaBitQRotation(dim, "rabitq-recall-bench-v1")
		const { recordIDs, vectors, queries } = generateClusteredVectors(256, 32, dim, 2026)

		const report = compareRaBitQQuantization({
			recordIDs,
			vectors,
			queries,
			k: 8,
			bitDepths: [1, 2, 4],
			rotation,
			...BASE_BINDING,
		})

		expect(report.dim).toBe(dim)
		expect(report.recordCount).toBe(256)
		expect(report.queryCount).toBe(32)
		expect(report.k).toBe(8)
		expect(report.int8.recallAt1).toBeGreaterThanOrEqual(0.95)
		expect(report.int8.recallAtK).toBeGreaterThanOrEqual(0.95)

		const [b1, b2, b4] = report.rabitq

		expect(b1!.bitDepth).toBe(1)
		expect(b2!.bitDepth).toBe(2)
		expect(b4!.bitDepth).toBe(4)

		// Recall@8 increases with bit depth and 4-bit RaBitQ closely matches float32.
		expect(b1!.recallAtK).toBeGreaterThanOrEqual(0.9)
		expect(b2!.recallAtK).toBeGreaterThanOrEqual(0.95)
		expect(b4!.recallAtK).toBeGreaterThanOrEqual(0.98)
		expect(b4!.recallAt1).toBeGreaterThanOrEqual(0.95)
		expect(b4!.recallAtK).toBeGreaterThanOrEqual(b1!.recallAtK)

		// 1-bit RaBitQ achieves >12x compression against float32 on 128-d vectors.
		expect(b1!.compressionRatioVsFloat32).toBeGreaterThan(12)
		expect(b1!.totalIndexBytes).toBeLessThan(b2!.totalIndexBytes)
		expect(b2!.totalIndexBytes).toBeLessThan(b4!.totalIndexBytes)
		expect(b4!.totalIndexBytes).toBeLessThan(report.int8.totalIndexBytes)
	})

	test("encodes and searches RBQ1 bitDepth: 8 (int8) with >= 99% top-1 retention and full header-mismatch rejection", async () => {
		const dim = 128
		const rotation = await createRaBitQRotation(dim, "rabitq-int8-v1")
		const otherRotation = await createRaBitQRotation(dim, "rabitq-int8-other")
		const { recordIDs, vectors, queries } = generateClusteredVectors(256, 64, dim, 4079)

		const blob = buildRaBitQIndex({
			recordIDs,
			vectors,
			rotation,
			bitDepth: 8,
			...BASE_BINDING,
		})

		expect(blob.byteLength % 16).toBe(0)

		const header = readRaBitQHeader(blob)

		expect(header.magic).toBe(RABITQ_MAGIC)
		expect(header.formatVersion).toBe(RABITQ_FORMAT_VERSION)
		expect(header.bitDepth).toBe(8)
		expect(header.dim).toBe(dim)
		expect(header.recordCount).toBe(256)
		expect(header.rotationSeedHash).toBe(rotation.seedHash)

		const expected: RaBitQExpectedBinding = {
			...BASE_BINDING,
			rotationSeedHash: rotation.seedHash,
			bitDepth: 8,
			dim,
		}

		const opened = openRaBitQIndex(blob, expected, rotation)
		const topHits = opened.search(queries[0]!, 5)

		expect(topHits).toHaveLength(5)
		expect(topHits[0]!.score).toBeGreaterThanOrEqual(topHits[1]!.score)

		// Reject every mismatched header binding field and truncated payloads.
		expect(() => openRaBitQIndex(blob, { ...expected, encoderVersion: "span-embed-v2" }, rotation)).toThrow(
			RaBitQHeaderMismatchError
		)

		expect(() => openRaBitQIndex(blob, { ...expected, normalizerVersion: "norm-v2" }, rotation)).toThrow(
			RaBitQHeaderMismatchError
		)

		expect(() => openRaBitQIndex(blob, { ...expected, bitDepth: 4 }, rotation)).toThrow(RaBitQHeaderMismatchError)
		expect(() => openRaBitQIndex(blob, expected, otherRotation)).toThrow(RaBitQHeaderMismatchError)

		expect(() => openRaBitQIndex(blob, { ...expected, sourceSnapshotHash: "sha256:bad" }, rotation)).toThrow(
			RaBitQHeaderMismatchError
		)

		expect(() => openRaBitQIndex(blob.subarray(0, blob.byteLength - 64), expected, rotation)).toThrow(RaBitQFormatError)

		// Compare RBQ1 bitDepth: 8 against exact float32 on identical index IDs.
		const report = compareRaBitQQuantization({
			recordIDs,
			vectors,
			queries,
			k: 8,
			bitDepths: [2, 4, 8],
			rotation,
			...BASE_BINDING,
		})

		const b8 = report.rabitq.find((entry) => entry.bitDepth === 8)!

		expect(b8.recallAt1).toBeGreaterThanOrEqual(0.99)
		expect(b8.recallAtK).toBeGreaterThanOrEqual(0.99)
		expect(b8.bytesPerRecord).toBeCloseTo(dim + 8, -1)
	})

	test("workerd bundle of @mailwoman/neural/rabitq contains zero node builtins", async () => {
		const result = await build({
			stdin: {
				contents: 'export * from "./packages/neural/lib/rabitq.ts"',
				resolveDir: repoRootPath().toString(),
				sourcefile: "rabitq-workerd-probe.ts",
				loader: "ts",
			},
			bundle: true,
			format: "esm",
			platform: "neutral",
			conditions: ["workerd", "worker", "browser"],
			write: false,
			logLevel: "silent",
		})

		const code = result.outputFiles[0]!.text

		expect(code).toContain("RBQ1")
		expect(code).not.toContain("node:fs")
		expect(code).not.toContain("node:crypto")
	})
})
