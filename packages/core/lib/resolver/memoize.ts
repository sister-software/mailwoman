// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bounded in-process memoization for `ResolverBackend.findPlace`.
 *
 * Each entry is keyed by the canonical serialization of the full query value,
 * so two queries that differ in any field map to distinct keys.
 * A query is admitted to the cache only on its second occurrence within a bounded history window,
 * following Lucene's UsageTrackingQueryCachingPolicy, so one-off lookups never evict repeated entries.
 *
 * Cached entries are bounded by entry count with least-recently-used eviction.
 * Every stored or returned candidate list is cloned so downstream mutations cannot corrupt cached results.
 */

import { canonicalJSON } from "@mailwoman/sdk/values/json"

import type { ResolvedPlace, ResolverBackend } from "#resolver/types"

/**
 * Default maximum number of cached `findPlace` query entries retained before LRU eviction.
 *
 * Calibrated with {@linkcode DEFAULT_RESOLVER_CACHE_MAX_HISTORY} so V8 `heapUsed` stays within the 16
 * MiB budget at saturation (measured in `docs/engineering/reference/runtime-mask-profile.mdx`).
 */
export const DEFAULT_RESOLVER_CACHE_MAX_ENTRIES = 2048

/**
 * Default maximum number of first-occurrence query keys retained in the admission history window.
 */
export const DEFAULT_RESOLVER_CACHE_MAX_HISTORY = 16_384

/**
 * Configuration options for {@link ResolverLookupCache} and {@link memoizeResolverBackend}.
 */
export interface ResolverLookupCacheOptions {
	/**
	 * Maximum cached query entries retained before least-recently-used eviction.
	 *
	 * `0` disables caching while preserving the wrapper interface.
	 *
	 * @defaultValue {@linkcode DEFAULT_RESOLVER_CACHE_MAX_ENTRIES}
	 */
	maxEntries?: number

	/**
	 * Maximum first-occurrence query keys tracked for second-occurrence admission.
	 *
	 * @defaultValue {@linkcode DEFAULT_RESOLVER_CACHE_MAX_HISTORY}
	 */
	maxHistory?: number
}

/**
 * Point-in-time counters and occupancy of a {@link ResolverLookupCache}.
 */
export interface ResolverLookupCacheStats {
	entries: number
	history: number
	maxEntries: number
	maxHistory: number
	hits: number
	misses: number
	admissions: number
	evictions: number
}

/**
 * A {@link ResolverBackend} wrapped with bounded `findPlace` memoization and explicit cache invalidation.
 */
export type MemoizedResolverBackend<T extends ResolverBackend = ResolverBackend> = T & {
	readonly cache: ResolverLookupCache
	clearCache(): void
}

function resolveCap(value: number | undefined, fallback: number, name: string): number {
	const resolved = value ?? fallback

	if (!Number.isInteger(resolved) || resolved < 0) {
		throw new RangeError(`${name} must be a non-negative integer; received ${String(resolved)}.`)
	}

	return resolved
}

/**
 * Serializes a `findPlace` query value into a deterministic cache key covering every defined field.
 *
 * Property order doesn't affect the key.
 * Array order, value types, and every distinct field produce distinct keys.
 */
export function serializeFindPlaceQuery(query: object): string {
	return canonicalJSON(query)
}

function cloneResolvedPlace<R extends ResolvedPlace>(place: R): R {
	const cloned: R = { ...place }

	if (place.bbox) {
		cloned.bbox = { ...place.bbox }
	}

	if (place.outcomes) {
		cloned.outcomes = place.outcomes.map((membership) => ({
			...membership,
			sources: [...membership.sources],
		}))
	}

	if (place.match) {
		cloned.match = { ...place.match }
	}

	return cloned
}

function cloneResolvedPlaces<R extends ResolvedPlace>(places: readonly R[]): R[] {
	return places.map((place) => cloneResolvedPlace(place))
}

/**
 * Bounded LRU cache for administrative `findPlace` lookups with second-occurrence admission.
 *
 * The first occurrence of a query key is recorded only in a bounded history window.
 * A second occurrence while that key remains in the history window promotes the lookup's result
 * into the LRU cache, evicting the least recently used entry when `maxEntries` is reached.
 */
export class ResolverLookupCache {
	readonly #maxEntries: number
	readonly #maxHistory: number
	readonly #entries = new Map<string, ResolvedPlace[]>()
	readonly #history = new Set<string>()
	#hits = 0
	#misses = 0
	#admissions = 0
	#evictions = 0

	constructor(options: ResolverLookupCacheOptions = {}) {
		this.#maxEntries = resolveCap(options.maxEntries, DEFAULT_RESOLVER_CACHE_MAX_ENTRIES, "maxEntries")
		this.#maxHistory = resolveCap(options.maxHistory, DEFAULT_RESOLVER_CACHE_MAX_HISTORY, "maxHistory")
	}

