// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The range-read handles the map page opens on demand, as services on an `async-init` registry.
 *
 *   Each handle shares the page's multiplexed sqlite-wasm worker.
 *   `CandidateDatabaseService` owns the single `candidate.db` handle, opened through
 *   `openEarthRangeDatabase` after Service Worker control is established.
 *
 *   Both `CandidateLookupService` and `GazetteerService` wrap that handle without owning `close()`.
 *
 *   The registry opens a handle on the first read, shares that open with every later read,
 *   forgets an open that failed, and closes the handle when the page's scope is disposed.
 *
 *   An invalidation of `CandidateDatabaseService` closes the underlying handle
 *   and invalidates `CandidateLookupService` and `GazetteerService` together.
 */

import { openCandidateTableLookupFromDatabase } from "@mailwoman/browser-runtime/load-assets"
import { adminGazetteerURL, wofPolygonsURL } from "@mailwoman/browser-runtime/resources"
import { AbortKind, AbortReason } from "@mailwoman/core/async/abort"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { createToken, ServiceRegistry, type ServiceToken } from "async-init"

import { type Gazetteer, openGazetteerFromDatabase } from "#explorers/Gazette/gazetteer"
import { loadPolygonDB, type PolygonDB } from "#runtime/basemap"
import { openEarthRangeDatabase } from "#runtime/range-database"

/**
 * The token of the crisp-polygon database.
 */
export const PolygonDatabaseService: ServiceToken<PolygonDB> = createToken("polygon-database")

/**
 * The token of the shared `candidate.db` handle opened through `openEarthRangeDatabase`.
 *
 * Both {@link CandidateLookupService} and {@link GazetteerService} depend on this token
 * and never close it directly.
 *
 * @public
 */
export const CandidateDatabaseService: ServiceToken<RangeDatabase> = createToken("candidate-database")

/**
 * The token of the gazetteer handle a `wof:` query, ancestor read, or Wikidata lookup reads through.
 */
export const GazetteerService: ServiceToken<Gazetteer> = createToken("gazetteer")

/**
 * The token of the candidate-table lookup the resolver reads places through.
 *
 * A release bundle reads it and never closes it, so a classifier reload keeps the open lookup.
 * An invalidation of {@link CandidateDatabaseService} closes the shared database handle
 * and drops this lookup too.
 */
export const CandidateLookupService: ServiceToken<MailwomanLookupLike | null> = createToken("candidate-lookup")

/**
 * What a page scope opens its handles with, so a test can count opens and closes.
 */
interface PageServiceOpeners {
	openPolygons: (sqliteRuntimeBaseURL: string) => Promise<PolygonDB>
	openCandidateDatabase: (sqliteRuntimeBaseURL: string) => Promise<RangeDatabase>
	openGazetteer: (database: RangeDatabase) => Promise<Gazetteer>
	openCandidateLookup: (database: RangeDatabase) => Promise<MailwomanLookupLike | null>
}

const BROWSER_OPENERS: PageServiceOpeners = {
	openPolygons: (sqliteRuntimeBaseURL) => loadPolygonDB(wofPolygonsURL(), sqliteRuntimeBaseURL),
	openCandidateDatabase: (sqliteRuntimeBaseURL) => openEarthRangeDatabase(adminGazetteerURL(), sqliteRuntimeBaseURL),
	openGazetteer: (database) => openGazetteerFromDatabase(database),
	openCandidateLookup: (database) => openCandidateTableLookupFromDatabase(database),
}

/**
 * Defines the page's range-read handles on a new registry, opened from the staged
 * sqlite runtime at `sqliteRuntimeBaseURL`.
 */
export function createPageScope(
	sqliteRuntimeBaseURL: string,
	openers: PageServiceOpeners = BROWSER_OPENERS
): ServiceRegistry {
	const scope = new ServiceRegistry()

	scope.define(PolygonDatabaseService, {
		build: () => openers.openPolygons(sqliteRuntimeBaseURL),
		release: (polygons) => polygons.close(),
	})

	scope.define(CandidateDatabaseService, {
		build: () => openers.openCandidateDatabase(sqliteRuntimeBaseURL),
		release: (database) => database.close?.(),
	})

	scope.define(GazetteerService, {
		needs: { database: CandidateDatabaseService },
		build: ({ database }) => openers.openGazetteer(database),
	})

	scope.define(CandidateLookupService, {
		needs: { database: CandidateDatabaseService },
		build: ({ database }) => openers.openCandidateLookup(database),
	})

	return scope
}

/**
 * The candidate lookup a release bundle shows, with the reason it's missing.
 */
export interface CandidateLookupReading {
	lookup: MailwomanLookupLike | null
	/**
	 * Why the lookup failed to open, or `null` when it opened.
	 */
	gazetteerError: string | null
}

/**
 * Closes the shared candidate database handle and reopens both lookup wrappers onto a fresh handle.
 *
 * An invalidation of {@link CandidateDatabaseService} drops {@link CandidateLookupService}
 * and {@link GazetteerService} before closing the old handle, so the next read of
 * either service opens against the refreshed database.
 * A failed open resolves with a null lookup and the reason, and the next read of the service tries again.
 */
export async function reopenCandidateLookup(scope: ServiceRegistry): Promise<CandidateLookupReading> {
	try {
		await scope.invalidate(CandidateDatabaseService, new AbortReason(AbortKind.Superseded))

		return { lookup: await scope.resolve(CandidateLookupService), gazetteerError: null }
	} catch (error) {
		return { lookup: null, gazetteerError: error instanceof Error ? error.message : String(error) }
	}
}

/**
 * Invalidates a service after a read on `handle` failed, when `handle` is still the service's open instance.
 *
 * The registry then closes that handle, and the next read opens a new one.
 *
 * A closed handle rejects the reads still in flight on it, and each of those
 * reads reports its own failure here.
 * By then another read may have opened a newer handle.
 *
 * The comparison keeps a failure on a closed handle from closing the newer one.
 */
export function retireFailedHandle<T extends object>(
	scope: ServiceRegistry,
	token: ServiceToken<T>,
	handle: T,
	reason: unknown
): void {
	if (scope.get(token).instance !== handle) return

	void scope.invalidate(token, reason).catch(() => {})
}
