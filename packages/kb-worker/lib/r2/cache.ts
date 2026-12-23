// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure-data isolate cache and R2 range-chunk reader for knowledge-base SQLite indexes.
 *
 * Keeps only byte chunks, byte lengths, and ETags across requests.
 * Every `R2Bucket` call executes inside the caller's active request context, and an ETag
 * change on R2 flushes cached chunks so a fresh docs deploy never mixes old and new pages.
 */

/**
 * Metadata subset returned by R2 `head()` needed to track index size and ETag changes.
 */
export interface KBR2Head {
	readonly size: number
	readonly etag?: string
	readonly httpEtag?: string
}

/**
 * Range-body subset returned by R2 `get()` needed to read fixed-size SQLite chunks.
 */
export interface KBR2Body {
	readonly etag?: string
	readonly httpEtag?: string
	arrayBuffer(): Promise<ArrayBuffer>
}

/**
 * Minimal R2 bucket surface needed by {@link KBIndexCache} and {@link readCachedChunk}.
 */
export interface KBR2Bucket {
	head(key: string): Promise<KBR2Head | null>
	get(key: string, options?: { range?: { offset: number; length: number } }): Promise<KBR2Body | null>
}

/**
 * Documentation locales published as `kb/<locale>/search-index.db` in R2.
 */
export const SUPPORTED_KB_LOCALES = [
	"en",
	"de",
	"es",
	"fr",
	"it",
	"pt-BR",
	"ar",
	"zh-Hans",
	"zh-Hant",
	"ja",
	"ko",
] as const

/**
 * One supported knowledge-base documentation locale.
 */
export type KBLocale = (typeof SUPPORTED_KB_LOCALES)[number]

const SUPPORTED_LOCALE_SET: ReadonlySet<string> = new Set(SUPPORTED_KB_LOCALES)

const DEFAULT_KB_CHUNK_BYTES = 65_536
const DEFAULT_KB_MAX_CHUNKS = 64
const DEFAULT_KB_HEAD_TTL_MS = 60_000

/**
 * Reports whether `value` matches a published knowledge-base locale.
 */
export function isSupportedKBLocale(value: string): value is KBLocale {
	return SUPPORTED_LOCALE_SET.has(value)
}

/**
 * Returns the R2 object key holding the uncompressed SQLite search index for `locale`.
 */
export function kbIndexKey(locale: KBLocale): string {
	return `kb/${locale}/search-index.db`
}

/**
 * Raised when the requested locale's search index object is absent from the R2 bucket.
 */
export class KBIndexAbsentError extends Error {
	readonly locale: KBLocale
	readonly key: string

	constructor(locale: KBLocale) {
		const key = kbIndexKey(locale)

		super(`Knowledge-base index ${key} is absent from R2`)
		this.name = "KBIndexAbsentError"
		this.locale = locale
		this.key = key
	}
}

/**
 * Options configuring {@link KBIndexCache}.
 */
export interface KBIndexCacheOptions {
	chunkBytes?: number
	maxChunksPerLocale?: number
	headTTLMs?: number
	nowMs?: () => number
}

/**
 * Mutable pure-data state for one locale's cached R2 SQLite file.
 */
export interface KBIndexCacheEntry {
	readonly locale: KBLocale
	readonly key: string
	readonly chunkBytes: number
	readonly maxChunks: number
	size: number | null
	etag: string | null
	checkedAt: number
	readonly chunks: Map<number, Uint8Array>
}

/**
 * Per-isolate pure-data cache shared across knowledge-base requests.
 *
 * Holds no `R2Bucket` binding and no in-flight `Promise`.
 */
export class KBIndexCache {
	readonly #entries = new Map<KBLocale, KBIndexCacheEntry>()
	readonly #chunkBytes: number
	readonly #maxChunks: number
	readonly #headTTLMs: number
	readonly #nowMs: () => number

	constructor(options: KBIndexCacheOptions = {}) {
		this.#chunkBytes = Math.max(4096, Math.trunc(options.chunkBytes ?? DEFAULT_KB_CHUNK_BYTES))
		this.#maxChunks = Math.max(1, Math.trunc(options.maxChunksPerLocale ?? DEFAULT_KB_MAX_CHUNKS))
		this.#headTTLMs = Math.max(0, Math.trunc(options.headTTLMs ?? DEFAULT_KB_HEAD_TTL_MS))
		this.#nowMs = options.nowMs ?? (() => Date.now())
	}

