// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { gzip } from "@mailwoman/platform-node/fs/compression"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalFile, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import type { CountryRBQ1DirectoryManifest } from "mailwoman/geocode/correction/learned-routing/scoped-index"
import { describe, expect, it, vi } from "vitest"

import { planCorrectionArtifactUploads, publishCorrectionArtifacts } from "#tools/publish/correction-artifacts"
import { IMMUTABLE_CACHE_CONTROL, MUTABLE_CACHE_CONTROL } from "#tools/publish/public-bucket"

function makeValidRanker(): LearnedCandidateRankerArtifact {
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
		fixThreshold: 0.95,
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

async function stageFixtureSet(root: Awaited<ReturnType<typeof temporaryDirectory>>) {
	const modelBytes = Buffer.from("MWN1-test-span-embed-v1-bytes")
	const modelSHA = sha256Hex(modelBytes)
	const modelPath = root.path("span-embed-v1.mwn1")

	await writeLocalFile(modelBytes, modelPath)

	const byCountryDir = root.path("span-embed-v1-by-country-v2")

	await makeDirectories(byCountryDir)

	const frBlob = Buffer.from("RBQ1-fr-payload")
	const frSidecar = Buffer.from("RBM1-fr-sidecar")
	const usBlob = Buffer.from("RBQ1-us-payload-longer")
	const usSidecar = Buffer.from("RBM1-us-sidecar-longer")
	const zaBlob = Buffer.from("RBQ1-za-payload")
	const zaSidecar = Buffer.from("RBM1-za-sidecar")

	await writeLocalFile(frBlob, byCountryDir("fr.rbq1"))
	await writeLocalFile(frSidecar, byCountryDir("fr.meta.rbm1"))
	await writeLocalFile(usBlob, byCountryDir("us.rbq1"))
	await writeLocalFile(usSidecar, byCountryDir("us.meta.rbm1"))
	await writeLocalFile(zaBlob, byCountryDir("za.rbq1"))
	await writeLocalFile(zaSidecar, byCountryDir("za.meta.rbm1"))

	const rotationSeedHash = "c".repeat(64)
	const sourceSnapshotHash = "d".repeat(64)

	const manifest: CountryRBQ1DirectoryManifest = {
		schemaVersion: 2,
		identityMode: "dense-ordinal-v1",
		createdAt: "2026-12-23T00:00:00.000Z",
		encoderVersion: "span-embed-v1",
		encoderSHA256: modelSHA,
		normalizerVersion: "norm-v1",
		bitDepth: 8,
		dim: 16,
		maxRecordsPerCountry: 1000,
		totalCountries: 3,
		totalRecords: 3,
		maxBlobBytes: usBlob.byteLength,
		totalBlobBytes: frBlob.byteLength + usBlob.byteLength + zaBlob.byteLength,
		maxSidecarBytes: usSidecar.byteLength,
		totalSidecarBytes: frSidecar.byteLength + usSidecar.byteLength + zaSidecar.byteLength,
		zeroODbLVerified: true,
		entries: {
			FR: {
				country: "FR",
				file: "fr.rbq1",
				sidecarFile: "fr.meta.rbm1",
				sidecarByteLength: frSidecar.byteLength,
				sidecarSHA256: sha256Hex(frSidecar),
				recordCount: 1,
				blobByteLength: frBlob.byteLength,
				blobSHA256: sha256Hex(frBlob),
				bitDepth: 8,
				dim: 16,
				encoderVersion: "span-embed-v1",
				normalizerVersion: "norm-v1",
				rotationSeed: "seed-v1",
				rotationSeedHash,
				sourceSnapshotHash,
			},
			US: {
				country: "US",
				file: "us.rbq1",
				sidecarFile: "us.meta.rbm1",
				sidecarByteLength: usSidecar.byteLength,
				sidecarSHA256: sha256Hex(usSidecar),
				recordCount: 1,
				blobByteLength: usBlob.byteLength,
				blobSHA256: sha256Hex(usBlob),
				bitDepth: 8,
				dim: 16,
				encoderVersion: "span-embed-v1",
				normalizerVersion: "norm-v1",
				rotationSeed: "seed-v1",
				rotationSeedHash,
				sourceSnapshotHash,
			},
			ZA: {
				country: "ZA",
				file: "za.rbq1",
				sidecarFile: "za.meta.rbm1",
				sidecarByteLength: zaSidecar.byteLength,
				sidecarSHA256: sha256Hex(zaSidecar),
				recordCount: 1,
				blobByteLength: zaBlob.byteLength,
				blobSHA256: sha256Hex(zaBlob),
				bitDepth: 8,
				dim: 16,
				encoderVersion: "span-embed-v1",
				normalizerVersion: "norm-v1",
				rotationSeed: "seed-v1",
				rotationSeedHash,
				sourceSnapshotHash,
			},
		},
	}

	await writeLocalJSONFile(manifest, byCountryDir("manifest.json"))

	const rankerPath = root.path("correction-ranker-v5.json")

	await writeLocalJSONFile(makeValidRanker(), rankerPath)

	return { modelPath, modelSHA, byCountryDir, rankerPath }
}

describe("planCorrectionArtifactUploads and publishCorrectionArtifacts", () => {
	it("plans verified keys, gzip encodings, cache headers, and manifest-last ordering in dry-run mode", async () => {
		await using dir = await temporaryDirectory("mw-corr-publish-")
		const { modelPath, modelSHA, byCountryDir, rankerPath } = await stageFixtureSet(dir)

		const upload = vi.fn()
		const lines: string[] = []

		const result = await publishCorrectionArtifacts({
			spanEmbedModelPath: modelPath,
			expectedSpanEmbedSHA256: modelSHA,
			byCountryDir,
			rankerPath,
			locale: "en-US",
			version: "v13.1.0",
			dryRun: true,
			env: {},
			upload,
			onObject: (line) => lines.push(line),
		})

		expect(upload).not.toHaveBeenCalled()
		expect(result.objects).toBe(9)
		expect(lines).toHaveLength(9)
		expect(lines[0]).toContain("[dry-run] mailwoman/span-embed/v1/span-embed-v1.mwn1")

		// Even though `us` and `za` sort lexicographically after `manifest.json`, manifest.json is strictly last.
		expect(result.uploads.map((item) => item.key)).toEqual([
			"mailwoman/span-embed/v1/span-embed-v1.mwn1",
			"mailwoman/en-us/v13.1.0/correction-ranker.json",
			"mailwoman/span-embed/v1/by-country-v2/fr.rbq1",
			"mailwoman/span-embed/v1/by-country-v2/fr.meta.rbm1",
			"mailwoman/span-embed/v1/by-country-v2/us.rbq1",
			"mailwoman/span-embed/v1/by-country-v2/us.meta.rbm1",
			"mailwoman/span-embed/v1/by-country-v2/za.rbq1",
			"mailwoman/span-embed/v1/by-country-v2/za.meta.rbm1",
			"mailwoman/span-embed/v1/by-country-v2/manifest.json",
		])

		expect(
			result.uploads.map(({ kind, contentType, contentEncoding, cacheControl }) => ({
				kind,
				contentType,
				contentEncoding,
				cacheControl,
			}))
		).toEqual([
			{
				kind: "span-embed-model",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "correction-ranker",
				contentType: "application/json",
				contentEncoding: null,
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "rbq1-blob",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "rbm1-sidecar",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "rbq1-blob",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "rbm1-sidecar",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "rbq1-blob",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "rbm1-sidecar",
				contentType: "application/octet-stream",
				contentEncoding: "gzip",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
			{
				kind: "by-country-manifest",
				contentType: "application/json",
				contentEncoding: null,
				cacheControl: MUTABLE_CACHE_CONTROL,
			},
		])
	})

	it("invokes the upload transport in strict manifest-last order when dryRun is false", async () => {
		await using dir = await temporaryDirectory("mw-corr-publish-order-")
		const { byCountryDir } = await stageFixtureSet(dir)

		const uploadedKeys: string[] = []

		const upload = vi.fn(async (asset: { key: string }) => {
			uploadedKeys.push(asset.key)
		})

		await publishCorrectionArtifacts({
			byCountryDir,
			dryRun: false,
			env: {},
			upload,
		})

		expect(uploadedKeys.at(-1)).toBe("mailwoman/span-embed/v1/by-country-v2/manifest.json")
		expect(uploadedKeys).toHaveLength(7)
	})

	it("rejects SHA-256 mismatches across model, RBQ1 blob, RBM1 sidecar, and ranker before any upload", async () => {
		await using dir = await temporaryDirectory("mw-corr-publish-mismatch-")
		const { modelPath, byCountryDir, rankerPath } = await stageFixtureSet(dir)

		const upload = vi.fn()

		// 1. Wrong expected SHA-256 on span-embed model.
		await expect(
			publishCorrectionArtifacts({
				spanEmbedModelPath: modelPath,
				expectedSpanEmbedSHA256: "f".repeat(64),
				env: {},
				upload,
			})
		).rejects.toThrow(/SHA-256 mismatch for span-embed\/v1\/span-embed-v1\.mwn1/)

		// 2. Wrong expected SHA-256 on ranker JSON.
		await expect(
			publishCorrectionArtifacts({
				rankerPath,
				locale: "en-US",
				version: "v13.1.0",
				expectedRankerSHA256: "e".repeat(64),
				env: {},
				upload,
			})
		).rejects.toThrow(/SHA-256 mismatch for en-us\/v13\.1\.0\/correction-ranker\.json/)

		// 3. Corrupted RBM1 sidecar (same byte length, mutated content).
		await writeLocalFile(Buffer.from("RBM1-fr-TAMPER!"), byCountryDir("fr.meta.rbm1"))

		await expect(
			planCorrectionArtifactUploads({
				byCountryDir,
			})
		).rejects.toThrow(/SHA-256 mismatch for span-embed\/v1\/by-country-v2\/fr\.meta\.rbm1/)

		// 4. Corrupted RBQ1 blob (same byte length, mutated content).
		await writeLocalFile(Buffer.from("RBQ1-fr-TAMPER!"), byCountryDir("fr.rbq1"))

		await expect(
			planCorrectionArtifactUploads({
				byCountryDir,
			})
		).rejects.toThrow(/SHA-256 mismatch for span-embed\/v1\/by-country-v2\/fr\.rbq1/)

		expect(upload).not.toHaveBeenCalled()
	})

	it("rejects precompressed gzip files before upload", async () => {
		await using dir = await temporaryDirectory("mw-corr-publish-gzip-")
		const modelPath = dir.path("span-embed-v1.mwn1")

		await writeLocalFile(await gzip("MWN1"), modelPath)

		await expect(
			planCorrectionArtifactUploads({
				spanEmbedModelPath: modelPath,
			})
		).rejects.toThrow(/already gzip data/)
	})
})
