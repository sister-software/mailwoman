// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure immutable LRU insert helper for React state maps such as Earth's polygon geometry cache.
 */

/**
 * Returns a copy of `prev` with `key` moved to most-recently-used position
 * and oldest entries evicted past `maxEntries`.
 */
export function putBoundedLRU<K, V>(prev: ReadonlyMap<K, V>, key: K, value: V, maxEntries: number): Map<K, V> {
	const limit = Math.max(1, Math.floor(maxEntries))
	const next = new Map(prev)

	next.delete(key)
	next.set(key, value)

	while (next.size > limit) {
		const oldest = next.keys().next().value

		if (oldest === undefined) break
		next.delete(oldest)
	}

	return next
}
