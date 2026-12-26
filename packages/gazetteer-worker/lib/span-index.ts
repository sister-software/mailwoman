// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * R2-backed per-country `RBQ1` + `RBM1` span-index search for `mailwoman-gazetteer`.
 *
 * Fetches `mailwoman/span-embed/v1/by-country-v2/manifest.json` from `PUBLIC_BUCKET`.
 * Loads `<cc>.rbq1` and `<cc>.meta.rbm1` objects lazily and inflates gzip bytes on read.
 *
 * Enforces `maxLoadedCountries = 4` (`<= 10.24 MiB` isolate LRU ceiling).
 *
 * Isolate state holds pure data only: no `R2Bucket` or `Promise` crosses requests.
 */

import type { R2Bucket, R2ObjectBody } from "@cloudflare/workers-types"
import { hexOf, sha256Bytes } from "@mailwoman/core/crypto/digest"
import type { WorkBudget, WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { ConsoleLogger } from "@mailwoman/logger"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import {
	createRaBitQRotation,
	openRaBitQIndex,
	openRaBitQMetadataSidecar,
	type RaBitQExpectedBinding,
	type RaBitQIndex,
	type RaBitQMetadataSidecar,
} from "@mailwoman/neural/rabitq"
import { defaultNeuralWASMSource } from "@mailwoman/neural/wasm/source"
import { WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import type {
	CountryRBQ1DirectoryManifest,
	CountryRBQ1IndexEntry,
} from "mailwoman/geocode/correction/learned-routing/scoped-index"

/**
 * Default R2 key prefix for the per-country v2 `RBQ1` + `RBM1` span index in `PUBLIC_BUCKET`.
 */
export const SPAN_INDEX_PREFIX = "mailwoman/span-embed/v1/by-country-v2"

/**
 * Default R2 key for the per-country v2 span-index manifest in `PUBLIC_BUCKET`.
 */
export const SPAN_INDEX_MANIFEST_KEY = `${SPAN_INDEX_PREFIX}/manifest.json`

/**
 * Default R2 key for the packed `span-embed-v1.mwn1` encoder weights in `PUBLIC_BUCKET`.
 */
const SPAN_EMBED_MODEL_KEY = "mailwoman/span-embed/v1/span-embed-v1.mwn1"

/**
 * Strict isolate LRU ceiling on resident country `RBQ1` + `RBM1` entries (`4` countries, `<= 10.24 MiB`).
 */
export const SPAN_INDEX_MAX_LOADED_COUNTRIES = 4

/**
 * Maximum uncompressed byte size admitted for one per-country `.rbq1` blob (`2 MiB`).
 */
export const SPAN_INDEX_MAX_COUNTRY_RBQ1_BYTES = 2 * 1024 * 1024

/**
 * Maximum uncompressed byte size admitted for one per-country `.meta.rbm1` sidecar (`2 MiB`).
 */
export const SPAN_INDEX_MAX_COUNTRY_SIDECAR_BYTES = 2 * 1024 * 1024

/**
 * Maximum uncompressed byte size admitted for `span-embed-v1.mwn1` (`16 MiB`).
 */
const SPAN_EMBED_MAX_MODEL_BYTES = 16 * 1024 * 1024

/**
 * Maximum `topK` results returned by one `searchSpanIndex` or `searchSpanIndexByText` RPC call.
 */
export const SPAN_INDEX_MAX_TOP_K = 64

/**
 * Maximum trimmed character length accepted by `searchSpanIndexByText`.
 */
const SPAN_INDEX_MAX_SPAN_TEXT_LENGTH = 512

const GZIP_MAGIC_0 = 0x1f
const GZIP_MAGIC_1 = 0x8b
const COUNTRY_CODE_RE = /^[A-Z]{2}$/u

/**
 * RPC query accepted by `GazetteerWorker.searchSpanIndex`.
 */
export interface SpanIndexSearchQuery {
	/**
	 * ISO 3166-1 alpha-2 country code whose per-country `RBQ1` + `RBM1` index is searched.
	 */
	readonly country: string
	/**
	 * Query embedding vector produced by `span-embed-v1.mwn1`.
	 */
	readonly queryVector: readonly number[] | Float32Array
	/**
	 * Maximum candidate hits to return (`1..64`).
	 */
	readonly topK: number
	/**
	 * Optional per-call `WorkBudget` ceilings (such as `maxRangeFetches`) overriding Worker defaults.
	 */
	readonly budget?: Partial<WorkBudget>
}

/**
 * RPC query accepted by `GazetteerWorker.searchSpanIndexByText`.
 *
 * Runs `span-embed-v1.mwn1` inside `mailwoman-gazetteer` and searches the country's
 * `RBQ1` + `RBM1` index in one service-binding RPC call.
 */
export interface SpanIndexTextSearchQuery {
	/**
	 * ISO 3166-1 alpha-2 country code whose per-country `RBQ1` + `RBM1` index is searched.
	 */
	readonly country: string
	/**
	 * Raw geographic span text encoded with `span-embed-v1.mwn1`.
	 */
	readonly spanText: string
	/**
	 * Maximum candidate hits to return (`1..64`).
	 */
	readonly topK: number
	/**
	 * Optional per-call `WorkBudget` ceilings (such as `maxRangeFetches`) overriding Worker defaults.
	 */
	readonly budget?: Partial<WorkBudget>
}

/**
 * One verified candidate hit with `RBM1` metadata returned by `GazetteerWorker.searchSpanIndex`.
 */
export interface SpanIndexSearchHit {
	readonly recordID: number
	readonly fullID: string
	readonly name: string
	readonly country: string | null
	readonly parentID: string | null
	readonly placetype: string | null
	readonly lat: number | null
	readonly lon: number | null
	readonly population: number | null
	readonly sourceLineage: string
	readonly score: number
}

/**
 * Resident LRU, embedder, and R2 read counters for {@link R2SpanIndexReader}.
 */
export interface SpanIndexCacheStats {
	readonly loadedCountryCount: number
	readonly maxLoadedCountries: number
	readonly loadedCountries: readonly string[]
	readonly loadedBlobBytes: number
	readonly loadedSidecarBytes: number
	readonly totalLoadedBytes: number
	readonly r2Reads: number
	readonly bytesRead: number
	readonly cacheHits: number
	readonly cacheMisses: number
	readonly evictions: number
	readonly embedderLoaded: boolean
	readonly embedderCalls: number
	readonly embedderR2Reads: number
	readonly embedderModelBytes: number
	readonly embedderLinearMemoryBytes: number
}

interface CachedCountrySpanIndex {
	readonly country: string
	readonly dim: number
	readonly index: RaBitQIndex
	readonly sidecar: RaBitQMetadataSidecar
	readonly blobByteLength: number
	readonly sidecarByteLength: number
}

interface CachedSpanEmbedder {
	readonly runner: WebNeuralWASMRunner
	readonly byteWindow: number
	readonly encoderSHA256: string
	readonly modelByteLength: number
	linearMemoryBytes: number
}

/**
 * Pure-data isolate cache for the per-country span-index manifest, resident LRU entries,
 * and lazily initialized `span-embed-v1.mwn1` WASM runner.
 *
 * Holds no `R2Bucket` binding and no in-flight `Promise` so requests stay isolated in `workerd`.
 */
export interface R2SpanIndexCache {
	manifest?: CountryRBQ1DirectoryManifest | null
	embedder: CachedSpanEmbedder | null
	readonly maxLoadedCountries: number
	readonly countries: Map<string, CachedCountrySpanIndex>
	readonly stats: {
		r2Reads: number
		bytesRead: number
		cacheHits: number
		cacheMisses: number
		evictions: number
		embedderCalls: number
		embedderR2Reads: number
	}
}

/**
 * Allocates an empty pure-data isolate cache for {@link R2SpanIndexReader}.
 */
export function createR2SpanIndexCache(maxLoadedCountries: number = SPAN_INDEX_MAX_LOADED_COUNTRIES): R2SpanIndexCache {
	return {
		embedder: null,
		maxLoadedCountries: Math.max(1, Math.trunc(maxLoadedCountries)),
		countries: new Map(),
		stats: {
			r2Reads: 0,
			bytesRead: 0,
			cacheHits: 0,
			cacheMisses: 0,
			evictions: 0,
			embedderCalls: 0,
			embedderR2Reads: 0,
		},
	}
}

/**
 * Reads resident cache residency, embedder state, and R2 read counters from `cache`.
 */
export function readR2SpanIndexCacheStats(cache: R2SpanIndexCache): SpanIndexCacheStats {
	let loadedBlobBytes = 0
	let loadedSidecarBytes = 0

	for (const entry of cache.countries.values()) {
		loadedBlobBytes += entry.blobByteLength
		loadedSidecarBytes += entry.sidecarByteLength
	}

	return {
		loadedCountryCount: cache.countries.size,
		maxLoadedCountries: cache.maxLoadedCountries,
		loadedCountries: [...cache.countries.keys()],
		loadedBlobBytes,
		loadedSidecarBytes,
		totalLoadedBytes: loadedBlobBytes + loadedSidecarBytes,
		r2Reads: cache.stats.r2Reads,
		bytesRead: cache.stats.bytesRead,
		cacheHits: cache.stats.cacheHits,
		cacheMisses: cache.stats.cacheMisses,
		evictions: cache.stats.evictions,
		embedderLoaded: cache.embedder != null,
		embedderCalls: cache.stats.embedderCalls,
		embedderR2Reads: cache.stats.embedderR2Reads,
		embedderModelBytes: cache.embedder?.modelByteLength ?? 0,
		embedderLinearMemoryBytes: cache.embedder?.linearMemoryBytes ?? 0,
	}
}

/**
 * Options for {@link R2SpanIndexReader}.
 */
export interface R2SpanIndexReaderOptions {
	readonly prefix?: string
	readonly modelKey?: string
	readonly maxLoadedCountries?: number
	readonly maxBlobBytes?: number
	readonly maxSidecarBytes?: number
	readonly maxModelBytes?: number
	readonly cache?: R2SpanIndexCache
	readonly budget?: WorkBudgetTracker
}

/**
 * Reads an R2 object body, inflating gzip-compressed objects transparently.
 *
 * `public-bucket.ts` uploads `.rbq1`, `.rbm1`, and `.mwn1` objects with `Content-Encoding: gzip`,
 * and Workers' R2 binding returns the stored bytes without auto-decompressing.
 */
export async function readMaybeGzipR2Bytes(object: R2ObjectBody): Promise<{
	readonly rawByteLength: number
	readonly decoded: Uint8Array<ArrayBuffer>
}> {
	const raw = new Uint8Array(await object.arrayBuffer())
	const isGzip = raw.byteLength >= 2 && raw[0] === GZIP_MAGIC_0 && raw[1] === GZIP_MAGIC_1

	if (!isGzip) {
		return { rawByteLength: raw.byteLength, decoded: raw }
	}

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(raw)
			controller.close()
		},
	}).pipeThrough(new DecompressionStream("gzip"))

	const decoded = new Uint8Array(await new Response(stream).arrayBuffer())

	return { rawByteLength: raw.byteLength, decoded }
}

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	return bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
		? (bytes as Uint8Array<ArrayBuffer>)
		: new Uint8Array(bytes)
}

