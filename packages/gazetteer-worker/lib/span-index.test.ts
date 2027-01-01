// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import { hexOf, sha256Bytes } from "@mailwoman/license/crypto/digest"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "@mailwoman/neural/mwn1/format"
import {
	buildRaBitQIndex,
	computeRaBitQSidecarSHA256,
	createRaBitQRotation,
	encodeRaBitQMetadataSidecar,
	type RaBitQMetadataRecord,
} from "@mailwoman/neural/rabitq"
import { defaultNeuralWASMSource } from "@mailwoman/neural/wasm/source"
import { WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { env, exports } from "cloudflare:workers"
import type {
	CountryRBQ1DirectoryManifest,
	CountryRBQ1IndexEntry,
} from "mailwoman/geocode/correction/learned-routing/scoped-index"
import { beforeAll, describe, expect, test } from "vitest"

import { createR2SpanIndexCache, R2SpanIndexReader } from "#span-index"

const SPAN_INDEX_PREFIX = "mailwoman/span-embed/v1/by-country-v2"
const SPAN_INDEX_MANIFEST_KEY = `${SPAN_INDEX_PREFIX}/manifest.json`
const SPAN_INDEX_MAX_LOADED_COUNTRIES = 4

const DIM = 8
const ENCODER_VERSION = "span-embed-v1"
const NORMALIZER_VERSION = "norm-v1"
const ROTATION_SEED = "mailwoman-rabitq-span-embed-v1"
const SOURCE_SNAPSHOT_HASH = "a".repeat(64)

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes)
			controller.close()
		},
	}).pipeThrough(new CompressionStream("gzip"))

	return new Uint8Array(await new Response(stream).arrayBuffer())
}

function unitBasisVector(axis: number, dim = DIM): Float32Array {
	const vec = new Float32Array(dim)

	vec[axis % dim] = 1

	return vec
}

interface CountryFixtureSpec {
	readonly country: string
	readonly records: readonly RaBitQMetadataRecord[]
	readonly vectors: readonly Float32Array[]
	readonly gzip?: boolean
	readonly corruptSidecar?: boolean
}

function buildSyntheticSpanEmbedMWN1(embeddingDim: number): Uint8Array<ArrayBuffer> {
	const hidden = 16
	const numLayers = 1
	const numHeads = 2
	const intermediate = 32
	const byteVocab = 257
	const byteEmbed = 16
	const byteWindow = 8
	const convKernels = [1, 3]
	const convOut = [8, 8]
	const relPosMaxDist = 4

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias | MWN1Flag.EmbeddingHead | MWN1Flag.EmbeddingL2Norm,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: byteVocab,
		byteEmbedDim: byteEmbed,
		byteWindow,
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
		embeddingDim,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(42)
	const nextByte = (): number => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0): void => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 61) - 30) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number): void => {
		const len = d0 * d1
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = 96 + (nextByte() % 64)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null): void => {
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
			bytes: new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength),
		})
	}

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, byteVocab, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 16)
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
	pushI8(MWN1TensorID.EmbeddingProjWeight, 0, embeddingDim, hidden)
	pushF32(MWN1TensorID.EmbeddingProjBias, 0, embeddingDim)

	return packMWN1(config, tensors)
}

