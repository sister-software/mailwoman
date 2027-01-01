// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This module contains the Decision 6 guards for absent layers.
 *
 *   It stays separate from `cli.ts` so the branching has direct unit coverage
 *   (`layer-guards.test.ts`) in addition to the stub-level dispatch tests in `tools.test.ts`.
 *
 *   `cli.ts` top-level-`await`s a real stdio transport connection at import time,
 *   Vitest cannot import `cli.ts` because of that top-level await.
 *   These functions only check for a path, open a database, or throw an `Error`,
 *   so they have no transport dependency.
 *   They live here, and `cli.ts` calls them.
 *
 *   - `openBDCDatabaseIfPresent` / `openPlausibilityPOIDeps` — `mailwoman_plausibility_check`'s
 *     `bdcDB`/`poi` dependencies (`PlausibilityDeps`) are optional.
 *     A missing path therefore becomes `undefined`, which `plausibilityCheck`
 *     (`@mailwoman/bdc`) turns into a typed abstain evidence entry
 *     (`{type:"abstain", reason:"requires_bdc_layer"|"requires_build_local_layer"}`),
 *     rather than a raw sqlite throw.
 *   - `assertBDCDatabaseExists` — `mailwoman_bdc_filing_landscape` requires bdc.db
 *     unconditionally (no optional-dep abstain shape exists for that tool),
 *     so a missing file produces one friendly `Error` naming the layer instead of the
 *     raw `node:sqlite` "unable to open database file" message.
 *   - `openFilerDatabaseIfPresent` / `assertFilerDatabaseExists` — the same pairing, for filer.db.
 *     `mailwoman_filer_lookup` requires filer.db unconditionally
 *     (mirrors `mailwoman_bdc_filing_landscape`'s own "requires the layer" discipline —
 *     `filerLookup` itself has no optional-dep abstain shape either, since
 *     criterion 4 makes it throw rather than answer unstamped), so `cli.ts` pairs
 *     `assertFilerDatabaseExists` (the friendly throw) with `openFilerDatabaseIfPresent`
 *     (the actual open) the same way `bdcFilingLandscape`'s handler does.
 */

