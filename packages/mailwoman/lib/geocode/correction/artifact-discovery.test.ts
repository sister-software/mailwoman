// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalFile, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { describe, expect, it, vi } from "vitest"

import {
	createLazyDiscoveredSpanRetriever,
	discoverCorrectionArtifacts,
	resolveSessionCorrectionArtifacts,
} from "#geocode/correction/artifact-discovery"
import type { LearnedSpanRetriever } from "#geocode/correction/learned-routing"
import { GEOCODE_SESSION_DEFAULTS } from "#geocode/options"

function makeRanker(fixThreshold = 0.95): LearnedCandidateRankerArtifact {
	return {
		version: LEARNED_RANKER_ARTIFACT_VERSION,
		featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
		featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
		model: {
			base: 0,
			lr: 1,
			trees: [{ f: 0, thr: 0.5, lo: { leaf: 0.5 }, hi: { leaf: -0.5 } }],
		},
		calibrator: { xs: [0, 0.5, 1], ys: [0.1, 0.5, 0.9] },
		fixThreshold,
		confirmThreshold: 0.4,
		provenance: {
			trainedAt: "2026-12-23T00:00:00.000Z",
			trainSplitSHA256: "a".repeat(64),
			calibrationSplitSHA256: "b".repeat(64),
			trainQueryCount: 10,
			trainRowCount: 20,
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

describe("correction artifact auto-discovery", () => {
	it("defaults autoDiscoverCorrectionArtifacts, learnedRanker, and neuralSpanRetrieval to true while keeping corruptionHeadRouting false", () => {
		expect(GEOCODE_SESSION_DEFAULTS.autoDiscoverCorrectionArtifacts).toBe(true)
		expect(GEOCODE_SESSION_DEFAULTS.learnedRanker).toBe(true)
		expect(GEOCODE_SESSION_DEFAULTS.neuralSpanRetrieval).toBe(true)
		expect(GEOCODE_SESSION_DEFAULTS.corruptionHeadRouting).toBe(false)
	})

	it("degrades to deterministic null handles under GEOCODE_SESSION_DEFAULTS when models/ is missing or empty", async () => {
		await using missingRoot = await temporaryDirectory("mw-discover-missing-defaults-")

		const resolvedMissing = await resolveSessionCorrectionArtifacts({
			dataRoot: missingRoot.path,
			autoDiscoverCorrectionArtifacts: GEOCODE_SESSION_DEFAULTS.autoDiscoverCorrectionArtifacts,
			learnedRanker: GEOCODE_SESSION_DEFAULTS.learnedRanker,
			neuralSpanRetrieval: GEOCODE_SESSION_DEFAULTS.neuralSpanRetrieval,
		})

		expect(resolvedMissing.discovered).toEqual({
			rankerPath: null,
			spanEmbedModelPath: null,
			byCountryIndexDir: null,
		})

		expect(resolvedMissing.learnedRankerArtifact).toBeNull()
		expect(resolvedMissing.spanEmbedRetriever).toBeNull()
		await resolvedMissing.release()

		await makeDirectories(missingRoot.path("models"))

		const resolvedEmpty = await resolveSessionCorrectionArtifacts({
			dataRoot: missingRoot.path,
			autoDiscoverCorrectionArtifacts: GEOCODE_SESSION_DEFAULTS.autoDiscoverCorrectionArtifacts,
			learnedRanker: GEOCODE_SESSION_DEFAULTS.learnedRanker,
			neuralSpanRetrieval: GEOCODE_SESSION_DEFAULTS.neuralSpanRetrieval,
		})

		expect(resolvedEmpty.discovered).toEqual({
			rankerPath: null,
			spanEmbedModelPath: null,
			byCountryIndexDir: null,
		})

		expect(resolvedEmpty.learnedRankerArtifact).toBeNull()
		expect(resolvedEmpty.spanEmbedRetriever).toBeNull()
		await resolvedEmpty.release()
	})

	it("discovers all artifacts under <dataRoot>/models/ and prefers correction-ranker-v6.json over v5 and unversioned", async () => {
		await using root = await temporaryDirectory("mw-discover-all-")
		const modelsDir = root.path("models")
		const byCountryDir = modelsDir("span-embed-v1-by-country-v2")

		await makeDirectories(byCountryDir)
		await writeLocalJSONFile(makeRanker(0.97), modelsDir("correction-ranker-v6.json"))
		await writeLocalJSONFile(makeRanker(0.95), modelsDir("correction-ranker-v5.json"))
		await writeLocalJSONFile(makeRanker(0.91), modelsDir("correction-ranker.json"))
		await writeLocalFile("MWN1", modelsDir("span-embed-v1.mwn1"))
		await writeLocalJSONFile({ schemaVersion: 2, entries: {} }, byCountryDir("manifest.json"))

		const found = await discoverCorrectionArtifacts(root.path)

		expect(found.rankerPath?.toString()).toBe(modelsDir("correction-ranker-v6.json").toString())
		expect(found.spanEmbedModelPath?.toString()).toBe(modelsDir("span-embed-v1.mwn1").toString())
		expect(found.byCountryIndexDir?.toString()).toBe(byCountryDir.toString())
	})

	it("falls back from correction-ranker-v6.json to v5, then to correction-ranker.json, and skips missing or partial artifacts without error", async () => {
		await using root = await temporaryDirectory("mw-discover-partial-")
		const modelsDir = root.path("models")

		// Absent models/ directory returns all nulls.
		await expect(discoverCorrectionArtifacts(root.path)).resolves.toEqual({
			rankerPath: null,
			spanEmbedModelPath: null,
			byCountryIndexDir: null,
		})

		// Partial: correction-ranker.json and span-embed-v1.mwn1 exist, but by-country-v2 lacks manifest.json.
		await makeDirectories(modelsDir("span-embed-v1-by-country-v2"))
		await writeLocalJSONFile(makeRanker(0.92), modelsDir("correction-ranker.json"))
		await writeLocalFile("MWN1", modelsDir("span-embed-v1.mwn1"))

		const partial = await discoverCorrectionArtifacts(root.path)

		expect(partial.rankerPath?.toString()).toBe(modelsDir("correction-ranker.json").toString())
		expect(partial.spanEmbedModelPath?.toString()).toBe(modelsDir("span-embed-v1.mwn1").toString())
		expect(partial.byCountryIndexDir).toBeNull()

		// When v6 is absent, correction-ranker-v5.json takes precedence over unversioned correction-ranker.json.
		await writeLocalJSONFile(makeRanker(0.95), modelsDir("correction-ranker-v5.json"))

		const withV5 = await discoverCorrectionArtifacts(root.path)

		expect(withV5.rankerPath?.toString()).toBe(modelsDir("correction-ranker-v5.json").toString())
	})

	it("performs zero discovery when disabled even if valid artifacts exist on disk", async () => {
		await using root = await temporaryDirectory("mw-discover-disabled-")
		const modelsDir = root.path("models")
		const byCountryDir = modelsDir("span-embed-v1-by-country-v2")

		await makeDirectories(byCountryDir)
		await writeLocalJSONFile(makeRanker(), modelsDir("correction-ranker-v5.json"))
		await writeLocalFile("MWN1", modelsDir("span-embed-v1.mwn1"))
		await writeLocalJSONFile({ schemaVersion: 2, entries: {} }, byCountryDir("manifest.json"))

		const resolved = await resolveSessionCorrectionArtifacts({
			dataRoot: root.path,
			autoDiscoverCorrectionArtifacts: false,
			learnedRanker: false,
			neuralSpanRetrieval: false,
		})

		expect(resolved.discovered).toBeNull()
		expect(resolved.learnedRankerArtifact).toBeNull()
		expect(resolved.spanEmbedRetriever).toBeNull()
		await resolved.release()
	})

	it("loads ranker and prepares a lazy span retriever when opted in, honoring explicit overrides", async () => {
		await using root = await temporaryDirectory("mw-discover-opt-in-")
		const modelsDir = root.path("models")
		const byCountryDir = modelsDir("span-embed-v1-by-country-v2")

		await makeDirectories(byCountryDir)
		await writeLocalJSONFile(makeRanker(0.96), modelsDir("correction-ranker-v5.json"))
		await writeLocalFile("not-loaded-until-fallback", modelsDir("span-embed-v1.mwn1"))
		await writeLocalJSONFile({ schemaVersion: 2, entries: {} }, byCountryDir("manifest.json"))

		// Opt-in via autoDiscoverCorrectionArtifacts: ranker loads, retriever stays lazy without reading invalid MWN1.
		const optedIn = await resolveSessionCorrectionArtifacts({
			dataRoot: root.path,
			autoDiscoverCorrectionArtifacts: true,
			learnedRanker: false,
			neuralSpanRetrieval: false,
		})

		expect(optedIn.learnedRankerArtifact?.fixThreshold).toBe(0.96)
		expect(optedIn.spanEmbedRetriever).not.toBeNull()
		await optedIn.release()

		// Lazy wrapper itself reports isLoaded() === false until invoked.
		const lazy = createLazyDiscoveredSpanRetriever({
			modelPath: modelsDir("span-embed-v1.mwn1"),
			byCountryDir,
		})

		expect(lazy.isLoaded()).toBe(false)
		await lazy.release()

		// Explicit overrides take precedence and skip discovery completely.
		const explicitRanker = makeRanker(0.88)

		const explicitRetriever: LearnedSpanRetriever = {
			embedSpan: vi.fn(async () => new Float32Array(4)),
			loadScopeBlob: vi.fn(async () => null),
		}

		const overridden = await resolveSessionCorrectionArtifacts({
			dataRoot: root.path,
			autoDiscoverCorrectionArtifacts: true,
			learnedRanker: true,
			neuralSpanRetrieval: true,
			learnedRankerArtifact: explicitRanker,
			spanEmbedRetriever: explicitRetriever,
		})

		expect(overridden.discovered).toBeNull()
		expect(overridden.learnedRankerArtifact).toBe(explicitRanker)
		expect(overridden.spanEmbedRetriever).toBe(explicitRetriever)
		await overridden.release()
	})

	it("skips a corrupt auto-discovered ranker gracefully without failing session setup", async () => {
		await using root = await temporaryDirectory("mw-discover-corrupt-")
		const modelsDir = root.path("models")

		await makeDirectories(modelsDir)
		await writeLocalFile("{not valid json", modelsDir("correction-ranker-v5.json"))

		const resolved = await resolveSessionCorrectionArtifacts({
			dataRoot: root.path,
			autoDiscoverCorrectionArtifacts: true,
			learnedRanker: true,
			neuralSpanRetrieval: false,
		})

		expect(resolved.discovered?.rankerPath).not.toBeNull()
		expect(resolved.learnedRankerArtifact).toBeNull()
		expect(resolved.spanEmbedRetriever).toBeNull()
		await resolved.release()
	})
})
