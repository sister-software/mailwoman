// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { describe, expect, test, vi } from "vitest"

import type { Gazetteer } from "#explorers/Gazette/gazetteer"
import type { PolygonDB } from "#runtime/basemap"
import {
	CandidateDatabaseService,
	CandidateLookupService,
	createPageScope,
	GazetteerService,
	PolygonDatabaseService,
	reopenCandidateLookup,
	retireFailedHandle,
} from "#runtime/page-services"

type PageServiceOpeners = NonNullable<Parameters<typeof createPageScope>[1]>

/**
 * Openers that count each open and record each close, with polygon and candidate
 * database opens that fail while `failing` is set.
 */
function countingOpeners() {
	const log: string[] = []
	const state = { opens: 0, candidateDBs: 0, gazetteers: 0, lookups: 0, failing: false }

	const openers: PageServiceOpeners = {
		openPolygons: async (): Promise<PolygonDB> => {
			if (state.failing) throw new Error("Range 0-65535 of wof-polygons.db returned HTTP 502")

			const generation = ++state.opens

			return { get: async () => null, close: () => void log.push(`closed polygons ${generation}`) }
		},
		openCandidateDatabase: async (): Promise<RangeDatabase> => {
			if (state.failing) throw new Error("Range 0-65535 of candidate.db returned HTTP 502")

			const generation = ++state.candidateDBs

			log.push(`opened candidate-db ${generation}`)

			return {
				query: async () => [],
				bytesRead: async () => 0,
				close: () => void log.push(`closed candidate-db ${generation}`),
			}
		},
		openGazetteer: async (database: RangeDatabase): Promise<Gazetteer> => {
			const generation = ++state.gazetteers

			log.push(`opened gazetteer ${generation}`)

			return {
				database,
				codes: { placetypes: new Map(), countries: new Map() },
				version: `2026-08-25-${generation}`,
			}
		},
		openCandidateLookup: async (database: RangeDatabase) => {
			const generation = ++state.lookups

			log.push(`opened lookup ${generation}`)

			// Non-owning wrapper: lookup.close() doesn't close the shared CandidateDatabaseService handle.
			return {
				findPlace: async () => {
					await database.query("SELECT 1")

					return []
				},
				close: () => {},
			}
		},
	}

	return { openers, log, state }
}