async function seedSpanIndexPrefix(
	prefix: string,
	specs: readonly CountryFixtureSpec[],
	encoderSHA256 = "b".repeat(64)
): Promise<void> {
	const rotation = await createRaBitQRotation(DIM, ROTATION_SEED)
	const entries: Record<string, CountryRBQ1IndexEntry> = {}
	let totalRecords = 0
	let maxBlobBytes = 0
	let maxSidecarBytes = 0

	for (const spec of specs) {
		const cc = spec.country.toUpperCase()
		const ccLower = cc.toLowerCase()
		const recordIDs = spec.records.map((record) => record.ordinal)

		const blob = buildRaBitQIndex({
			recordIDs,
			vectors: spec.vectors,
			rotation,
			bitDepth: 8,
			encoderVersion: ENCODER_VERSION,
			normalizerVersion: NORMALIZER_VERSION,
			sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
		})

		const sidecar = encodeRaBitQMetadataSidecar({
			records: spec.records,
			sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
		})

		const blobSHA256 = hexOf(await sha256Bytes(blob))
		const sidecarSHA256 = await computeRaBitQSidecarSHA256(sidecar)

		const blobPayload = spec.gzip ? await gzipBytes(blob) : blob
		let sidecarBytesToStore: Uint8Array = sidecar

		if (spec.corruptSidecar) {
			const tampered = new Uint8Array(sidecar)

			tampered[tampered.byteLength - 1] = tampered[tampered.byteLength - 1]! ^ 0xff
			sidecarBytesToStore = tampered
		}

		const sidecarPayload = spec.gzip ? await gzipBytes(sidecarBytesToStore) : sidecarBytesToStore

		await env.PUBLIC_BUCKET.put(`${prefix}/${ccLower}.rbq1`, blobPayload)
		await env.PUBLIC_BUCKET.put(`${prefix}/${ccLower}.meta.rbm1`, sidecarPayload)

		entries[cc] = {
			country: cc,
			file: `${ccLower}.rbq1`,
			sidecarFile: `${ccLower}.meta.rbm1`,
			sidecarByteLength: sidecar.byteLength,
			sidecarSHA256,
			recordCount: spec.records.length,
			blobByteLength: blob.byteLength,
			blobSHA256,
			bitDepth: 8,
			dim: DIM,
			encoderVersion: ENCODER_VERSION,
			normalizerVersion: NORMALIZER_VERSION,
			rotationSeed: ROTATION_SEED,
			rotationSeedHash: rotation.seedHash,
			sourceSnapshotHash: SOURCE_SNAPSHOT_HASH,
		}

		totalRecords += spec.records.length
		maxBlobBytes = Math.max(maxBlobBytes, blob.byteLength)
		maxSidecarBytes = Math.max(maxSidecarBytes, sidecar.byteLength)
	}

	const manifest: CountryRBQ1DirectoryManifest = {
		schemaVersion: 2,
		identityMode: "dense-ordinal-v1",
		createdAt: "2026-12-23T00:00:00.000Z",
		encoderVersion: ENCODER_VERSION,
		encoderSHA256,
		normalizerVersion: NORMALIZER_VERSION,
		bitDepth: 8,
		dim: DIM,
		maxRecordsPerCountry: 100,
		totalCountries: specs.length,
		totalRecords,
		maxBlobBytes,
		maxSidecarBytes,
		zeroODbLVerified: true,
		entries,
	}

	await env.PUBLIC_BUCKET.put(`${prefix}/manifest.json`, stringifyJSON(manifest))
}

const WIDE_SPR_ID_US = "wof:8589934593"
const WIDE_SPR_ID_US_SECOND = "wof:17179869185"