import type { BDCDatabase, PlausibilityDeps } from "@mailwoman/bdc"
import type { FilerDatabase } from "@mailwoman/filer"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists, tryRealPath } from "@mailwoman/platform-node/fs/readers/stat"
import type { POIDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

/**
 * Confinement options restricting caller-supplied SQLite paths to approved root directories.
 */
export interface DatabasePathConfinementOptions {
	/**
	 * Canonical directory roots permitted to hold opened databases.
	 *
	 * Defaults to `[dataRootPath()]` (`$MAILWOMAN_DATA_ROOT`).
	 */
	readonly allowedRoots?: readonly PathBuilderLike[]
}

async function resolveCanonicalPath(target: PathBuilderLike): Promise<string> {
	const absolute = resolvePath(target).toString()
	const existing = await tryRealPath(absolute)

	if (existing != null) return existing

	const tail: string[] = []
	let cursor = absolute

	for (;;) {
		const parent = dirname(cursor).toString()

		if (parent === cursor) return absolute

		tail.unshift(basename(cursor))
		cursor = parent

		const canonicalParent = await tryRealPath(cursor)

		if (canonicalParent != null) {
			return resolvePath(canonicalParent, ...tail).toString()
		}
	}
}

function isWithinCanonicalRoot(candidate: string, root: string): boolean {
	if (candidate === root) return true

	const prefix = root.endsWith("/") ? root : `${root}/`

	return candidate.startsWith(prefix)
}

/**
 * Resolves `databasePath` canonically and rejects any path outside the allowed data roots.
 *
 * Runs before existence checks so callers cannot use MCP tools as a file-existence oracle
 * or open arbitrary readable SQLite files outside `$MAILWOMAN_DATA_ROOT`.
 */
async function assertDatabasePathConfined(
	toolName: string,
	databasePath: PathBuilderLike,
	options?: DatabasePathConfinementOptions
): Promise<string> {
	const roots = options?.allowedRoots ?? [dataRootPath()]
	const canonicalCandidate = await resolveCanonicalPath(databasePath)
	const canonicalRoots = await Promise.all(roots.map((root) => resolveCanonicalPath(root)))

	if (!canonicalRoots.some((root) => isWithinCanonicalRoot(canonicalCandidate, root))) {
		throw new Error(`${toolName}: database path "${databasePath}" is outside the allowed data root`)
	}

	return canonicalCandidate
}

/**
 * Open a bdc.db, or return `null` when `databasePath` is unset or the file is missing,
 * never a raw sqlite throw.
 *
 * See the module header.
 */
export async function openBDCDatabaseIfPresent(
	databasePath: PathBuilderLike | undefined,
	options?: DatabasePathConfinementOptions
): Promise<DatabaseClient<BDCDatabase> | null> {
	if (!databasePath) return null

	const safePath = await assertDatabasePathConfined("mailwoman_plausibility_check", databasePath, options)

	if (!(await pathExists(safePath))) return null

	return new DatabaseClient<BDCDatabase>(safePath, { readOnly: true })
}

/**
 * Same graceful discipline as {@link openBDCDatabaseIfPresent}, for the poi.db
 * side of `plausibilityCheck`'s deps.
 *
 * `undefined` here becomes the `{type:"abstain", reason:"requires_build_local_layer"}`
 * entry `plausibilityCheck` already produces when a claimed technology's
 * physical-plant categories can't be searched.
 *
 * `POILookup` is dynamically imported (matching `cli.ts`'s existing `resolver-wof-sqlite` laziness)
 * since it's only ever needed when a caller wires a poi.db.
 * `lookup` and `schemadb` share one `DatabaseSync` handle
 * (the agents.md "one connection, shared" convention) — a real poi.db's rows
 * and its `layer_manifest`/`layer_coverage` tables live in the same file in production,
 * so disposing `schemadb` (which closes the shared handle) is enough; `POILookup` never owns it
 * (constructed with `{database}`, not `{databasePath}` — see `poi-lookup.ts`), so it never double-closes.
 */
export async function openPlausibilityPOIDeps(
	databasePath: PathBuilderLike | undefined,
	options?: DatabasePathConfinementOptions
): Promise<PlausibilityDeps["poi"]> {
	if (!databasePath) return undefined

	const safePath = await assertDatabasePathConfined("mailwoman_plausibility_check", databasePath, options)

	if (!(await pathExists(safePath))) return undefined

	const { POILookup } = await import("@mailwoman/resolver-wof-sqlite/poi")
	const database = new DatabaseClient<POIDatabase>(safePath, { readOnly: true })

	return {
		lookup: new POILookup({ database }),
		schemadb: database,
	}
}

/**
 * Throws a friendly Error naming the missing database path when `databasePath`
 * doesn't exist, after enforcing allowed-root confinement.
 */
export async function assertDatabaseExists(
	toolName: string,
	layerLabel: string,
	databasePath: PathBuilderLike,
	options?: DatabasePathConfinementOptions
): Promise<void> {
	const safePath = await assertDatabasePathConfined(toolName, databasePath, options)

	if (!(await pathExists(safePath))) {
		throw new Error(`${toolName}: ${layerLabel} not found at "${databasePath}"`)
	}
}

/**
 * Throws a friendly Error naming `poi.db` when an explicitly requested POI database doesn't exist.
 */
export async function assertPOIDatabaseExists(
	toolName: string,
	databasePath: PathBuilderLike,
	options?: DatabasePathConfinementOptions
): Promise<void> {
	await assertDatabaseExists(toolName, "poi.db", databasePath, options)
}

/**
 * Throws a friendly Error naming the layer when `databasePath` doesn't exist —
 * `mailwoman_bdc_filing_landscape`'s guard (decision 6b).
 *
 * `toolName` is threaded through so the message matches whichever tool calls this
 * (today: only `mailwoman_bdc_filing_landscape`).
 */
export async function assertBDCDatabaseExists(
	toolName: string,
	databasePath: PathBuilderLike,
	options?: DatabasePathConfinementOptions
): Promise<void> {
	await assertDatabaseExists(toolName, "bdc.db", databasePath, options)
}

/**
 * Open a filer.db, or return `null` when `databasePath` is unset or the file is missing,
 * never a raw sqlite throw (mirroring {@link openBDCDatabaseIfPresent}).
 *
 * Used by `cli.ts`'s `mailwoman_filer_lookup` handler after {@link assertFilerDatabaseExists}
 * has already confirmed the file is present.
 */
export async function openFilerDatabaseIfPresent(
	databasePath: PathBuilderLike | undefined,
	options?: DatabasePathConfinementOptions
): Promise<DatabaseClient<FilerDatabase> | null> {
	if (!databasePath) return null

	const safePath = await assertDatabasePathConfined("mailwoman_filer_lookup", databasePath, options)

	if (!(await pathExists(safePath))) return null

	return new DatabaseClient<FilerDatabase>(safePath, { readOnly: true })
}

/**
 * Throws a friendly Error naming the layer when `databasePath` doesn't exist —
 * `mailwoman_filer_lookup`'s guard (mirroring {@link assertBDCDatabaseExists}).
 *
 * `filerLookup` itself has no optional-dep abstain shape
 * (criterion 4 makes it throw rather than answer unstamped), so filer.db is required
 * unconditionally, same as bdc.db is for `mailwoman_bdc_filing_landscape`.
 */
export async function assertFilerDatabaseExists(
	toolName: string,
	databasePath: PathBuilderLike,
	options?: DatabasePathConfinementOptions
): Promise<void> {
	await assertDatabaseExists(toolName, "filer.db", databasePath, options)
}
