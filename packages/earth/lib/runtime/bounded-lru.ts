// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bounded LRU map insert helpers for Earth's in-memory caches and React state maps.
 */

/**
 * Inserts or refreshes `key` at the most-recently-used position in `cache`
 * and evicts the oldest entries past `maxEntries`.
 */
export function setBoundedLRU<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number): void {
	const limit = Math.max(1, Math.floor(maxEntries))

	cache.delete(key)
	cache.set(key, value)

	while (cache.size > limit) {
		const oldest = cache.keys().next().value

		if (oldest === undefined) break
		cache.delete(oldest)
	}
}

/**
 * Returns a copy of `prev` with `key` moved to most-recently-used position
 * and oldest entries evicted past `maxEntries`.
 */
export function putBoundedLRU<K, V>(prev: ReadonlyMap<K, V>, key: K, value: V, maxEntries: number): Map<K, V> {
	const next = new Map(prev)

	setBoundedLRU(next, key, value, maxEntries)

	return next
}