	/**
	 * Returns the pure-data cache entry for `locale`, creating an empty entry on first access.
	 */
	entry(locale: KBLocale): KBIndexCacheEntry {
		let existing = this.#entries.get(locale)

		if (!existing) {
			existing = {
				locale,
				key: kbIndexKey(locale),
				chunkBytes: this.#chunkBytes,
				maxChunks: this.#maxChunks,
				size: null,
				etag: null,
				checkedAt: 0,
				chunks: new Map(),
			}

			this.#entries.set(locale, existing)
		}

		return existing
	}

	/**
	 * Ensures `locale`'s byte length and ETag are populated and reasonably fresh.
	 *
	 * Clears cached chunks when R2 reports a different ETag or size after a docs redeploy.
	 * Throws {@link KBIndexAbsentError} when R2 holds no object at `kb/<locale>/search-index.db`.
	 */
	async ensureMetadata(bucket: KBR2Bucket, locale: KBLocale): Promise<KBIndexCacheEntry> {
		const entry = this.entry(locale)
		const now = this.#nowMs()

		if (entry.size !== null && now - entry.checkedAt < this.#headTTLMs) {
			return entry
		}

		const head = await bucket.head(entry.key)

		if (!head) {
			entry.size = null
			entry.etag = null
			entry.checkedAt = 0
			entry.chunks.clear()

			throw new KBIndexAbsentError(locale)
		}

		const nextEtag = head.httpEtag ?? head.etag ?? null

		if (entry.size !== head.size || (entry.etag !== null && nextEtag !== null && entry.etag !== nextEtag)) {
			entry.chunks.clear()
		}

		entry.size = head.size
		entry.etag = nextEtag
		entry.checkedAt = now

		return entry
	}

	/**
	 * Drops all cached chunks and metadata for every locale.
	 */
	clear(): void {
		for (const entry of this.#entries.values()) {
			entry.chunks.clear()
			entry.size = null
			entry.etag = null
			entry.checkedAt = 0
		}

		this.#entries.clear()
	}
}

/**
 * Fetches one fixed-size chunk from `entry.chunks` or R2, coalescing duplicate
 * reads within a single request via `inFlight`.
 */
export async function readCachedChunk(
	entry: KBIndexCacheEntry,
	bucket: KBR2Bucket,
	chunkIndex: number,
	inFlight: Map<number, Promise<Uint8Array>>
): Promise<Uint8Array> {
	const cached = entry.chunks.get(chunkIndex)

	if (cached) {
		entry.chunks.delete(chunkIndex)
		entry.chunks.set(chunkIndex, cached)

		return cached
	}

	const pending = inFlight.get(chunkIndex)

	if (pending) return pending

	const fetchChunk = (async (): Promise<Uint8Array> => {
		if (entry.size === null) {
			throw new KBIndexAbsentError(entry.locale)
		}

		const offset = chunkIndex * entry.chunkBytes
		const length = Math.min(entry.chunkBytes, entry.size - offset)
		const object = await bucket.get(entry.key, { range: { offset, length } })

		if (!object) {
			entry.chunks.clear()
			entry.size = null
			entry.etag = null
			entry.checkedAt = 0

			throw new KBIndexAbsentError(entry.locale)
		}

		const nextEtag = object.httpEtag ?? object.etag ?? null

		if (entry.etag !== null && nextEtag !== null && entry.etag !== nextEtag) {
			entry.chunks.clear()
			entry.etag = nextEtag
		}

		const bytes = new Uint8Array(await object.arrayBuffer())

		if (bytes.byteLength !== length) {
			throw new Error(`R2 range ${offset}+${length} for ${entry.key} returned ${bytes.byteLength} bytes`)
		}

		entry.chunks.set(chunkIndex, bytes)

		while (entry.chunks.size > entry.maxChunks) {
			const oldestKey = entry.chunks.keys().next().value

			if (typeof oldestKey !== "number") break

			entry.chunks.delete(oldestKey)
		}

		return bytes
	})()

	inFlight.set(chunkIndex, fetchChunk)

	try {
		return await fetchChunk
	} finally {
		if (inFlight.get(chunkIndex) === fetchChunk) {
			inFlight.delete(chunkIndex)
		}
	}
}
