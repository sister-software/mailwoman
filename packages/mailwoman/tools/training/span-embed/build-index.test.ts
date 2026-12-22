// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { mulberry32 } from "@mailwoman/core/math/random"
import { workspacePath } from "@mailwoman/core/paths"
import { isProcessError, runFile } from "@mailwoman/core/scripting/process"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "@mailwoman/neural/mwn1/format"
import { openRaBitQIndex } from "@mailwoman/neural/rabitq/codec"
import { RaBitQHeaderMismatchError } from "@mailwoman/neural/rabitq/format"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { describe, expect, test } from "vitest"

import {
	buildSpanEmbedRaBitQIndex,
	DEFAULT_SPAN_INDEX_BIT_DEPTH,
	loadScopedWOFCandidates,
	openCountryRBQ1Directory,
	parseSpanIndexScope,
	SPAN_EMBED_NORMALIZER_VERSION,
} from "#tools/training/span-embed/rabitq-index"

function buildSyntheticSpanEmbedMWN1(dim = 16, seed = 777): Uint8Array<ArrayBuffer> {
	const hidden = 32
	const numLayers = 1
	const numHeads = 2
	const intermediate = 64
	const byteEmbed = 16
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const relPosMaxDist = 4

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | MWN1Flag.EmbeddingHead | MWN1Flag.EmbeddingL2Norm,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: 257,
		byteEmbedDim: byteEmbed,
		byteWindow: 16,
		bytePadID: 256,
		byteConvKernels: convKernels,
		byteConvOutChannels: convOut,
		channelDims: [0, 0, 0, 0, 0, 0, 0],
		countryAmbiguousScale: 0.5,
		relPosMaxDist,
		grammarLayer: 0,
		smearStartLayer: numLayers,
		numGrammarFamilies: 0,
		smearRank: 0,
		numAddressSystems: 0,
		numLocales: 0,
		numOutcomes: 0,
		numOutcomeHints: 0,
		numLabels: 0,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
		embeddingDim: dim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(seed)
	const nextByte = () => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0) => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 41) - 20) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number) => {
		const arr = new Uint8Array(d0 * d1)

		for (let i = 0; i < arr.length; i++) {
			arr[i] = 100 + (nextByte() % 56)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null) => {
		const arr = new Float32Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = fillValue ?? ((nextByte() % 21) - 10) * 0.01
		}

		tensors.push({
			id,
			index,
			dtype: MWN1DType.F32,
			scale: 1,
			zeroPoint: 0,
			dims: [len, 0, 0],
			bytes: typedArrayBytes(arr),
		})
	}

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, 257, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
	pushF32(MWN1TensorID.ByteProjBias, 0, hidden)
	pushF32(MWN1TensorID.InputLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.InputLnBias, 0, hidden, 0)
	pushF32(MWN1TensorID.BlockLn1Weight, 0, hidden, 1)
	pushF32(MWN1TensorID.BlockLn1Bias, 0, hidden, 0)
	pushI8(MWN1TensorID.BlockAttnInProjWeight, 0, 3 * hidden, hidden)
	pushF32(MWN1TensorID.BlockAttnInProjBias, 0, 3 * hidden)
	pushU8(MWN1TensorID.BlockAttnRelPosBias, 0, 2 * relPosMaxDist + 1, numHeads)
	pushI8(MWN1TensorID.BlockAttnOutProjWeight, 0, hidden, hidden)
	pushF32(MWN1TensorID.BlockAttnOutProjBias, 0, hidden)
	pushF32(MWN1TensorID.BlockLn2Weight, 0, hidden, 1)
	pushF32(MWN1TensorID.BlockLn2Bias, 0, hidden, 0)
	pushI8(MWN1TensorID.BlockFf0Weight, 0, intermediate, hidden)
	pushF32(MWN1TensorID.BlockFf0Bias, 0, intermediate)
	pushI8(MWN1TensorID.BlockFf3Weight, 0, hidden, intermediate)
	pushF32(MWN1TensorID.BlockFf3Bias, 0, hidden)
	pushF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)
	pushI8(MWN1TensorID.EmbeddingProjWeight, 0, dim, hidden)
	pushF32(MWN1TensorID.EmbeddingProjBias, 0, dim)

	return packMWN1(config, tensors)
}