function normalizeCountryCode(country: string): string | null {
	const cc = country.trim().toUpperCase()

	return COUNTRY_CODE_RE.test(cc) ? cc : null
}

/**
 * Request-scoped R2 reader answering top-K cosine searches over per-country `RBQ1` + `RBM1` artifacts.
 */
export class R2SpanIndexReader {
	readonly #bucket: R2Bucket
	readonly #prefix: string
	readonly #modelKey: string
	readonly #cache: R2SpanIndexCache
	readonly #maxBlobBytes: number
	readonly #maxSidecarBytes: number
	readonly #maxModelBytes: number
	readonly #budget: WorkBudgetTracker | null

	constructor(bucket: R2Bucket, options: R2SpanIndexReaderOptions = {}) {
		this.#bucket = bucket
		this.#prefix = (options.prefix ?? SPAN_INDEX_PREFIX).replace(/\/+$/u, "")
		this.#modelKey = options.modelKey ?? SPAN_EMBED_MODEL_KEY
		this.#cache = options.cache ?? createR2SpanIndexCache(options.maxLoadedCountries)
		this.#maxBlobBytes = options.maxBlobBytes ?? SPAN_INDEX_MAX_COUNTRY_RBQ1_BYTES
		this.#maxSidecarBytes = options.maxSidecarBytes ?? SPAN_INDEX_MAX_COUNTRY_SIDECAR_BYTES
		this.#maxModelBytes = options.maxModelBytes ?? SPAN_EMBED_MAX_MODEL_BYTES
		this.#budget = options.budget ?? null
	}

