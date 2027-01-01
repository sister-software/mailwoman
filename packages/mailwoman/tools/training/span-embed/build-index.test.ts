// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { GEONAMES_ID_BASE, MAILWOMAN_WOF_ID_BASE, NI_OSM_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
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
import { RaBitQSidecarError } from "@mailwoman/neural/rabitq/sidecar"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { isProcessError, runFile } from "@mailwoman/platform-node/scripting/process"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { describe, expect, test } from "vitest"

import type { CountryRBQ1DirectoryManifest } from "#geocode/correction/learned-routing/scoped-index"
import {
	buildByCountryRaBitQIndexes,
	buildSpanEmbedRaBitQIndex,
	DEFAULT_SPAN_INDEX_BIT_DEPTH,
	parseSpanIndexScope,
	SPAN_EMBED_NORMALIZER_VERSION,
} from "#tools/training/span-embed/rabitq-index"
import {
	loadByCountryWOFCandidates,
	loadScopedWOFCandidates,
	type LoadedCandidateDBStats,
} from "#tools/training/span-embed/rabitq-index/provenance"
import { openCountryRBQ1Directory, openSingleFileRBQ1Index } from "#tools/training/span-embed/rabitq-index/readers"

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
		// RBQ1 stores dense 0..N-1 ordinals, and the sidecar maps ordinal 1 to fullID "wof:102".
		expect(hits.map((h) => h.recordID)).toContain(1)
		expect(hits.map((h) => built.sidecar.getByOrdinal(h.recordID)?.fullID)).toContain("wof:102")
		expect(built.manifest.identityMode).toBe("dense-ordinal-v1")
		expect(built.manifest.zeroODbLVerified).toBe(true)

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

		// CLI supports per-country `<cc>.rbq1` + `<cc>.meta.rbm1` output readable via
		// `openCountryRBQ1Directory`, publishing `manifest.json` even when `--report` is also passed.
		const byCountryDir = scratch.path("by-country")
		const byCountryReport = scratch.path("by-country-report.json")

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
			"--report",
			byCountryReport.toString(),
		])

		expect(await pathExists(byCountryDir("manifest.json"))).toBe(true)
		expect(await pathExists(byCountryReport)).toBe(true)
		expect(await pathExists(byCountryDir("us.meta.rbm1"))).toBe(true)
		expect(await pathExists(byCountryDir("fr.meta.rbm1"))).toBe(true)

		const opened = await openCountryRBQ1Directory({
			dirPath: byCountryDir,
			mwn1Bytes,
			wasmBytes,
		})

		try {
			expect(opened.manifest.schemaVersion).toBe(2)
			expect(opened.manifest.identityMode).toBe("dense-ordinal-v1")
			expect(opened.manifest.zeroODbLVerified).toBe(true)
			expect(opened.manifest.quantization).not.toBeNull()
			expect(opened.manifest.quantization?.totalQueries).toBeGreaterThan(0)
			expect(opened.manifest.quantization?.recallAt1).toBeGreaterThan(0)
			expect(opened.manifest.totalCountries).toBe(2)
			expect(opened.manifest.entries["US"]?.recordCount).toBe(2)
			expect(opened.manifest.entries["US"]?.sidecarFile).toBe("us.meta.rbm1")
			expect(opened.manifest.entries["FR"]?.recordCount).toBe(1)
			expect(opened.manifest.entries["JP"]).toBeUndefined()
			expect(opened.manifest.maxBlobBytes).toBeLessThan(2 * 1024 * 1024)

			const usBlob = await opened.retriever.loadScopeBlob("US:pc:98052")

			expect(usBlob).not.toBeNull()
			const usHit = usBlob!.resolveHit({ recordID: 0, score: 0.99, index: 0 })

			expect(usHit?.id).toBe("wof:101")
			expect(usHit?.name).toBe("Seattle")
			expect(usHit?.countryCode).toBe("US")
			expect(usHit?.population).toBe(750_000)
			expect(await opened.retriever.loadScopeBlob("JP:global")).toBeNull()
		} finally {
			await opened.release()
		}
	})

	test("preserves wide spr_id > 2^32 IDs and both Codex collision pairs without truncation and enforces real zero-ODbL provenance", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const mwn1Bytes = buildSyntheticSpanEmbedMWN1(16, 4079)

		// Verify low-32-bit collisions for both Codex pairs:
		// 1) Afghanistan Akhundzadahgan (1309759521) vs Indonesia Perumahanjalio (8282006706209)
		// 2) Peru Cabildo Pata (8591211431777) vs Canchapata (1276839777)
		expect(8_282_006_706_209 >>> 0).toBe(1_309_759_521)
		expect(8_591_211_431_777 >>> 0).toBe(1_276_839_777)

		// Default zero-ODbL verification refuses Overture IDs (8282006706209 / 8591211431777).
		await expect(
			buildSpanEmbedRaBitQIndex({
				mwn1Bytes,
				candidates: [
					{ recordID: 1_309_759_521, text: "Akhundzadahgan", country: "AF", placetype: "locality" },
					{ recordID: 8_282_006_706_209, text: "Perumahanjalio", country: "ID", placetype: "locality" },
				],
				k: 2,
				wasmBytes,
			})
		).rejects.toThrow(/zero-ODbL provenance check refused/u)

		// Explicit allowNonZeroODbL tests dense-ordinal resolution on both Codex
		// collision pairs and stamps zeroODbLVerified=false.
		const singleCollision = await buildSpanEmbedRaBitQIndex({
			mwn1Bytes,
			allowNonZeroODbL: true,
			candidates: [
				{
					recordID: 1_309_759_521,
					text: "Akhundzadahgan",
					country: "AF",
					parentID: "wof:85667891",
					placetype: "locality",
					lat: 34.5,
					lon: 69.2,
					population: 1200,
				},
				{
					recordID: 8_282_006_706_209,
					text: "Perumahanjalio",
					country: "ID",
					parentID: "wof:85672133",
					placetype: "locality",
					lat: -6.2,
					lon: 106.8,
					population: 500,
				},
				{
					recordID: 8_591_211_431_777,
					text: "Cabildo Pata",
					country: "PE",
					parentID: "wof:85676105",
					placetype: "locality",
					lat: -13.5,
					lon: -71.9,
					population: 900,
				},
				{
					recordID: 1_276_839_777,
					text: "Canchapata",
					country: "PE",
					parentID: "wof:85676105",
					placetype: "locality",
					lat: -13.52,
					lon: -71.97,
					population: 850,
				},
			],
			k: 4,
			wasmBytes,
		})

		expect(singleCollision.manifest.zeroODbLVerified).toBe(false)
		expect(singleCollision.manifest.provenance.nonZeroODbLSourceLineages).toEqual(["overture-divisions"])

		expect(singleCollision.sidecar.getByOrdinal(0)).toMatchObject({
			fullID: "wof:1309759521",
			name: "Akhundzadahgan",
			country: "AF",
		})

		expect(singleCollision.sidecar.getByOrdinal(1)).toMatchObject({
			fullID: "overture:8282006706209",
			name: "Perumahanjalio",
			country: "ID",
		})

		expect(singleCollision.sidecar.getByOrdinal(2)).toMatchObject({
			fullID: "overture:8591211431777",
			name: "Cabildo Pata",
			country: "PE",
		})

		expect(singleCollision.sidecar.getByOrdinal(3)).toMatchObject({
			fullID: "wof:1276839777",
			name: "Canchapata",
			country: "PE",
		})

		// By-country builder resolves Peru's intra-country 32-bit collision pair to distinct dense ordinals.
		const byCountryCollision = await buildByCountryRaBitQIndexes({
			mwn1Bytes,
			allowNonZeroODbL: true,
			candidatesByCountry: new Map([
				[
					"PE",
					[
						{ recordID: 8_591_211_431_777, text: "Cabildo Pata", country: "PE", placetype: "locality" },
						{ recordID: 1_276_839_777, text: "Canchapata", country: "PE", placetype: "locality" },
					],
				],
			]),
			wasmBytes,
		})

		const peBuilt = byCountryCollision.entries.get("PE")!

		expect(peBuilt.sidecar.getByOrdinal(0)?.fullID).toBe("overture:8591211431777")
		expect(peBuilt.sidecar.getByOrdinal(0)?.name).toBe("Cabildo Pata")
		expect(peBuilt.sidecar.getByOrdinal(1)?.fullID).toBe("wof:1276839777")
		expect(peBuilt.sidecar.getByOrdinal(1)?.name).toBe("Canchapata")
		expect(byCountryCollision.manifest.zeroODbLVerified).toBe(false)

		// Wide zero-ODbL IDs (> 2^32) in collective candidate.db (with overture_wof_match) are
		// preserved while ODbL Overture and NI-OSM rows are excluded by provenance verification.
		await using scratch = await temporaryDirectory("span-embed-wide-zero-odbl-")
		const collectiveDBPath = scratch.path("candidate-collective.db")
		const wideMailwomanWOFID = MAILWOMAN_WOF_ID_BASE + 12_345
		// Construct a wide GeoNames ID that shares the exact low 32 bits of 1_309_759_521.
		const collidingGeonamesID = GEONAMES_ID_BASE + ((1_309_759_521 - (GEONAMES_ID_BASE >>> 0)) >>> 0)

		expect(wideMailwomanWOFID).toBeGreaterThan(0xff_ff_ff_ff)
		expect(collidingGeonamesID >>> 0).toBe(1_309_759_521)

		await buildSealedArtifact({
			out: collectiveDBPath,
			createTables: async (db) => {
				db.exec("CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT NOT NULL)")
				db.exec("CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT NOT NULL)")

				db.exec(
					"CREATE TABLE overture_wof_match (overture_id INTEGER PRIMARY KEY, wof_id INTEGER NOT NULL, match_by TEXT NOT NULL)"
				)

				db.exec(
					"CREATE TABLE candidate (" +
						"spr_id INTEGER NOT NULL, name TEXT, name_key TEXT NOT NULL, country_id INTEGER NOT NULL, " +
						"region_id INTEGER, placetype_id INTEGER NOT NULL, is_primary INTEGER, population INTEGER, " +
						"latitude REAL, longitude REAL, name_kind TEXT, name_attestation TEXT)"
				)
			},
			ingest: async (db) => {
				db.exec("INSERT INTO country_codes (id, code) VALUES (1, 'AF'), (2, 'ID'), (3, 'PE'), (4, 'US')")
				db.exec("INSERT INTO placetype_codes (id, placetype) VALUES (1, 'locality')")

				db.exec(
					`INSERT INTO candidate (spr_id, name, name_key, country_id, region_id, placetype_id, is_primary, population, latitude, longitude) VALUES ` +
						`(1309759521, 'Akhundzadahgan', 'akhundzadahgan', 1, 85667891, 1, 1, 1200, 34.5, 69.2), ` +
						`(8282006706209, 'Perumahanjalio', 'perumahanjalio', 2, 85672133, 1, 1, 5000, -6.2, 106.8), ` +
						`(8591211431777, 'Cabildo Pata', 'cabildo pata', 3, 85676105, 1, 1, 900, -13.5, -71.9), ` +
						`(1276839777, 'Canchapata', 'canchapata', 3, 85676105, 1, 1, 850, -13.52, -71.97), ` +
						`(${wideMailwomanWOFID}, 'Mailwoman Wide Town', 'mailwoman wide town', 4, 85688623, 1, 1, 45000, 47.6, -122.1), ` +
						`(${collidingGeonamesID}, 'GeoNames Colliding Place', 'geonames colliding place', 1, 0, 1, 1, 900, 34.4, 69.1), ` +
						`(${NI_OSM_ID_BASE + 7}, 'Belfast OSM Postcode', 'bt1', 4, 0, 1, 1, 100000, 54.6, -5.9)`
				)

				return true
			},
			finish: async () => undefined,
		})

		const statsBox: { stats?: LoadedCandidateDBStats } = {}
		const byCountry = await loadByCountryWOFCandidates({ candidateDBPath: collectiveDBPath, statsOut: statsBox })

		expect(statsBox.stats?.rejectedODbLRowCount).toBe(3)
		expect(byCountry.get("ID")).toBeUndefined()
		expect(byCountry.get("PE")?.map((c) => c.fullID)).toEqual(["wof:1276839777"])
		expect(byCountry.get("US")?.map((c) => c.fullID)).toEqual([`wof:${wideMailwomanWOFID}`])
		expect(byCountry.get("AF")?.map((c) => c.fullID)).toEqual(["wof:1309759521", `geonames:${collidingGeonamesID}`])

		const builtZeroODbL = await buildByCountryRaBitQIndexes({
			mwn1Bytes,
			candidatesByCountry: byCountry,
			wasmBytes,
		})

		expect(builtZeroODbL.manifest.zeroODbLVerified).toBe(true)
		expect(builtZeroODbL.manifest.quantization).not.toBeNull()
		expect(builtZeroODbL.entries.get("AF")?.sidecar.getByOrdinal(0)?.fullID).toBe("wof:1309759521")
		expect(builtZeroODbL.entries.get("AF")?.sidecar.getByOrdinal(1)?.fullID).toBe(`geonames:${collidingGeonamesID}`)
		expect(builtZeroODbL.entries.get("US")?.sidecar.getByOrdinal(0)?.fullID).toBe(`wof:${wideMailwomanWOFID}`)
		expect(builtZeroODbL.entries.get("US")?.sidecar.getByOrdinal(0)?.parentID).toBe("wof:85688623")

		// Reject a non-collective candidate.db containing Overture rows without overture_wof_match.
		const derivativeDBPath = scratch.path("candidate-odbl-derivative.db")

		await buildSealedArtifact({
			out: derivativeDBPath,
			createTables: async (db) => {
				db.exec("CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT NOT NULL)")
				db.exec("CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT NOT NULL)")

				db.exec(
					"CREATE TABLE candidate (spr_id INTEGER NOT NULL, name TEXT, name_key TEXT NOT NULL, country_id INTEGER NOT NULL, placetype_id INTEGER NOT NULL, is_primary INTEGER, population INTEGER)"
				)
			},
			ingest: async (db) => {
				db.exec("INSERT INTO country_codes (id, code) VALUES (1, 'ID')")
				db.exec("INSERT INTO placetype_codes (id, placetype) VALUES (1, 'locality')")
				db.exec("INSERT INTO candidate VALUES (8282006706209, 'Perumahanjalio', 'perumahanjalio', 1, 1, 1, 5000)")

				return true
			},
			finish: async () => undefined,
		})

		await expect(loadByCountryWOFCandidates({ candidateDBPath: derivativeDBPath })).rejects.toThrow(
			/overture_wof_match/u
		)
	})

	test("rejects missing or tampered metadata sidecars on open for both directory and single-file indexes", async () => {
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const mwn1Bytes = buildSyntheticSpanEmbedMWN1(16, 4079)

		await using scratch = await temporaryDirectory("span-embed-sidecar-mismatch-")
		const dir = scratch.path("dir")

		const builtDir = await buildByCountryRaBitQIndexes({
			mwn1Bytes,
			candidatesByCountry: new Map([
				["US", [{ recordID: 101, text: "Redmond", country: "US", placetype: "locality" }]],
			]),
			wasmBytes,
		})

		const us = builtDir.entries.get("US")!

		await writeLocalFile(us.blob, dir(us.entry.file))
		await writeLocalTextFile(stringifyJSON(builtDir.manifest), dir("manifest.json"))

		// Missing sidecar file must throw RaBitQSidecarError on loadScopeBlob.
		const openedMissing = await openCountryRBQ1Directory({ dirPath: dir, mwn1Bytes, wasmBytes })

		try {
			await expect(openedMissing.retriever.loadScopeBlob("US:global")).rejects.toBeInstanceOf(RaBitQSidecarError)
		} finally {
			await openedMissing.release()
		}

		// Tampered sidecar bytes fail SHA-256 verification.
		const tampered = us.sidecarBytes.slice()
		tampered[tampered.byteLength - 1] = tampered[tampered.byteLength - 1]! ^ 0xff
		await writeLocalFile(tampered, dir(us.entry.sidecarFile!))

		const openedTampered = await openCountryRBQ1Directory({ dirPath: dir, mwn1Bytes, wasmBytes })

		try {
			await expect(openedTampered.retriever.loadScopeBlob("US:global")).rejects.toThrow(/SHA-256 mismatch/u)
		} finally {
			await openedTampered.release()
		}

		// Single-file index rejects missing or tampered sidecar on open.
		const singleBlobPath = scratch.path("single.rbq1")

		const singleBuilt = await buildSpanEmbedRaBitQIndex({
			mwn1Bytes,
			candidates: [{ recordID: 101, text: "Redmond", country: "US" }],
			sidecarFile: "single.rbq1.meta.rbm1",
			k: 1,
			wasmBytes,
		})

		await writeLocalFile(singleBuilt.blob, singleBlobPath)
		await writeLocalTextFile(stringifyJSON(singleBuilt.manifest), scratch.path("single.rbq1.manifest.json"))

		await expect(openSingleFileRBQ1Index({ filePath: singleBlobPath, mwn1Bytes, wasmBytes })).rejects.toBeInstanceOf(
			RaBitQSidecarError
		)

		const singleTampered = singleBuilt.sidecarBytes.slice()
		singleTampered[singleTampered.byteLength - 1] = singleTampered[singleTampered.byteLength - 1]! ^ 0xff
		await writeLocalFile(singleTampered, scratch.path("single.rbq1.meta.rbm1"))

		await expect(openSingleFileRBQ1Index({ filePath: singleBlobPath, mwn1Bytes, wasmBytes })).rejects.toThrow(
			/SHA-256 mismatch/u
		)

		// A valid sidecar lets openSingleFileRBQ1Index resolve dense ordinal 0 to "wof:101".
		await writeLocalFile(singleBuilt.sidecarBytes, scratch.path("single.rbq1.meta.rbm1"))
		const validSingle = await openSingleFileRBQ1Index({ filePath: singleBlobPath, mwn1Bytes, wasmBytes })

		try {
			const blob = await validSingle.retriever.loadScopeBlob("US:global")

			expect(blob?.resolveHit({ recordID: 0, score: 0.99, index: 0 })?.id).toBe("wof:101")
		} finally {
			await validSingle.release()
		}

		// Ensure CountryRBQ1DirectoryManifest type is exercised.
		const manifestCheck: CountryRBQ1DirectoryManifest = builtDir.manifest

		expect(manifestCheck.totalSidecarBytes).toBe(us.sidecarBytes.byteLength)
	})
})
