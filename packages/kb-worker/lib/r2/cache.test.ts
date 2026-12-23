// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	isSupportedKBLocale,
	KBIndexAbsentError,
	KBIndexCache,
	kbIndexKey,
	type KBR2Bucket,
	readCachedChunk,
} from "#r2/cache"

interface FakeObject {
	bytes: Uint8Array
	etag: string
}

function makeFakeBucket(objects: Map<string, FakeObject>) {
	let headCalls = 0
	let getCalls = 0

	const bucket: KBR2Bucket = {
		async head(key: string) {
			headCalls++
			const object = objects.get(key)

			return object ? { size: object.bytes.byteLength, etag: object.etag, httpEtag: object.etag } : null
		},
		async get(key: string, options?: { range?: { offset: number; length: number } }) {
			getCalls++
			const object = objects.get(key)

			if (!object) return null

			const offset = options?.range?.offset ?? 0
			const length = options?.range?.length ?? object.bytes.byteLength
			const slice = object.bytes.slice(offset, offset + length)

			return {
				etag: object.etag,
				httpEtag: object.etag,
				async arrayBuffer() {
					return slice.buffer
				},
			}
		},
	}

	return {
		bucket,
		counts: () => ({ headCalls, getCalls }),
	}
}

describe("kbIndexKey and isSupportedKBLocale", () => {
	test("maps supported locales to their R2 key and rejects unknown locales", () => {
		expect(isSupportedKBLocale("en")).toBe(true)
		expect(isSupportedKBLocale("pt-BR")).toBe(true)
		expect(isSupportedKBLocale("zh-Hans")).toBe(true)
		expect(isSupportedKBLocale("xx")).toBe(false)
		expect(kbIndexKey("en")).toBe("kb/en/search-index.db")
		expect(kbIndexKey("ja")).toBe("kb/ja/search-index.db")
	})
})

describe("KBIndexCache", () => {
	test("caches chunks with LRU eviction and flushes when the R2 ETag changes", async () => {
		let now = 1000

		const objects = new Map<string, FakeObject>([
			["kb/en/search-index.db", { bytes: new Uint8Array(12_288).map((_v, i) => i % 251), etag: '"v1"' }],
		])

		const { bucket, counts } = makeFakeBucket(objects)
		const cache = new KBIndexCache({ chunkBytes: 4096, maxChunksPerLocale: 2, headTTLMs: 10_000, nowMs: () => now })
		const inFlight = new Map<number, Promise<Uint8Array>>()

		const entry = await cache.ensureMetadata(bucket, "en")
		expect(entry.size).toBe(12_288)
		expect(counts().headCalls).toBe(1)

		// Within headTTLMs, ensureMetadata doesn't re-issue R2 HEAD.
		now += 5000
		await cache.ensureMetadata(bucket, "en")
		expect(counts().headCalls).toBe(1)

		const first = await readCachedChunk(entry, bucket, 0, inFlight)
		const cachedFirst = await readCachedChunk(entry, bucket, 0, inFlight)
		expect(cachedFirst).toBe(first)
		expect(counts().getCalls).toBe(1)

		// Chunks 1 and 2 evict chunk 0 under maxChunksPerLocale = 2.
		await readCachedChunk(entry, bucket, 1, inFlight)
		await readCachedChunk(entry, bucket, 2, inFlight)
		expect([...entry.chunks.keys()]).toEqual([1, 2])

		// After TTL expiry with a new ETag, stale chunks are cleared.
		objects.set("kb/en/search-index.db", { bytes: new Uint8Array(12_288).fill(7), etag: '"v2"' })
		now += 15_000
		await cache.ensureMetadata(bucket, "en")
		expect(entry.chunks.size).toBe(0)
		expect(entry.etag).toBe('"v2"')
	})

	test("throws KBIndexAbsentError when the object is missing from R2", async () => {
		const { bucket } = makeFakeBucket(new Map())
		const cache = new KBIndexCache()

		await expect(cache.ensureMetadata(bucket, "fr")).rejects.toBeInstanceOf(KBIndexAbsentError)
	})
})