	/**
	 * Returns current LRU residency, embedder state, and R2 read counters for the backing cache.
	 */
	stats(): SpanIndexCacheStats {
		return readR2SpanIndexCacheStats(this.#cache)
	}

	/**
	 * Encodes `query.spanText` with `span-embed-v1.mwn1` and searches `query.country`.
	 *
	 * Checks the manifest first so unindexed countries incur zero model reads.
	 * Failed loads are never cached, and missing or corrupt artifacts degrade to `[]`.
	 */
	async searchByText(query: SpanIndexTextSearchQuery): Promise<SpanIndexSearchHit[]> {
		const cc = normalizeCountryCode(query.country)

		if (!cc) return []

		const topK = Math.min(SPAN_INDEX_MAX_TOP_K, Math.trunc(query.topK))

		if (!Number.isFinite(topK) || topK <= 0) return []

		const spanText = query.spanText.trim()

		if (!spanText || spanText.length > SPAN_INDEX_MAX_SPAN_TEXT_LENGTH) return []

		const manifest = await this.#loadManifest()

		if (!manifest?.entries[cc]) return []

		const embedder = await this.#loadEmbedder(manifest)

		if (!embedder) return []

		try {
			const queryVector = await embedder.runner.embedByteStem(segmentByteUnits(spanText), embedder.byteWindow)

			this.#cache.stats.embedderCalls += 1

			if (embedder.runner.diagnostics?.linearMemoryBytes) {
				embedder.linearMemoryBytes = embedder.runner.diagnostics.linearMemoryBytes
			}

			return await this.search({
				country: cc,
				queryVector,
				topK,
			})
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				{ err: error },
				`Degrading span-index text search for ${cc} after embedder failure`
			)

			return []
		}
	}

