// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { hexOf, sha256Bytes } from "@mailwoman/license/crypto/digest"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { env, exports } from "cloudflare:workers"
import { describe, expect, test } from "vitest"

import { readCorrectionRankerFromR2 } from "#correction-ranker"

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes)
			controller.close()
		},
	}).pipeThrough(new CompressionStream("gzip"))

	return new Uint8Array(await new Response(stream).arrayBuffer())
}

function makeSampleRankerArtifact(): LearnedCandidateRankerArtifact {
	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model: {
			base: 0,
			lr: 1,
			trees: [{ leaf: 0.5 }],
		},
		calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
		fixThreshold: 0.8,
		confirmThreshold: 0.4,
		allowedScripts: ["Latin"],
		provenance: {
			trainedAt: "2026-12-26T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 20,
			trainRowCount: 60,
			calibrationQueryCount: 10,
			retrieverVersion: "span-embed-v1",
			quantizationMode: "rbq1-8bit",
			zeroODbLAttested: true,
			excludedSources: ["openstreetmap"],
			calibrationECE: 0.01,
			calibrationBrier: 0.01,
			lockedPrecisionAtFixThreshold: 0.99,
			targetFixPrecision: 0.98,
		},
	}
}

describe("readCorrectionRankerFromR2 and GazetteerWorker.readCorrectionRanker", () => {
	test("reads plain and gzipped artifacts, resolves fallback locale/version, and verifies exact SHA-256", async () => {
		const artifact = makeSampleRankerArtifact()
		const payloadBytes = new TextEncoder().encode(stringifyJSON(artifact))
		const expectedSHA256 = hexOf(await sha256Bytes(payloadBytes))
		const key = "mailwoman/en-us/v13.1.0/correction-ranker.json"

		await env.PUBLIC_BUCKET.put(key, await gzipBytes(payloadBytes))

		const direct = await readCorrectionRankerFromR2(env.PUBLIC_BUCKET, {
			locale: "en-us",
			version: "13.1.0",
			expectedSHA256,
		})

		expect(direct).not.toBeNull()
		expect(direct?.key).toBe(key)
		expect(direct?.sha256).toBe(expectedSHA256)
		expect(direct?.byteLength).toBe(payloadBytes.byteLength)
		expect(direct?.artifact.fixThreshold).toBe(0.8)

		// Fallback from global locale to en-us resolves over the WorkerEntrypoint RPC.
		const viaRPC = await exports.default.readCorrectionRanker({
			locale: "global",
			version: "v13.1.0",
		})

		expect(viaRPC).not.toBeNull()
		expect(viaRPC?.key).toBe(key)
		expect(viaRPC?.sha256).toBe(expectedSHA256)
		expect(viaRPC?.artifact.allowedScripts).toEqual(["Latin"])

		// Missing release returns null without throwing.
		await expect(
			exports.default.readCorrectionRanker({
				locale: "en-us",
				version: "v99.0.0",
			})
		).resolves.toBeNull()
	})

	test("rejects SHA-256 mismatches and invalid ranker schemas", async () => {
		const artifact = makeSampleRankerArtifact()
		const payloadBytes = new TextEncoder().encode(stringifyJSON(artifact))
		const validKey = "mailwoman/en-us/v13.2.0/correction-ranker.json"

		await env.PUBLIC_BUCKET.put(validKey, payloadBytes)

		await expect(
			readCorrectionRankerFromR2(env.PUBLIC_BUCKET, {
				locale: "en-us",
				version: "v13.2.0",
				expectedSHA256: "0".repeat(64),
			})
		).rejects.toThrow(/SHA-256 mismatch/u)

		const invalidKey = "mailwoman/en-us/v13.3.0/correction-ranker.json"

		await env.PUBLIC_BUCKET.put(invalidKey, stringifyJSON({ version: 999 }))

		await expect(
			readCorrectionRankerFromR2(env.PUBLIC_BUCKET, {
				locale: "en-us",
				version: "v13.3.0",
			})
		).rejects.toThrow(/Unsupported learned ranker artifact version/u)
	})
})