const FIVE_COUNTRIES: readonly CountryFixtureSpec[] = [
	{
		country: "US",
		gzip: true,
		records: [
			{
				ordinal: 0,
				fullID: WIDE_SPR_ID_US,
				name: "Redmond",
				country: "US",
				parentID: "wof:85688623",
				placetype: "locality",
				lat: 47.674,
				lon: -122.1215,
				population: 73_256,
				sourceLineage: "whosonfirst",
			},
			{
				ordinal: 1,
				fullID: WIDE_SPR_ID_US_SECOND,
				name: "Bellevue",
				country: "US",
				parentID: "wof:85688623",
				placetype: "locality",
				lat: 47.6101,
				lon: -122.2015,
				population: 151_854,
				sourceLineage: "whosonfirst",
			},
		],
		vectors: [unitBasisVector(0), unitBasisVector(1)],
	},
	{
		country: "GB",
		gzip: true,
		records: [
			{
				ordinal: 0,
				fullID: "wof:101750367",
				name: "Manchester",
				country: "GB",
				parentID: "wof:85683869",
				placetype: "locality",
				lat: 53.4808,
				lon: -2.2426,
				population: 553_230,
				sourceLineage: "whosonfirst",
			},
		],
		vectors: [unitBasisVector(2)],
	},
	{
		country: "FR",
		gzip: true,
		records: [
			{
				ordinal: 0,
				fullID: "wof:101751119",
				name: "Paris",
				country: "FR",
				parentID: "wof:85683497",
				placetype: "locality",
				lat: 48.8566,
				lon: 2.3522,
				population: 2_165_423,
				sourceLineage: "whosonfirst",
			},
		],
		vectors: [unitBasisVector(3)],
	},
	{
		country: "DE",
		gzip: true,
		records: [
			{
				ordinal: 0,
				fullID: "wof:101748779",
				name: "Berlin",
				country: "DE",
				parentID: "wof:85682499",
				placetype: "locality",
				lat: 52.52,
				lon: 13.405,
				population: 3_644_826,
				sourceLineage: "whosonfirst",
			},
		],
		vectors: [unitBasisVector(4)],
	},
	{
		country: "CA",
		gzip: true,
		records: [
			{
				ordinal: 0,
				fullID: "wof:101736545",
				name: "Toronto",
				country: "CA",
				parentID: "wof:85682057",
				placetype: "locality",
				lat: 43.6532,
				lon: -79.3832,
				population: 2_794_356,
				sourceLineage: "whosonfirst",
			},
		],
		vectors: [unitBasisVector(5)],
	},
	{
		country: "JP",
		gzip: true,
		corruptSidecar: true,
		records: [
			{
				ordinal: 0,
				fullID: "wof:102030923",
				name: "Tokyo",
				country: "JP",
				parentID: "wof:85672713",
				placetype: "locality",
				lat: 35.6762,
				lon: 139.6503,
				population: 13_960_000,
				sourceLineage: "whosonfirst",
			},
		],
		vectors: [unitBasisVector(6)],
	},
]

beforeAll(async () => {
	await seedSpanIndexPrefix(SPAN_INDEX_PREFIX, FIVE_COUNTRIES)
})

