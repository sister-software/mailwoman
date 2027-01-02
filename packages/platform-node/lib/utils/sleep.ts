// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { setTimeout } from "node:timers/promises"

/**
 * Resolve after `milliseconds`, or reject with the signal's reason when `signal`
 * aborts first — a backoff step, a politeness pause between requests.
 */
export function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
	return setTimeout(milliseconds, undefined, { signal })
}

/**
 * Given a callback, attempt to run it up to `attempts` times.
 *
 * @param attempts Maximum number of tries before the last error is rethrown.
 * @param callback The operation to attempt.
 *
 * @returns The callback's result from the first successful attempt.
 */
export async function tryWithBackoff<T>(
	attempts: number,
	callback: () => T | Promise<T>,
	signal?: AbortSignal
): Promise<T> {
	let lastError: unknown

	for (let i = 0; i < attempts; i++) {
		try {
			const result = await callback()

			return result
		} catch (error) {
			lastError = error
		}

		if (i < attempts - 1) {
			const delay = Math.floor(Math.random() * 1000) + 1000 * (i + 1)

			await sleep(delay, signal)
		}
	}

	throw lastError
}