	async #loadEmbedder(manifest: CountryRBQ1DirectoryManifest): Promise<CachedSpanEmbedder | null> {
		const expectedSHA256 = manifest.encoderSHA256?.trim().toLowerCase() || ""
		const existing = this.#cache.embedder

		if (existing != null && (!expectedSHA256 || existing.encoderSHA256 === expectedSHA256)) {
			return existing
		}

		if (this.#budget && !this.#budget.allowRangeFetch()) {
			return null
		}

		let object: R2ObjectBody | null

		try {
			object = await this.#bucket.get(this.#modelKey)
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				{ err: error },
				`Transient R2 failure while reading span-embed model at ${this.#modelKey}`
			)

			return null
		}

		this.#cache.stats.r2Reads += 1
		this.#cache.stats.embedderR2Reads += 1

		if (!object) return null

		try {
			const { rawByteLength, decoded } = await readMaybeGzipR2Bytes(object)

			this.#cache.stats.bytesRead += rawByteLength

			if (decoded.byteLength > this.#maxModelBytes) {
				ConsoleLogger.prefix("gazetteer-worker").warn(
					`Skipping span-embed model at ${this.#modelKey}: ${decoded.byteLength} bytes exceeds ${this.#maxModelBytes}`
				)

				return null
			}

			const actualSHA256 = hexOf(await sha256Bytes(decoded))

			if (expectedSHA256 && actualSHA256 !== expectedSHA256) {
				ConsoleLogger.prefix("gazetteer-worker").warn(
					`Span-embed SHA-256 mismatch at ${this.#modelKey}: expected ${expectedSHA256}, got ${actualSHA256}`
				)

				return null
			}

			const parsed = readMWN1(decoded)
			const wasmSource = defaultNeuralWASMSource()

			const runner = await WebNeuralWASMRunner.fromBytes(
				decoded,
				wasmSource instanceof Uint8Array ? {} : { wasmModule: wasmSource }
			)

			// Stage weights before caching so load errors retry on the next call.
			const embeddingDim = await runner.outputWidth("embedding")

			if (!embeddingDim || embeddingDim <= 0) {
				await runner.release()

				ConsoleLogger.prefix("gazetteer-worker").warn(
					`Skipping span-embed model at ${this.#modelKey}: model declares no embedding output`
				)

				return null
			}

			const loaded: CachedSpanEmbedder = {
				runner,
				byteWindow: parsed.config.byteWindow,
				encoderSHA256: actualSHA256,
				modelByteLength: decoded.byteLength,
				linearMemoryBytes: runner.diagnostics?.linearMemoryBytes ?? 0,
			}

			this.#cache.embedder = loaded

			return loaded
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				{ err: error },
				`Degrading span-embed model load at ${this.#modelKey} after initialization failure`
			)

			return null
		}
	}

	/**
	 * Searches the per-country `RBQ1` + `RBM1` index for `query.country`.
	 *
	 * Uncached R2 fetches charge `WorkBudget.maxRangeFetches`.
	 * Warm LRU hits perform zero R2 reads and consume zero budget.
	 *
	 * Missing countries, spent budgets, and corrupted artifacts degrade to `[]`.
	 */
	async search(query: SpanIndexSearchQuery): Promise<SpanIndexSearchHit[]> {
		const cc = normalizeCountryCode(query.country)

		if (!cc) return []

		const topK = Math.min(SPAN_INDEX_MAX_TOP_K, Math.trunc(query.topK))

		if (!Number.isFinite(topK) || topK <= 0) return []

		const queryVector = query.queryVector

		if (!queryVector || !queryVector.length) return []

		const loaded = await this.#loadCountry(cc)

		if (!loaded) return []

		if (queryVector.length !== loaded.dim) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				`Span-index dimension mismatch for ${cc}: expected ${loaded.dim}, received ${queryVector.length}`
			)

			return []
		}

		const rawHits = loaded.index.search(queryVector, topK)
		const results: SpanIndexSearchHit[] = []

		for (const hit of rawHits) {
			const record = loaded.sidecar.getByOrdinal(hit.recordID)

			if (!record) continue

			results.push({
				recordID: hit.recordID,
				fullID: record.fullID,
				name: record.name,
				country: record.country ?? cc,
				parentID: record.parentID,
				placetype: record.placetype,
				lat: record.lat,
				lon: record.lon,
				population: record.population,
				sourceLineage: record.sourceLineage,
				score: hit.score,
			})
		}

		return results
	}

	async #loadManifest(): Promise<CountryRBQ1DirectoryManifest | null> {
		if (this.#cache.manifest !== undefined) {
			return this.#cache.manifest
		}

		if (this.#budget && !this.#budget.allowRangeFetch()) {
			return null
		}

		const manifestKey = `${this.#prefix}/manifest.json`
		let object: R2ObjectBody | null

		try {
			object = await this.#bucket.get(manifestKey)
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				{ err: error },
				`Transient R2 failure while reading span-index manifest at ${manifestKey}`
			)

			return null
		}

		this.#cache.stats.r2Reads += 1

		if (!object) {
			this.#cache.manifest = null

			return null
		}

		try {
			const { rawByteLength, decoded } = await readMaybeGzipR2Bytes(object)

			this.#cache.stats.bytesRead += rawByteLength

			const parsed = parseJSONStrict<CountryRBQ1DirectoryManifest>(
				new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(decoded)
			)

			if (
				!parsed ||
				typeof parsed !== "object" ||
				typeof parsed.schemaVersion !== "number" ||
				parsed.schemaVersion < 2 ||
				!parsed.entries ||
				typeof parsed.entries !== "object"
			) {
				ConsoleLogger.prefix("gazetteer-worker").warn(`Ignoring invalid span-index manifest at ${manifestKey}`)

				return null
			}

			this.#cache.manifest = parsed

			return parsed
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				{ err: error },
				`Failed to decode span-index manifest at ${manifestKey}`
			)

			return null
		}
	}

	async #loadCountry(cc: string): Promise<CachedCountrySpanIndex | null> {
		const cached = this.#cache.countries.get(cc)

		if (cached != null) {
			// Refresh LRU position on cache hit without charging R2 or WorkBudget.
			this.#cache.countries.delete(cc)
			this.#cache.countries.set(cc, cached)
			this.#cache.stats.cacheHits += 1

			return cached
		}

		const manifest = await this.#loadManifest()

		if (!manifest) return null

		const entry: CountryRBQ1IndexEntry | undefined = manifest.entries[cc]

		if (!entry) return null

		if (
			entry.blobByteLength > this.#maxBlobBytes ||
			!entry.sidecarFile ||
			!entry.sidecarSHA256 ||
			entry.sidecarByteLength == null ||
			entry.sidecarByteLength > this.#maxSidecarBytes
		) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				`Skipping span-index entry for ${cc}: missing sidecar metadata or size exceeds worker ceiling`
			)

			return null
		}

		if (this.#budget && !this.#budget.allowRangeFetch()) {
			return null
		}

		const blobKey = `${this.#prefix}/${entry.file}`
		const blobObject = await this.#bucket.get(blobKey)

		this.#cache.stats.r2Reads += 1

		if (!blobObject) return null

		if (this.#budget && !this.#budget.allowRangeFetch()) {
			return null
		}

		const sidecarKey = `${this.#prefix}/${entry.sidecarFile}`
		const sidecarObject = await this.#bucket.get(sidecarKey)

		this.#cache.stats.r2Reads += 1

		if (!sidecarObject) return null

		try {
			const [blobRead, sidecarRead] = await Promise.all([
				readMaybeGzipR2Bytes(blobObject),
				readMaybeGzipR2Bytes(sidecarObject),
			])

			this.#cache.stats.bytesRead += blobRead.rawByteLength + sidecarRead.rawByteLength

			const blobBytes = blobRead.decoded
			const sidecarBytes = sidecarRead.decoded

			if (blobBytes.byteLength !== entry.blobByteLength || blobBytes.byteLength > this.#maxBlobBytes) {
				ConsoleLogger.prefix("gazetteer-worker").warn(
					`RBQ1 byte length mismatch for ${cc}: expected ${entry.blobByteLength}, got ${blobBytes.byteLength}`
				)

				return null
			}

			if (sidecarBytes.byteLength !== entry.sidecarByteLength || sidecarBytes.byteLength > this.#maxSidecarBytes) {
				ConsoleLogger.prefix("gazetteer-worker").warn(
					`RBM1 sidecar byte length mismatch for ${cc}: expected ${entry.sidecarByteLength}, got ${sidecarBytes.byteLength}`
				)

				return null
			}

			const actualBlobSHA = hexOf(await sha256Bytes(toArrayBufferView(blobBytes)))

			if (actualBlobSHA !== entry.blobSHA256) {
				ConsoleLogger.prefix("gazetteer-worker").warn(
					`RBQ1 SHA-256 mismatch for ${cc}: expected ${entry.blobSHA256}, got ${actualBlobSHA}`
				)

				return null
			}

			const [sidecar, rotation] = await Promise.all([
				openRaBitQMetadataSidecar(sidecarBytes, {
					recordCount: entry.recordCount,
					sourceSnapshotHash: entry.sourceSnapshotHash,
					expectedSHA256: entry.sidecarSHA256,
				}),
				createRaBitQRotation(entry.dim, entry.rotationSeed),
			])

			const expectedBinding: RaBitQExpectedBinding = {
				encoderVersion: entry.encoderVersion,
				normalizerVersion: entry.normalizerVersion,
				rotationSeedHash: entry.rotationSeedHash,
				bitDepth: entry.bitDepth,
				sourceSnapshotHash: entry.sourceSnapshotHash,
				dim: entry.dim,
			}

			const index = openRaBitQIndex(blobBytes, expectedBinding, rotation)

			const loaded: CachedCountrySpanIndex = {
				country: cc,
				dim: entry.dim,
				index,
				sidecar,
				blobByteLength: blobBytes.byteLength,
				sidecarByteLength: sidecarBytes.byteLength,
			}

			while (this.#cache.countries.size >= this.#cache.maxLoadedCountries) {
				const oldestKey = this.#cache.countries.keys().next().value

				if (oldestKey == null) break

				this.#cache.countries.delete(oldestKey)
				this.#cache.stats.evictions += 1
			}

			this.#cache.countries.set(cc, loaded)
			this.#cache.stats.cacheMisses += 1

			return loaded
		} catch (error) {
			ConsoleLogger.prefix("gazetteer-worker").warn(
				{ err: error },
				`Degrading span-index search for ${cc} after artifact verification failure`
			)

			return null
		}
	}
}