	/**
	 * Number of cached query entries currently retained.
	 */
	get size(): number {
		return this.#entries.size
	}

	/**
	 * Number of first-occurrence query keys currently retained in the admission history window.
	 */
	get historySize(): number {
		return this.#history.size
	}

	/**
	 * Returns cached candidates for `query` on a hit, or invokes `fetch` on a miss.
	 *
	 * On a miss, the result is admitted to the cache on the key's second occurrence
	 * within the bounded history window.
	 * Errors thrown by `fetch` propagate without modifying cache or history state.
	 */
	async lookup<Q extends object, R extends ResolvedPlace>(query: Q, fetch: (query: Q) => Promise<R[]>): Promise<R[]> {
		const key = serializeFindPlaceQuery(query)
		const cached = this.#entries.get(key)

		if (cached != null) {
			this.#entries.delete(key)
			this.#entries.set(key, cached)
			this.#hits += 1

			return cloneResolvedPlaces(cached) as R[]
		}

		this.#misses += 1
		const result = await fetch(query)

		if (this.#maxEntries === 0) return result

		if (this.#history.has(key)) {
			this.#history.delete(key)

			if (this.#entries.size >= this.#maxEntries) {
				const oldest = this.#entries.keys().next().value

				if (oldest != null) {
					this.#entries.delete(oldest)
					this.#evictions += 1
				}
			}

			this.#entries.set(key, cloneResolvedPlaces(result))
			this.#admissions += 1
		} else if (this.#maxHistory > 0) {
			if (this.#history.size >= this.#maxHistory) {
				const oldest = this.#history.keys().next().value

				if (oldest != null) {
					this.#history.delete(oldest)
				}
			}

			this.#history.add(key)
		}

		return result
	}

	/**
	 * Evicts every cached lookup result and clears the admission history window.
	 *
	 * Call this whenever the underlying gazetteer database reloads or swaps generations.
	 */
	clear(): void {
		this.#entries.clear()
		this.#history.clear()
	}

	/**
	 * Returns current occupancy and lookup counters.
	 */
	stats(): ResolverLookupCacheStats {
		return {
			entries: this.#entries.size,
			history: this.#history.size,
			maxEntries: this.#maxEntries,
			maxHistory: this.#maxHistory,
			hits: this.#hits,
			misses: this.#misses,
			admissions: this.#admissions,
			evictions: this.#evictions,
		}
	}
}

/**
 * Wraps a {@link ResolverBackend} so `findPlace` calls pass through a bounded {@link ResolverLookupCache}.
 *
 * All other methods (`ancestors`, `place`, `missingOutcomeTables`, `artifactCoverage`)
 * delegate unchanged to `backend`.
 * When `backend` implements `Disposable`, disposing the wrapper clears the cache before disposing `backend`.
 */
export function memoizeResolverBackend<T extends ResolverBackend>(
	backend: T,
	cacheOrOptions?: ResolverLookupCache | ResolverLookupCacheOptions
): MemoizedResolverBackend<T> {
	const cache = cacheOrOptions instanceof ResolverLookupCache ? cacheOrOptions : new ResolverLookupCache(cacheOrOptions)

	const clearCache = (): void => {
		cache.clear()
	}

	const memoizedFindPlace: T["findPlace"] = (query) => cache.lookup(query, (incoming) => backend.findPlace(incoming))

	const hasDispose = Symbol.dispose in backend && typeof (backend as Partial<Disposable>)[Symbol.dispose] === "function"

	const dispose = (): void => {
		cache.clear()
		;(backend as Partial<Disposable>)[Symbol.dispose]?.()
	}

	return new Proxy(backend, {
		get(target, prop, receiver) {
			if (prop === "findPlace") return memoizedFindPlace

			if (prop === "cache") return cache

			if (prop === "clearCache") return clearCache

			if (prop === Symbol.dispose && hasDispose) return dispose

			const value = Reflect.get(target, prop, receiver)

			return typeof value === "function" ? value.bind(target) : value
		},
		has(target, prop) {
			if (prop === "cache" || prop === "clearCache") return true

			return Reflect.has(target, prop)
		},
	}) as MemoizedResolverBackend<T>
}

/**
 * Reports whether `backend` was wrapped by {@link memoizeResolverBackend}.
 */
export function isMemoizedResolverBackend(backend: unknown): backend is MemoizedResolverBackend {
	return (
		backend != null &&
		typeof backend === "object" &&
		"cache" in backend &&
		backend.cache instanceof ResolverLookupCache &&
		"clearCache" in backend &&
		typeof backend.clearCache === "function"
	)
}

/**
 * Clears the lookup cache on `backend` when it was wrapped by {@link memoizeResolverBackend}.
 *
 * No-op for an uncached backend.
 */
export function clearResolverBackendCache(backend: unknown): void {
	if (isMemoizedResolverBackend(backend)) {
		backend.clearCache()
	}
}
