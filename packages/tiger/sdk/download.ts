// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Uses `streamToDisk` over raw `fetch` rather than `APIClient` so multi-gigabyte
 *   TIGER/Line archives stream straight to disk without response caching.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { verifyZipIntegrity } from "@mailwoman/platform-node/fs/zip"
import type { ClockLike } from "@mailwoman/sdk/async/clock"
import { streamToDisk } from "@mailwoman/transport/stream-to-disk"
import type { PathBuilderLike } from "path-ts"

/**
 * Default retry budget for one TIGER archive download, including the initial attempt.
 */
const TIGER_ARCHIVE_MAX_ATTEMPTS = 5

/**
 * Base exponential backoff delay in milliseconds when census.gov omits `Retry-After`.
 */
const TIGER_ARCHIVE_BASE_DELAY_MS = 2000

/**
 * Download `url` to `dest` unless a valid copy is already there.
 *
 * Retries HTTP 429, 408, 5xx, and transport failures, honoring `Retry-After` when present
 * and falling back to bounded exponential backoff with equal jitter.
 *
 * "Valid" means every member's CRC-32 checks out.
 * An interrupted download otherwise leaves a plausible file that fails later inside ogr2ogr.
 */
export async function downloadIfNeeded(
	url: string,
	dest: PathBuilderLike,
	options: {
		maxAttempts?: number
		baseDelayMs?: number
		maxDelayMs?: number
		clock?: ClockLike
		random?: () => number
	} = {}
): Promise<boolean> {
	if (await pathExists(dest)) {
		try {
			await verifyZipIntegrity(dest)

			return true
		} catch {
			// corrupt cache — re-download
		}
	}

	await streamToDisk({
		url,
		destination: dest,
		context: "tiger download",
		retry: {
			maxAttempts: options.maxAttempts ?? TIGER_ARCHIVE_MAX_ATTEMPTS,
			baseDelayMs: options.baseDelayMs ?? TIGER_ARCHIVE_BASE_DELAY_MS,
			...(options.maxDelayMs != null ? { maxDelayMs: options.maxDelayMs } : {}),
		},
		...(options.clock ? { clock: options.clock } : {}),
		...(options.random ? { random: options.random } : {}),
	})

	return false
}
