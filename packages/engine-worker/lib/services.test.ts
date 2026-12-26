// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { describe, expect, test, vi } from "vitest"

import { createCorrectionRankerLoader } from "#services"

function emptyCache() {
	return { entries: new Map() }
}

function makeRankerArtifact(): LearnedCandidateRankerArtifact {
	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model: { base: 0, lr: 1, trees: [{ leaf: 0.5 }] },
		calibrator: { xs: [0, 1], ys: [0, 0.99] },
		fixThreshold: 0.8,
		confirmThreshold: 0.4,
		allowedScripts: ["Latin"],
		provenance: {
			trainedAt: "2026-12-26T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 10,
			trainRowCount: 30,
			calibrationQueryCount: 5,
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

describe("createCorrectionRankerLoader", () => {
	test("caches validated artifacts in the pure-data isolate cache across requests", async () => {
		const artifact = makeRankerArtifact()
		const cache = emptyCache()

		const read = vi.fn(async () => ({
			artifact,
			sha256: "c".repeat(64),
			byteLength: 1024,
			key: "mailwoman/en-us/v13.1.0/correction-ranker.json",
		}))

		const firstRequestLoader = createCorrectionRankerLoader({ read }, { cache, fallbackVersion: "v13.1.0" })
		const loaded1 = await firstRequestLoader({ locale: "en-us", version: "v13.1.0" })

		expect(loaded1).toEqual(artifact)
		expect(read).toHaveBeenCalledTimes(1)

		// Second request reuses the pure-data isolate cache with 0 RPC calls.
		const secondRequestLoader = createCorrectionRankerLoader({ read }, { cache, fallbackVersion: "v13.1.0" })
		const loaded2 = await secondRequestLoader({ locale: "en-us", version: "v13.1.0" })

		expect(loaded2).toBe(loaded1)
		expect(read).toHaveBeenCalledTimes(1)
	})

	test("forgets failed loads and retries cleanly on the next request", async () => {
		const artifact = makeRankerArtifact()
		const cache = emptyCache()
		let attempts = 0

		const read = vi.fn(async () => {
			attempts += 1

			if (attempts === 1) {
				throw new Error("transient RPC outage")
			}

			return {
				artifact,
				sha256: "d".repeat(64),
				byteLength: 1024,
				key: "mailwoman/en-us/v13.1.0/correction-ranker.json",
			}
		})

		const loader = createCorrectionRankerLoader({ read }, { cache, fallbackVersion: "v13.1.0" })

		await expect(loader({ locale: "en-us", version: "v13.1.0" })).rejects.toThrow("transient RPC outage")
		expect(cache.entries.size).toBe(0)

		const recovered = await loader({ locale: "en-us", version: "v13.1.0" })

		expect(recovered).toEqual(artifact)
		expect(read).toHaveBeenCalledTimes(2)
	})

	test("returns null on absent artifacts without poisoning the cache and rejects SHA-256 mismatches", async () => {
		const artifact = makeRankerArtifact()
		const cache = emptyCache()

		const absentRead = vi.fn(async () => null)
		const absentLoader = createCorrectionRankerLoader({ read: absentRead }, { cache, fallbackVersion: "v13.1.0" })

		await expect(absentLoader({ locale: "en-us", version: "v13.1.0" })).resolves.toBeNull()
		expect(cache.entries.size).toBe(0)

		const mismatchedRead = vi.fn(async () => ({
			artifact,
			sha256: "e".repeat(64),
			byteLength: 1024,
			key: "mailwoman/en-us/v13.1.0/correction-ranker.json",
		}))

		const strictLoader = createCorrectionRankerLoader({ read: mismatchedRead }, { cache, fallbackVersion: "v13.1.0" })

		await expect(strictLoader({ locale: "en-us", version: "v13.1.0", expectedSHA256: "f".repeat(64) })).rejects.toThrow(
			/SHA-256 mismatch/u
		)

		expect(cache.entries.size).toBe(0)
	})
})
