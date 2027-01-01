// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Builds and removes a job-scoped symlink-overlay data root for CI runs.
 *
 *   Self-hosted CI runners share one data root with the host's rebuild and promotion jobs.
 *   A mid-run swap of a promoted symlink such as `db/wof/candidate.db` changes the artifact
 *   a running test suite opens next.
 *
 *   This module creates a private directory tree under the job's scratch root.
 *   Pinned subtrees are materialized as real directories whose symlink entries point directly
 *   at the canonical targets resolved at job start, so a later symlink swap in the shared root
 *   leaves every path inside the overlay pointing at the artifact that was current when the job started.
 *   Non-pinned entries such as `derived/` stay linked at the top level so shared caches remain usable
 *   without copying data files.
 */

import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { liveEnv } from "@mailwoman/platform-node/env"
import { type Dirent, directoryHasEntries, tryReadLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { assertIsDirectory, readLink, tryRealPath, tryStatLink } from "@mailwoman/platform-node/fs/readers/stat"
import {
	appendLocalTextFile,
	createSymbolicLink,
	makeDirectories,
	removePath,
	writeLocalJSONFile,
} from "@mailwoman/platform-node/fs/writers"
import { dirname, isAbsolute, type PathBuilderLike, relative, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"
import { z } from "zod"

/**
 * Marker file written inside every overlay root created by {@link createDataRootOverlay}.
 *
 * {@link removeDataRootOverlay} requires this marker before deleting a directory.
 * A bad flag therefore cannot remove a real data root or another directory.
 */
const DATA_ROOT_OVERLAY_MARKER = ".mailwoman-data-root-overlay.json"

/**
 * Top-level data-root directories expanded as real directories inside the overlay,
 * mapped to the maximum subdirectory depth expanded beneath each one.
 *
 * Each listed tree pins promoted symlinks such as `db/wof/candidate.db`, `db/osm/places-osm.db`,
 * `db/poi/landmarks.db`, `db/poi/poi.db`, `gazetteer/*.json`, and `weights/<locale>/*`.
 * Each link points directly to its concrete target at job start.
 *
 * `derived/` stays out of this table so `<overlay>/derived` links directly to `<source>/derived`.
 * `copy-weights` then keeps sharing the host's derived-weights cache.
 */
const DEFAULT_PINNED_SUBTREES: Readonly<Record<string, number>> = {
	anchor: 1,
	db: 3,
	gauntlet: 2,
	gazetteer: 2,
	models: 2,
	"postcode-prefix": 1,
	weights: 2,
}

const overlayMarkerSchema = z.object({
	version: z.literal(1),
	sourceRoot: z.string().min(1),
	status: z.enum(["building", "ready"]),
	createdAt: z.string(),
	directoriesCreated: z.number().int().nonnegative(),
	linkedEntries: z.number().int().nonnegative(),
	pinnedSymlinks: z.number().int().nonnegative(),
	danglingSymlinks: z.number().int().nonnegative(),
})

const ciOverlayEnvironment = liveEnv(
	z.object({
		GITHUB_ENV: z.string().optional(),
	})
)

/**
 * Options for {@link createDataRootOverlay}.
 */
export interface DataRootOverlayOptions {
	/**
	 * Shared data root to snapshot.
	 *
	 * @defaultValue `$MAILWOMAN_DATA_ROOT` via {@link dataRootPath}.
	 */
	sourceRoot?: PathBuilderLike
	/**
	 * Job-scoped destination directory for the overlay.
	 */
	overlayRoot: PathBuilderLike
	/**
	 * Top-level directories to materialize and pin, mapped to their expansion depth.
	 *
	 * @defaultValue {@link DEFAULT_PINNED_SUBTREES}.
	 */
	pinnedSubtrees?: Readonly<Record<string, number>>
	/**
	 * Explicit path to a GitHub Actions `GITHUB_ENV` file, or `null` to skip writing it.
	 *
	 * When omitted, writes to `$GITHUB_ENV` when that variable is set.
	 */
	githubEnvPath?: PathBuilderLike | null
}

/**
 * Summary returned by {@link createDataRootOverlay}.
 */
export interface DataRootOverlayResult {
	sourceRoot: string
	overlayRoot: string
	directoriesCreated: number
	linkedEntries: number
	pinnedSymlinks: number
	danglingSymlinks: number
	githubEnvPath: string | null
}

/**
 * Summary returned by {@link removeDataRootOverlay}.
 */
export interface DataRootOverlayCleanupResult {
	overlayRoot: string
	removed: boolean
}

function pathContains(parent: string, candidate: string): boolean {
	const rel = relative(parent, candidate)

	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

function pathsOverlap(first: string, second: string): boolean {
	return pathContains(first, second) || pathContains(second, first)
}

async function listDirectoryEntries(directory: string): Promise<Dirent[]> {
	const byName = new Map<string, Dirent>()

	for (const pattern of ["*", ".*"]) {
		let entries: Dirent[]

		try {
			entries = await Globerator.from(pattern, {
				cwd: directory,
				withFileTypes: true,
				onlyFiles: false,
			}).toArray()
		} catch (error) {
			if ((error as { code?: unknown } | null)?.code === "ENOENT") return []

			throw error
		}

		for (const entry of entries) {
			if (!byName.has(entry.name)) {
				byName.set(entry.name, entry)
			}
		}
	}

	return [...byName.values()].toSorted((a, b) => compareByScalarValue(a.name, b.name))
}

async function resolveLinkTarget(sourceEntryPath: string): Promise<{ target: string; dangling: boolean } | null> {
	let resolved: string | null

	try {
		resolved = await tryRealPath(sourceEntryPath)
	} catch (error) {
		const code = (error as { code?: unknown } | null)?.code

		if (code === "ELOOP" || code === "ENOTDIR") {
			resolved = null
		} else {
			throw error
		}
	}

	if (resolved != null) {
		return { target: resolved, dangling: false }
	}

	try {
		const raw = await readLink(sourceEntryPath)

		return { target: resolvePath(dirname(sourceEntryPath), raw), dangling: true }
	} catch (error) {
		if ((error as { code?: unknown } | null)?.code === "ENOENT") return null

		throw error
	}
}

async function readValidMarker(overlayRoot: string): Promise<z.infer<typeof overlayMarkerSchema> | null> {
	const markerPath = resolvePath(overlayRoot, DATA_ROOT_OVERLAY_MARKER)
	const linkStats = await tryStatLink(markerPath)

	if (!linkStats || !linkStats.isFile()) return null

	const parsed = overlayMarkerSchema.safeParse(await tryReadLocalJSONFile(markerPath))

	return parsed.success ? parsed.data : null
}

/**
 * Removes a data-root overlay directory created by {@link createDataRootOverlay}.
 *
 * Succeeds with `removed: false` when `overlayRoot` is already absent.
 * Refuses to delete a symlink or a directory that doesn't hold a valid overlay marker,
 * and never traverses symlinks into the shared data root.
 */
export async function removeDataRootOverlay(overlayRoot: PathBuilderLike): Promise<DataRootOverlayCleanupResult> {
	const resolvedOverlay = resolvePath(overlayRoot.toString())
	const stats = await tryStatLink(resolvedOverlay)

	if (!stats) {
		return { overlayRoot: resolvedOverlay, removed: false }
	}

	if (stats.isSymbolicLink() || !stats.isDirectory()) {
		throw new Error(`Refusing to remove ${resolvedOverlay}: path is not a data-root overlay directory`)
	}

	const marker = await readValidMarker(resolvedOverlay)

	if (!marker) {
		throw new Error(`Refusing to remove ${resolvedOverlay}: missing valid ${DATA_ROOT_OVERLAY_MARKER} marker`)
	}

	await removePath(resolvedOverlay)

	return { overlayRoot: resolvedOverlay, removed: true }
}

interface MirrorCounters {
	directoriesCreated: number
	linkedEntries: number
	pinnedSymlinks: number
	danglingSymlinks: number
}

async function mirrorDirectory(
	sourceDir: string,
	overlayDir: string,
	remainingDepth: number,
	counters: MirrorCounters
): Promise<void> {
	const entries = await listDirectoryEntries(sourceDir)

	await Promise.all(
		entries.map(async (entry) => {
			const sourceEntryPath = resolvePath(sourceDir, entry.name)
			const overlayEntryPath = resolvePath(overlayDir, entry.name)

			if (entry.isSymbolicLink()) {
				const resolved = await resolveLinkTarget(sourceEntryPath)

				if (!resolved) return

				await createSymbolicLink(resolved.target, overlayEntryPath)
				counters.linkedEntries += 1

				if (resolved.dangling) {
					counters.danglingSymlinks += 1
				} else {
					counters.pinnedSymlinks += 1
				}

				return
			}

			if (entry.isDirectory() && remainingDepth > 0) {
				await makeDirectories(overlayEntryPath)
				counters.directoriesCreated += 1
				await mirrorDirectory(sourceEntryPath, overlayEntryPath, remainingDepth - 1, counters)

				return
			}

			await createSymbolicLink(sourceEntryPath, overlayEntryPath)
			counters.linkedEntries += 1
		})
	)
}

/**
 * Builds a job-scoped symlink-overlay data root from `sourceRoot` into `overlayRoot`.
 *
 * When `githubEnvPath` is provided or `$GITHUB_ENV` is set, appends `MAILWOMAN_DATA_ROOT=<overlayRoot>`
 * so subsequent steps in a GitHub Actions job read from the pinned overlay.
 * No file inside `sourceRoot` is copied or modified.
 */
export async function createDataRootOverlay(options: DataRootOverlayOptions): Promise<DataRootOverlayResult> {
	const requestedSource = resolvePath((options.sourceRoot ?? dataRootPath()).toString())

	await assertIsDirectory(requestedSource, `Data root source must be an existing directory: ${requestedSource}`)

	const canonicalSource = (await tryRealPath(requestedSource)) ?? requestedSource
	const overlayRoot = resolvePath(options.overlayRoot.toString())

	if (pathsOverlap(canonicalSource, overlayRoot) || pathsOverlap(requestedSource, overlayRoot)) {
		throw new Error(`Overlay destination ${overlayRoot} must not overlap the source data root ${canonicalSource}`)
	}

	const existing = await tryStatLink(overlayRoot)

	if (existing) {
		if (existing.isSymbolicLink() || !existing.isDirectory()) {
			throw new Error(`Overlay destination ${overlayRoot} already exists and is not a directory`)
		}

		const existingMarker = await readValidMarker(overlayRoot)

		if (existingMarker) {
			await removeDataRootOverlay(overlayRoot)
		} else if (await directoryHasEntries(overlayRoot)) {
			throw new Error(
				`Overlay destination ${overlayRoot} already exists and is neither empty nor an existing data-root overlay`
			)
		}
	}

	const pinnedSubtrees = options.pinnedSubtrees ?? DEFAULT_PINNED_SUBTREES
	const createdAt = new Date().toISOString()

	const counters: MirrorCounters = {
		directoriesCreated: 1,
		linkedEntries: 0,
		pinnedSymlinks: 0,
		danglingSymlinks: 0,
	}

	await makeDirectories(overlayRoot)

	const markerPath = resolvePath(overlayRoot, DATA_ROOT_OVERLAY_MARKER)

	// Write the marker before mirroring so cleanup still recognizes a partially built overlay.
	await writeLocalJSONFile(
		{
			version: 1,
			sourceRoot: canonicalSource,
			status: "building",
			createdAt,
			...counters,
		},
		markerPath
	)

	const topEntries = await listDirectoryEntries(canonicalSource)

	for (const entry of topEntries) {
		if (entry.name === DATA_ROOT_OVERLAY_MARKER) continue

		const sourceEntryPath = resolvePath(canonicalSource, entry.name)
		const overlayEntryPath = resolvePath(overlayRoot, entry.name)

		if (entry.isSymbolicLink()) {
			const resolved = await resolveLinkTarget(sourceEntryPath)

			if (!resolved) continue

			await createSymbolicLink(resolved.target, overlayEntryPath)
			counters.linkedEntries += 1

			if (resolved.dangling) {
				counters.danglingSymlinks += 1
			} else {
				counters.pinnedSymlinks += 1
			}

			continue
		}

		const expandDepth = Object.hasOwn(pinnedSubtrees, entry.name) ? pinnedSubtrees[entry.name] : undefined

		if (entry.isDirectory() && expandDepth != null && expandDepth > 0) {
			await makeDirectories(overlayEntryPath)
			counters.directoriesCreated += 1
			await mirrorDirectory(sourceEntryPath, overlayEntryPath, expandDepth - 1, counters)

			continue
		}

		await createSymbolicLink(sourceEntryPath, overlayEntryPath)
		counters.linkedEntries += 1
	}

	await writeLocalJSONFile(
		{
			version: 1,
			sourceRoot: canonicalSource,
			status: "ready",
			createdAt,
			...counters,
		},
		markerPath
	)

	const resolvedEnvPath =
		options.githubEnvPath === null
			? null
			: options.githubEnvPath != null
				? resolvePath(options.githubEnvPath.toString())
				: (ciOverlayEnvironment.GITHUB_ENV ?? null)

	if (resolvedEnvPath != null) {
		if (/[\r\n]/u.test(overlayRoot)) {
			throw new Error(`Overlay path cannot contain line breaks when writing to GITHUB_ENV: ${overlayRoot}`)
		}

		await appendLocalTextFile(`MAILWOMAN_DATA_ROOT=${overlayRoot}\n`, resolvedEnvPath)
	}

	return {
		sourceRoot: canonicalSource,
		overlayRoot,
		...counters,
		githubEnvPath: resolvedEnvPath,
	}
}