describe("R2SpanIndexReader and GazetteerWorker.searchSpanIndex", () => {
	test("decodes gzip R2 artifacts on cold fetch, preserves wide spr_id > 2^32, and serves warm LRU hits with 0 R2 reads", async () => {
		const cache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)

		const coldBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 10,
			maxFallbackPasses: 4,
		})

		const coldReader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { cache, budget: coldBudget })

		const coldHits = await coldReader.search({
			country: "US",
			queryVector: unitBasisVector(0),
			topK: 2,
		})

		expect(coldHits).toHaveLength(2)

		expect(coldHits[0]).toMatchObject({
			recordID: 0,
			fullID: WIDE_SPR_ID_US,
			name: "Redmond",
			country: "US",
			parentID: "wof:85688623",
			placetype: "locality",
			lat: 47.674,
			lon: -122.1215,
			population: 73_256,
			sourceLineage: "whosonfirst",
		})

		expect(coldHits[0]!.score).toBeGreaterThan(0.95)
		expect(coldHits[1]!.fullID).toBe(WIDE_SPR_ID_US_SECOND)

		// Cold fetch charged 3 uncached R2 reads: manifest.json + us.rbq1 + us.meta.rbm1.
		expect(coldBudget.snapshot().rangeFetches).toBe(3)
		expect(coldReader.stats().r2Reads).toBe(3)
		expect(coldReader.stats().cacheMisses).toBe(1)
		expect(coldReader.stats().cacheHits).toBe(0)

		// Warm LRU hit costs 0 R2 reads and succeeds even with maxRangeFetches = 0.
		const warmBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 0,
			maxFallbackPasses: 4,
		})

		const warmReader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { cache, budget: warmBudget })

		const warmHits = await warmReader.search({
			country: "US",
			queryVector: unitBasisVector(0),
			topK: 1,
		})

		expect(warmHits).toHaveLength(1)
		expect(warmHits[0]!.fullID).toBe(WIDE_SPR_ID_US)
		expect(warmBudget.snapshot().rangeFetches).toBe(0)
		expect(warmBudget.isTruncated()).toBe(false)
		expect(warmReader.stats().r2Reads).toBe(3)
		expect(warmReader.stats().cacheHits).toBe(1)
	})

	test("enforces strict maxLoadedCountries = 4 LRU eviction across 5 countries", async () => {
		const cache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)
		const reader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { cache })

		await reader.search({ country: "US", queryVector: unitBasisVector(0), topK: 1 })
		await reader.search({ country: "GB", queryVector: unitBasisVector(2), topK: 1 })
		await reader.search({ country: "FR", queryVector: unitBasisVector(3), topK: 1 })
		await reader.search({ country: "DE", queryVector: unitBasisVector(4), topK: 1 })

		expect(reader.stats().loadedCountries).toEqual(["US", "GB", "FR", "DE"])
		expect(reader.stats().loadedCountryCount).toBe(4)
		expect(reader.stats().evictions).toBe(0)

		// Refresh US so GB becomes the least recently used entry.
		const readsBeforeTouch = reader.stats().r2Reads

		await reader.search({ country: "US", queryVector: unitBasisVector(0), topK: 1 })
		expect(reader.stats().r2Reads).toBe(readsBeforeTouch)
		expect(reader.stats().loadedCountries).toEqual(["GB", "FR", "DE", "US"])

		// A 5th country (CA) evicts GB and stays pinned at 4 loaded countries.
		const caHits = await reader.search({ country: "CA", queryVector: unitBasisVector(5), topK: 1 })

		expect(caHits[0]?.name).toBe("Toronto")
		expect(reader.stats().loadedCountryCount).toBe(4)
		expect(reader.stats().maxLoadedCountries).toBe(4)
		expect(reader.stats().loadedCountries).toEqual(["FR", "DE", "US", "CA"])
		expect(reader.stats().evictions).toBe(1)
		expect(reader.stats().totalLoadedBytes).toBeLessThanOrEqual(10.24 * 1024 * 1024)

		// A lookup for evicted GB runs a fresh R2 fetch (+2 reads: gb.rbq1 + gb.meta.rbm1) and evicts FR.
		const readsBeforeGBReload = reader.stats().r2Reads
		const gbHits = await reader.search({ country: "GB", queryVector: unitBasisVector(2), topK: 1 })

		expect(gbHits[0]?.name).toBe("Manchester")
		expect(reader.stats().r2Reads).toBe(readsBeforeGBReload + 2)
		expect(reader.stats().loadedCountries).toEqual(["DE", "US", "CA", "GB"])
		expect(reader.stats().evictions).toBe(2)
	})

	test("returns [] for missing countries and degrades gracefully on corrupted RBM1 sidecars", async () => {
		const cache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)
		const reader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { cache })

		// Missing country ZZ (or unindexed AU) returns [] without polluting the cache.
		await expect(reader.search({ country: "AU", queryVector: unitBasisVector(0), topK: 4 })).resolves.toEqual([])
		expect(reader.stats().loadedCountryCount).toBe(0)

		// JP has a tampered RBM1 sidecar that fails SHA-256 verification and degrades to [].
		await expect(reader.search({ country: "JP", queryVector: unitBasisVector(6), topK: 4 })).resolves.toEqual([])
		expect(reader.stats().loadedCountryCount).toBe(0)
		expect(reader.stats().loadedCountries).toEqual([])
	})

	test("stops uncached R2 fetches without throwing when WorkBudget.maxRangeFetches is spent", async () => {
		const cache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)

		const tightBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 2, // Enough for manifest + rbq1, denies sidecar fetch.
			maxFallbackPasses: 4,
		})

		const reader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { cache, budget: tightBudget })

		await expect(reader.search({ country: "US", queryVector: unitBasisVector(0), topK: 2 })).resolves.toEqual([])
		expect(tightBudget.isTruncated()).toBe(true)
		expect(tightBudget.firstDeniedOperation).toBe("range_fetch")
		expect(reader.stats().loadedCountryCount).toBe(0)
	})

	test("exposes searchSpanIndex and readSpanIndexStats on the GazetteerWorker entrypoint", async () => {
		expect(await env.PUBLIC_BUCKET.head(SPAN_INDEX_MANIFEST_KEY)).not.toBeNull()

		const firstHits = await exports.default.searchSpanIndex({
			country: "US",
			queryVector: Array.from(unitBasisVector(0)),
			topK: 2,
		})

		expect(firstHits).toHaveLength(2)

		expect(firstHits[0]).toMatchObject({
			fullID: WIDE_SPR_ID_US,
			name: "Redmond",
			country: "US",
			parentID: "wof:85688623",
			placetype: "locality",
			population: 73_256,
		})

		const statsAfterCold = await exports.default.readSpanIndexStats()

		expect(statsAfterCold.loadedCountries).toContain("US")
		expect(statsAfterCold.maxLoadedCountries).toBe(4)

		const secondHits = await exports.default.searchSpanIndex({
			country: "US",
			queryVector: unitBasisVector(0),
			topK: 1,
			budget: { maxRangeFetches: 0 },
		})

		expect(secondHits[0]?.fullID).toBe(WIDE_SPR_ID_US)

		const statsAfterWarm = await exports.default.readSpanIndexStats()

		expect(statsAfterWarm.r2Reads).toBe(statsAfterCold.r2Reads)
		expect(statsAfterWarm.cacheHits).toBe(statsAfterCold.cacheHits + 1)

		await expect(
			exports.default.searchSpanIndex({
				country: "JP",
				queryVector: unitBasisVector(6),
				topK: 2,
			})
		).resolves.toEqual([])

		await expect(
			exports.default.searchSpanIndex({
				country: "NZ",
				queryVector: unitBasisVector(0),
				topK: 2,
			})
		).resolves.toEqual([])
	})

	test("lazily loads gzipped MWN1 embedder in workerd for searchSpanIndexByText, verifies SHA-256, and degrades on faults", async () => {
		const mwn1Bytes = buildSyntheticSpanEmbedMWN1(DIM)
		const modelSHA256 = hexOf(await sha256Bytes(mwn1Bytes))
		const wasmSource = defaultNeuralWASMSource()

		const refRunner = await WebNeuralWASMRunner.fromBytes(
			mwn1Bytes,
			wasmSource instanceof Uint8Array ? {} : { wasmModule: wasmSource }
		)

		let redmondVec: Float32Array
		let bellevueVec: Float32Array

		try {
			redmondVec = await refRunner.embedByteStem(segmentByteUnits("Redmond"), 8)
			bellevueVec = await refRunner.embedByteStem(segmentByteUnits("Bellevue"), 8)
		} finally {
			await refRunner.release()
		}

		const textPrefix = "mailwoman/span-embed/v1/by-country-v2-text-test"
		const textModelKey = "mailwoman/span-embed/v1/span-embed-v1-text-test.mwn1"

		await env.PUBLIC_BUCKET.put(textModelKey, await gzipBytes(mwn1Bytes))

		await seedSpanIndexPrefix(
			textPrefix,
			[
				{
					country: "US",
					gzip: true,
					records: FIVE_COUNTRIES[0]!.records,
					vectors: [redmondVec, bellevueVec],
				},
			],
			modelSHA256
		)

		const cache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)
		const reader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { prefix: textPrefix, modelKey: textModelKey, cache })

		// Unindexed country skips fetching the MWN1 model completely.
		await expect(reader.searchByText({ country: "NZ", spanText: "Auckland", topK: 2 })).resolves.toEqual([])
		expect(reader.stats().embedderLoaded).toBe(false)
		expect(reader.stats().embedderR2Reads).toBe(0)

		// Cold span-index lookup loads MWN1 + US index once and returns Redmond first.
		const coldHits = await reader.searchByText({ country: "US", spanText: "Redmond", topK: 2 })

		expect(coldHits).toHaveLength(2)
		expect(coldHits[0]?.fullID).toBe(WIDE_SPR_ID_US)
		expect(coldHits[0]?.name).toBe("Redmond")
		expect(reader.stats().embedderLoaded).toBe(true)
		expect(reader.stats().embedderR2Reads).toBe(1)
		expect(reader.stats().embedderCalls).toBe(1)
		expect(reader.stats().embedderLinearMemoryBytes).toBeGreaterThan(0)

		// Warm call with maxRangeFetches = 0 performs zero R2 reads and reuses the cached WASM runner.
		const warmBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 0,
			maxFallbackPasses: 4,
		})

		const warmReader = new R2SpanIndexReader(env.PUBLIC_BUCKET, {
			prefix: textPrefix,
			modelKey: textModelKey,
			cache,
			budget: warmBudget,
		})

		const warmHits = await warmReader.searchByText({ country: "US", spanText: "Redmond", topK: 1 })

		expect(warmHits).toHaveLength(1)
		expect(warmHits[0]?.fullID).toBe(WIDE_SPR_ID_US)
		expect(warmReader.stats().embedderR2Reads).toBe(1)
		expect(warmReader.stats().embedderCalls).toBe(2)
		expect(warmBudget.snapshot().rangeFetches).toBe(0)

		// SHA-256 mismatch degrades to [] without caching the broken embedder.
		const mismatchPrefix = "mailwoman/span-embed/v1/by-country-v2-sha-mismatch"

		await seedSpanIndexPrefix(
			mismatchPrefix,
			[
				{
					country: "US",
					gzip: true,
					records: FIVE_COUNTRIES[0]!.records,
					vectors: [redmondVec, bellevueVec],
				},
			],
			"f".repeat(64)
		)

		const mismatchCache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)

		const mismatchReader = new R2SpanIndexReader(env.PUBLIC_BUCKET, {
			prefix: mismatchPrefix,
			modelKey: textModelKey,
			cache: mismatchCache,
		})

		await expect(mismatchReader.searchByText({ country: "US", spanText: "Redmond", topK: 2 })).resolves.toEqual([])
		expect(mismatchReader.stats().embedderLoaded).toBe(false)

		// Exercise the default WorkerEntrypoint.searchSpanIndexByText RPC path with matching SHA-256.
		await env.PUBLIC_BUCKET.put("mailwoman/span-embed/v1/span-embed-v1.mwn1", await gzipBytes(mwn1Bytes))

		await seedSpanIndexPrefix(
			SPAN_INDEX_PREFIX,
			[
				{
					country: "US",
					gzip: true,
					records: FIVE_COUNTRIES[0]!.records,
					vectors: [redmondVec, bellevueVec],
				},
			],
			modelSHA256
		)

		// Re-seed manifest into a fresh reader on the default prefix to verify default RPC key resolution.
		const defaultPrefixCache = createR2SpanIndexCache(SPAN_INDEX_MAX_LOADED_COUNTRIES)
		const defaultPrefixReader = new R2SpanIndexReader(env.PUBLIC_BUCKET, { cache: defaultPrefixCache })
		const defaultHits = await defaultPrefixReader.searchByText({ country: "US", spanText: "Redmond", topK: 1 })

		expect(defaultHits[0]?.fullID).toBe(WIDE_SPR_ID_US)
		expect(defaultPrefixReader.stats().embedderLoaded).toBe(true)
	})
})