describe("span-embed RBQ1 index builder", () => {
	test("encodes candidates through span-embed.mwn1, runs fp32 vs int8 vs RBQ1 comparison, and rejects version mismatches", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const mwn1Bytes = buildSyntheticSpanEmbedMWN1(16, 1234)

		const candidates = [
			{ recordID: 101, text: "Kurfürstendamm Berlin" },
			{ recordID: 102, text: "One Microsoft Way Redmond WA" },
			{ recordID: 103, text: "Moscow Russia" },
			{ recordID: 104, text: "Tokyo Japan" },
			{ recordID: 105, text: "Seoul South Korea" },
			{ recordID: 106, text: "Rue de Rivoli Paris" },
		]

		const built = await buildSpanEmbedRaBitQIndex({
			mwn1Bytes,
			candidates,
			bitDepth: 2,
			compareBitDepths: [1, 2, 4],
			k: 3,
			wasmBytes,
		})

		expect(built.header.recordCount).toBe(candidates.length)
		expect(built.header.dim).toBe(16)
		expect(built.header.bitDepth).toBe(2)
		expect(built.header.normalizerVersion).toBe(SPAN_EMBED_NORMALIZER_VERSION)
		expect(built.comparison.recordCount).toBe(candidates.length)
		expect(built.comparison.rabitq).toHaveLength(3)
		expect(built.comparison.int8.recallAt1).toBeGreaterThanOrEqual(0.5)

		const index = openRaBitQIndex(built.blob, built.expectedBinding, built.rotation)
		const hits = index.search(built.vectors[1]!, 3)

		expect(hits).toHaveLength(3)
		expect(hits.map((h) => h.recordID)).toContain(102)

		// Any mismatched header binding field must throw RaBitQHeaderMismatchError.
		expect(() =>
			openRaBitQIndex(built.blob, { ...built.expectedBinding, encoderVersion: "span-embed:wrong" }, built.rotation)
		).toThrow(RaBitQHeaderMismatchError)
	})

	test("build-index.run.ts parses integer CLI flags in (name, value) order", async () => {
		await using scratch = await temporaryDirectory("span-embed-index-cli-")
		const modelPath = scratch.path("span-embed.mwn1").toString()
		const candidatesPath = scratch.path("candidates.jsonl").toString()
		const outPath = scratch.path("index.rbq1").toString()
		const reportPath = scratch.path("report.json").toString()
		const script = workspacePath("mailwoman", "tools", "training", "span-embed", "build-index.run.ts").toString()

		await writeLocalFile(buildSyntheticSpanEmbedMWN1(16, 1234), modelPath)

		const candidates = [
			{ recordID: 101, text: "Kurfürstendamm Berlin" },
			{ recordID: 102, text: "One Microsoft Way Redmond WA" },
			{ recordID: 103, text: "Tokyo Japan" },
		]

		await writeLocalTextFile(`${candidates.map((row) => stringifyJSON(row)).join("\n")}\n`, candidatesPath)

		await runFile(process.execPath, [
			script,
			"--model",
			modelPath,
			"--candidates",
			candidatesPath,
			"--out",
			outPath,
			"--report",
			reportPath,
			"--bit-depth",
			"2",
			"--k",
			"2",
		])

		const report = await readLocalJSONFile<{ bitDepth: number; comparison: { k: number } }>(reportPath)

		expect(report.bitDepth).toBe(2)
		expect(report.comparison.k).toBe(2)

		const badError = await runFile(process.execPath, [
			script,
			"--model",
			modelPath,
			"--candidates",
			candidatesPath,
			"--out",
			outPath,
			"--bit-depth",
			"2",
			"--k",
			"nope",
		]).then(
			() => null,
			(error: unknown) => error
		)

		expect(isProcessError(badError)).toBe(true)
		expect(isProcessError(badError) ? badError.stderr : "").toContain("--k must be an integer, got nope")
	})

	test("defaults to bitDepth 8 (int8) and supports --scope country:US / global-places and --max-wof over candidate.db", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const mwn1Bytes = buildSyntheticSpanEmbedMWN1(16, 4079)

		const defaultBuilt = await buildSpanEmbedRaBitQIndex({
			mwn1Bytes,
			candidates: [
				{ recordID: 1, text: "Redmond" },
				{ recordID: 2, text: "Seattle" },
				{ recordID: 3, text: "Bellevue" },
			],
			k: 2,
			wasmBytes,
		})

		expect(DEFAULT_SPAN_INDEX_BIT_DEPTH).toBe(8)
		expect(defaultBuilt.header.bitDepth).toBe(8)
		expect(defaultBuilt.manifest.bitDepth).toBe(8)
		expect(defaultBuilt.comparison.rabitq.some((entry) => entry.bitDepth === 8)).toBe(true)

		await using scratch = await temporaryDirectory("span-embed-scoped-wof-")
		const candidateDBPath = scratch.path("candidate.db")
		const modelPath = scratch.path("span-embed.mwn1").toString()
		const outUSPath = scratch.path("us.rbq1").toString()
		const reportUSPath = scratch.path("us.manifest.json").toString()
		const outGlobalPath = scratch.path("global.rbq1").toString()
		const reportGlobalPath = scratch.path("global.manifest.json").toString()
		const script = workspacePath("mailwoman", "tools", "training", "span-embed", "build-index.run.ts").toString()

		await buildSealedArtifact({
			out: candidateDBPath,
			createTables: async (db) => {
				db.exec("CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT NOT NULL)")
				db.exec("CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT NOT NULL)")

				db.exec(
					"CREATE TABLE candidate (" +
						"spr_id INTEGER NOT NULL, " +
						"name TEXT, " +
						"name_key TEXT NOT NULL, " +
						"country_id INTEGER NOT NULL, " +
						"placetype_id INTEGER NOT NULL, " +
						"is_primary INTEGER, " +
						"population INTEGER, " +
						"name_kind TEXT, " +
						"name_attestation TEXT)"
				)
			},
			ingest: async (db) => {
				db.exec("INSERT INTO country_codes (id, code) VALUES (1, 'US'), (2, 'FR'), (3, 'JP')")
				db.exec("INSERT INTO placetype_codes (id, placetype) VALUES (1, 'locality')")

				db.exec(
					"INSERT INTO candidate (spr_id, name, name_key, country_id, placetype_id, is_primary, population) VALUES " +
						"(101, 'Seattle', 'seattle', 1, 1, 1, 750000), " +
						"(102, 'Redmond', 'redmond', 1, 1, 1, 75000), " +
						"(103, 'Bellevue', 'bellevue', 1, 1, 1, 150000), " +
						"(201, 'Paris', 'paris', 2, 1, 1, 2100000), " +
						"(301, 'Tokyo', 'tokyo', 3, 1, 1, 14000000)"
				)

				return true
			},
			finish: async () => undefined,
		})

		const usLoaded = await loadScopedWOFCandidates({
			candidateDBPath,
			scope: parseSpanIndexScope("country:US"),
			maxWOF: 2,
		})

		expect(usLoaded.map((c) => c.text)).toEqual(["Seattle", "Bellevue"])

		const globalLoaded = await loadScopedWOFCandidates({
			candidateDBPath,
			scope: parseSpanIndexScope("global-places"),
			maxWOF: 3,
		})

		expect(globalLoaded.map((c) => c.text)).toEqual(["Tokyo", "Paris", "Seattle"])

		await writeLocalFile(mwn1Bytes, modelPath)

		// CLI default bit-depth is 8 (int8) with --scope country:US and --max-wof.
		await runFile(process.execPath, [
			script,
			"--model",
			modelPath,
			"--candidate-db",
			candidateDBPath.toString(),
			"--scope",
			"country:US",
			"--max-wof",
			"2",
			"--out",
			outUSPath,
			"--report",
			reportUSPath,
			"--k",
			"2",
		])

		const usReport = await readLocalJSONFile<{ bitDepth: number; recordCount: number; scope: string }>(reportUSPath)

		expect(usReport.bitDepth).toBe(8)
		expect(usReport.recordCount).toBe(2)
		expect(usReport.scope).toBe("country:US")

		// CLI also supports --bit-depth 4 and --scope global-places.
		await runFile(process.execPath, [
			script,
			"--model",
			modelPath,
			"--candidate-db",
			candidateDBPath.toString(),
			"--scope",
			"global-places",
			"--max-wof",
			"4",
			"--bit-depth",
			"4",
			"--out",
			outGlobalPath,
			"--report",
			reportGlobalPath,
			"--k",
			"2",
		])

		const globalReport = await readLocalJSONFile<{ bitDepth: number; recordCount: number; scope: string }>(
			reportGlobalPath
		)

		expect(globalReport.bitDepth).toBe(4)
		expect(globalReport.recordCount).toBe(4)
		expect(globalReport.scope).toBe("global-places")

		// CLI supports per-country `<cc>.rbq1` output readable via `openCountryRBQ1Directory`.
		const byCountryDir = scratch.path("by-country")

		await runFile(process.execPath, [
			script,
			"--model",
			modelPath,
			"--candidate-db",
			candidateDBPath.toString(),
			"--scope",
			"by-country",
			"--countries",
			"US,FR",
			"--max-per-country",
			"2",
			"--out",
			byCountryDir.toString(),
		])

		const opened = await openCountryRBQ1Directory({
			dirPath: byCountryDir,
			mwn1Bytes,
			wasmBytes,
			resolveHit: (country, hit) => ({
				recordID: hit.recordID,
				id: `wof:${hit.recordID}`,
				name: `${country}:${hit.recordID}`,
				countryCode: country,
				placetype: "locality",
				embedCosine: hit.score,
			}),
		})

		try {
			expect(opened.manifest.totalCountries).toBe(2)
			expect(opened.manifest.entries["US"]?.recordCount).toBe(2)
			expect(opened.manifest.entries["FR"]?.recordCount).toBe(1)
			expect(opened.manifest.entries["JP"]).toBeUndefined()
			expect(opened.manifest.maxBlobBytes).toBeLessThan(2 * 1024 * 1024)

			const usBlob = await opened.retriever.loadScopeBlob("US:pc:98052")

			expect(usBlob).not.toBeNull()
			expect(await opened.retriever.loadScopeBlob("JP:global")).toBeNull()
		} finally {
			await opened.release()
		}
	})
})
