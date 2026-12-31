// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The page-to-worker message that drops cached files of releases and dated databases
 *   the page no longer reads, and the cache walk the worker runs for it.
 *
 *   A release's files live under a release-version path segment, such as `v10.8.0`
 *   in `/mailwoman/en-us/v10.8.0/model.onnx`.
 *   Dated database and index artifacts live under a `YYYY-MM-DD[a-z]?` segment, such as
 *   `/mailwoman/gazetteer/2026-12-01d/candidate.db` or `/mailwoman/polygons/2026-11-25a/wof-polygons.db`.
 */

/**
 * A release-version path segment: a semantic version with an optional leading `v`
 * and an optional suffix, such as `/v10.8.0/` or `/10.8.0-rc.1/`.
 *
 * A dated version such as `/2026-08-25b/` and a bare `/v2/` do not match.
 */
const RELEASE_VERSION_SEGMENT = /\/(v?\d+\.\d+\.\d+[^/]*)\//u

/**
 * A dated-version path segment: `YYYY-MM-DD` with an optional lowercase letter suffix,
 * such as `/2026-12-01d/`, `/2026-11-25a/`, or `/2026-10-02/`.
 *
 * Prefixed segments such as `/gebco-2026-11-02/` do not match.
 */
const DATED_VERSION_SEGMENT = /\/(\d{4}-\d{2}-\d{2}[a-z]?)\//u

/**
 * The `type` of {@linkcode PruneMessage}.
 */
export const PRUNE_MESSAGE_TYPE = "mailwoman-prune-db-ranges"

/**
 * Asks the service worker to keep only the entries of `keepVersion`
 * (and `keepDatedVersions`, when given) in the caches it prunes.
 */
export interface PruneMessage {
	type: typeof PRUNE_MESSAGE_TYPE
	keepVersion: string
	/**
	 * Active dated database and index versions (`YYYY-MM-DD[a-z]?`) to keep.
	 * Any other dated segment is pruned.
	 */
	keepDatedVersions?: readonly string[]
}

export function isPruneMessage(data: unknown): data is PruneMessage {
	if (typeof data !== "object" || data == null) return false

	const { type, keepVersion, keepDatedVersions } = data as {
		type?: unknown
		keepVersion?: unknown
		keepDatedVersions?: unknown
	}

	if (type !== PRUNE_MESSAGE_TYPE || typeof keepVersion !== "string") return false

	if (keepDatedVersions != null) {
		return Array.isArray(keepDatedVersions) && keepDatedVersions.every((entry) => typeof entry === "string")
	}

	return true
}

/**
 * Deletes every entry of `cache` whose URL path holds a release-version segment
 * other than `keepVersion`, or (when `keepDatedVersions` is given) a dated segment
 * (`YYYY-MM-DD[a-z]?`) outside `keepDatedVersions`, and returns the number deleted.
 */
export async function pruneOtherVersions(
	cache: Pick<Cache, "keys" | "delete">,
	keepVersion: string,
	keepDatedVersions?: Iterable<string>
): Promise<number> {
	const keptDates = keepDatedVersions ? new Set(keepDatedVersions) : null
	let deleted = 0

	for (const request of await cache.keys()) {
		const { pathname } = new URL(request.url)
		const releaseVersion = RELEASE_VERSION_SEGMENT.exec(pathname)?.[1]

		if (releaseVersion != null && releaseVersion !== keepVersion) {
			if (await cache.delete(request)) {
				deleted++
			}

			continue
		}

		if (keptDates) {
			const datedVersion = DATED_VERSION_SEGMENT.exec(pathname)?.[1]

			if (datedVersion != null && !keptDates.has(datedVersion) && (await cache.delete(request))) {
				deleted++
			}
		}
	}

	return deleted
}

/**
 * Posts a {@linkcode PruneMessage} to the page's active service worker.
 *
 * A page without service-worker support, such as one in an insecure context,
 * has no cache to prune, and the call returns without posting.
 */
export function postPruneMessage(keepVersion: string, keepDatedVersions?: readonly string[]): void {
	if (!globalThis.window || !("serviceWorker" in navigator)) return

	const message: PruneMessage = {
		type: PRUNE_MESSAGE_TYPE,
		keepVersion,
		...(keepDatedVersions ? { keepDatedVersions } : {}),
	}

	void navigator.serviceWorker.ready
		.then((registration) => registration.active?.postMessage(message))
		.catch(() => {
			// A page with no active worker has no cache to prune.
		})
}
