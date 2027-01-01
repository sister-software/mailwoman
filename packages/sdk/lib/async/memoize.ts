// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 * Zero-dependency resettable promise memoization for lazy async loaders.
 */

/**
 * Memoizes a zero-argument async load as its in-flight promise, so concurrent callers share one call.
 *
 * A resolved value stays cached.
 * A rejection clears the memo, so the next call loads again rather than receiving
 * the same failure for the rest of the process or page.
 */
export function memoizeResettable<T>(load: () => Promise<T>): () => Promise<T> {
	let pending: Promise<T> | null = null

	return () => {
		if (!pending) {
			pending = Promise.resolve()
				.then(load)
				.catch((error: unknown) => {
					pending = null

					throw error
				})
		}

		return pending
	}
}