describe("createPageScope", () => {
	test("shares one open across concurrent reads, and opens no handle a page never reads", async () => {
		const { openers, log, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		const [first, second] = await Promise.all([
			scope.resolve(PolygonDatabaseService),
			scope.resolve(PolygonDatabaseService),
		])

		expect(first).toBe(second)
		expect(state.opens).toBe(1)
		expect(log).toEqual([])
	})

	test("forgets a failed open, so the next read opens again", async () => {
		const { openers, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		state.failing = true
		await expect(scope.resolve(PolygonDatabaseService)).rejects.toThrow("HTTP 502")

		state.failing = false
		await scope.resolve(PolygonDatabaseService)

		expect(state.opens).toBe(1)
	})

	test("an invalidation closes the open handle's worker, and the next read opens a new one", async () => {
		const { openers, log, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		const first = await scope.resolve(PolygonDatabaseService)

		await scope.invalidate(PolygonDatabaseService, new Error("SQLITE_IOERR_READ"))

		expect(log).toEqual(["closed polygons 1"])
		expect(await scope.resolve(PolygonDatabaseService)).not.toBe(first)
		expect(state.opens).toBe(2)
	})

	test("disposal closes each database handle once even when both candidate consumers resolved", async () => {
		const { openers, log } = countingOpeners()
		const scope = createPageScope("/sqlite", openers)

		await scope.resolve(PolygonDatabaseService)
		await scope.resolve(CandidateLookupService)
		await scope.resolve(GazetteerService)
		await scope.dispose()

		expect(log).toEqual([
			"opened candidate-db 1",
			"opened lookup 1",
			"opened gazetteer 1",
			"closed candidate-db 1",
			"closed polygons 1",
		])
	})
})

describe("unified CandidateDatabaseService", () => {
	test("CandidateLookupService and GazetteerService share one CandidateDatabaseService handle", async () => {
		const { openers, log, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		const [lookup, gazetteer, database] = await Promise.all([
			scope.resolve(CandidateLookupService),
			scope.resolve(GazetteerService),
			scope.resolve(CandidateDatabaseService),
		])

		expect(state.candidateDBs).toBe(1)
		expect(gazetteer.database).toBe(database)
		expect(lookup).not.toBeNull()
		expect(log).toEqual(["opened candidate-db 1", "opened lookup 1", "opened gazetteer 1"])

		// A second read returns the open lookup, as a classifier reload does.
		expect(await scope.resolve(CandidateLookupService)).toBe(lookup)
		expect(await scope.resolve(GazetteerService)).toBe(gazetteer)
		expect(state.candidateDBs).toBe(1)
	})

	test("reopenCandidateLookup invalidates CandidateDatabaseService so both lookup and gazetteer reopen onto the new handle", async () => {
		const { openers, log } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		const firstLookup = await scope.resolve(CandidateLookupService)
		const firstGazetteer = await scope.resolve(GazetteerService)

		const reading = await reopenCandidateLookup(scope)
		const secondGazetteer = await scope.resolve(GazetteerService)
		const secondDatabase = await scope.resolve(CandidateDatabaseService)

		expect(reading.lookup).not.toBe(firstLookup)
		expect(reading.gazetteerError).toBeNull()
		expect(secondGazetteer).not.toBe(firstGazetteer)
		expect(secondGazetteer.database).toBe(secondDatabase)
		expect(secondGazetteer.database).not.toBe(firstGazetteer.database)

		expect(log).toEqual([
			"opened candidate-db 1",
			"opened lookup 1",
			"opened gazetteer 1",
			"closed candidate-db 1",
			"opened candidate-db 2",
			"opened lookup 2",
			"opened gazetteer 2",
		])
	})

	test("a reopen that fails reports the reason, and the next read opens again", async () => {
		const { openers, log, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		await scope.resolve(CandidateLookupService)
		state.failing = true

		await expect(reopenCandidateLookup(scope)).resolves.toEqual({
			lookup: null,
			gazetteerError: "Range 0-65535 of candidate.db returned HTTP 502",
		})

		state.failing = false
		await scope.resolve(CandidateLookupService)

		expect(log).toEqual([
			"opened candidate-db 1",
			"opened lookup 1",
			"closed candidate-db 1",
			"opened candidate-db 2",
			"opened lookup 2",
		])
	})

	test("default browser openers route CandidateDatabaseService through openEarthRangeDatabase", async () => {
		const openEarthRangeDatabase = vi.fn(async () => ({
			query: async () => [],
			bytesRead: async () => 0,
			close: vi.fn(),
		}))

		vi.resetModules()
		vi.doMock("#runtime/range-database", () => ({ openEarthRangeDatabase }))

		try {
			const pageServices = await import("#runtime/page-services")
			const resources = await import("@mailwoman/browser-runtime/resources")

			await using scope = pageServices.createPageScope("/sqlite/")

			const [lookup, gazetteer] = await Promise.all([
				scope.resolve(pageServices.CandidateLookupService),
				scope.resolve(pageServices.GazetteerService),
			])

			expect(openEarthRangeDatabase).toHaveBeenCalledTimes(1)
			expect(openEarthRangeDatabase).toHaveBeenCalledWith(resources.adminGazetteerURL(), "/sqlite/")
			expect(lookup).not.toBeNull()
			expect(gazetteer.database).toBe(await openEarthRangeDatabase.mock.results[0]!.value)
		} finally {
			vi.doUnmock("#runtime/range-database")
			vi.resetModules()
		}
	})
})

describe("retireFailedHandle", () => {
	test("closes the open handle a read failed on, and the next read opens a new one", async () => {
		const { openers, log, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		const failed = await scope.resolve(PolygonDatabaseService)

		retireFailedHandle(scope, PolygonDatabaseService, failed, new Error("SQLITE_IOERR_READ"))
		await scope.resolve(PolygonDatabaseService)

		expect(log).toEqual(["closed polygons 1"])
		expect(state.opens).toBe(2)
	})

	test("leaves a newer handle open when a read on an already closed handle reports its failure", async () => {
		const { openers, log, state } = countingOpeners()

		await using scope = createPageScope("/sqlite", openers)

		const first = await scope.resolve(PolygonDatabaseService)
		const failure = new Error("The range database is closed")

		retireFailedHandle(scope, PolygonDatabaseService, first, failure)

		const second = await scope.resolve(PolygonDatabaseService)

		// A second read that was in flight on the first handle rejects when that handle closes.
		retireFailedHandle(scope, PolygonDatabaseService, first, failure)

		expect(await scope.resolve(PolygonDatabaseService)).toBe(second)
		expect(log).toEqual(["closed polygons 1"])
		expect(state.opens).toBe(2)
	})
})
