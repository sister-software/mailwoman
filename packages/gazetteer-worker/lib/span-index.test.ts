// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { hexOf, sha256Bytes } from "@mailwoman/core/crypto/digest"
import { WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	buildRaBitQIndex,
	computeRaBitQSidecarSHA256,
	createRaBitQRotation,
	encodeRaBitQMetadataSidecar,
	type RaBitQMetadataRecord,
} from "@mailwoman/neural/rabitq"
import { env, exports } from "cloudflare:workers"
import type {
	CountryRBQ1DirectoryManifest,
	CountryRBQ1IndexEntry,
} from "mailwoman/geocode/correction/learned-routing/scoped-index"
import { beforeAll, describe, expect, test } from "vitest"

import {
	createR2SpanIndexCache,
	R2SpanIndexReader,
	SPAN_INDEX_MANIFEST_KEY,
	SPAN_INDEX_MAX_LOADED_COUNTRIES,
	SPAN_INDEX_PREFIX,
} from "#span-index"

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

async function seedSpanIndexPrefix(prefix: string, specs: readonly CountryFixtureSpec[]): Promise<void> {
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
		encoderSHA256: "b".repeat(64),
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
})
