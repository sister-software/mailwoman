// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Node↔browser candidate-reader parity over the real artifact, asserting the same
 *   top candidate and skipped when the artifact is absent.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { WOFCandidateTableLookup as NodeCandidateLookup } from "@mailwoman/resolver-wof-sqlite"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, describe, expect, test } from "vitest"

import { WOFCandidateTableLookup as BrowserCandidateLookup } from "#httpvfs/resolver"
import { stubRangeDatabase } from "#test/range-database-stub"

const CANDIDATE_DB = wofDatabasePath("candidate.db")
const present = await pathExists(CANDIDATE_DB)

const PANEL = [
	"Cancun",
	"Los Angeles",
	"Las Vegas",
	"Frisco",
	"Zabiče",
	"Moscow",
	"Springfield",
	"Auckland",
	"Paris",
] as const

describe.skipIf(!present)("Node↔browser candidate parity over the real artifact", () => {
	const raw = present ? new DatabaseClient<CandidateDatabase>(CANDIDATE_DB, { readOnly: true }) : null
	const node = present ? new NodeCandidateLookup({ databasePath: CANDIDATE_DB }) : null
	const browser = raw ? new BrowserCandidateLookup(stubRangeDatabase(raw)) : null

	afterAll(() => {
		raw?.destroy()
		node?.[Symbol.dispose]()
	})

	test.each(PANEL)("'%s' — same top candidate through both readers", async (name) => {
		const nodeHits = await node!.findPlace({ text: name, placetype: "locality", limit: 5 })
		const browserHits = await browser!.findPlace({ text: name, placetype: "locality", limit: 5 })

		expect(nodeHits.length, name).toBeGreaterThan(0)
		expect(browserHits, name).toHaveLength(nodeHits.length)

		const n = nodeHits[0]!
		const b = browserHits[0]! as typeof n

		expect(Number(b.id)).toBe(Number(n.id))
		expect(b.lat).toBeCloseTo(n.lat, 6)
		expect(b.lon).toBeCloseTo(n.lon, 6)
		expect(b.exactMatch ?? false).toBe(n.exactMatch ?? false)
		expect(b.importance).toBe(n.importance)
		expect(b.referential).toBe(n.referential)
	})

	// WOF 85977539 holds `NYC` as a colloquial and an unknown-kind name,
	// so both readers answer it through the exact tier.
	test("'NYC' — both readers answer New York City by its exact colloquial name", async () => {
		const nodeHits = await node!.findPlace({ text: "NYC", placetype: "locality", limit: 5 })
		const browserHits = await browser!.findPlace({ text: "NYC", placetype: "locality", limit: 5 })

		expect(Number(nodeHits[0]?.id)).toBe(85_977_539)
		expect(nodeHits[0]?.exactMatch).toBe(true)
		expect(Number(browserHits[0]?.id)).toBe(85_977_539)
		expect(browserHits[0]?.exactMatch).toBe(true)
	})

	// Both Node and browser/Worker now read `candidate_del1` and recover misspellings identically.
	test("'Philadelpia' — both readers recover Philadelphia through candidate_del1 with exactMatch: false", async () => {
		const nodeHits = await node!.findPlace({ text: "Philadelpia", placetype: "locality", limit: 5 })
		const browserHits = await browser!.findPlace({ text: "Philadelpia", placetype: "locality", limit: 5 })

		expect(nodeHits.length).toBeGreaterThan(0)
		expect(browserHits.length).toBeGreaterThan(0)
		expect(Number(browserHits[0]?.id)).toBe(Number(nodeHits[0]?.id))
		expect(browserHits[0]?.exactMatch).toBe(false)
		expect(nodeHits[0]?.exactMatch).toBe(false)
	})

	test("'Redmund' in WA — both readers recover Redmond, WA identically", async () => {
		const waBbox = { minLat: 45.54, maxLat: 49, minLon: -124.85, maxLon: -116.91 }

		const nodeHits = await node!.findPlace({
			text: "Redmund",
			placetype: "locality",
			country: "US",
			bbox: waBbox,
			limit: 5,
		})

		const browserHits = await browser!.findPlace({
			text: "Redmund",
			placetype: "locality",
			country: "US",
			bbox: waBbox,
			limit: 5,
		})

		expect(nodeHits[0]?.name).toBe("Redmond")
		expect(browserHits[0]?.name).toBe("Redmond")
		expect(Number(browserHits[0]?.id)).toBe(Number(nodeHits[0]?.id))
		expect(browserHits[0]?.exactMatch).toBe(false)
		expect(nodeHits[0]?.exactMatch).toBe(false)
	})

	test("Arabic letter-variant folds resolve identically through Node and browser/Worker when candidate_key_fold is present", async () => {
		const hasFold = raw!
			.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'candidate_key_fold' LIMIT 1")
			.get()

		expect(hasFold, "candidate_key_fold table must exist in candidate.db").toBeTruthy()

		for (const query of ["الإسماعيلية", "الاسماعيليه", "الوادى الجديد", "الوادي الجديد"]) {
			const nodeHits = await node!.findPlace({ text: query, limit: 5 })
			const browserHits = await browser!.findPlace({ text: query, limit: 5 })

			expect(nodeHits.length, query).toBeGreaterThan(0)
			expect(browserHits, query).toHaveLength(nodeHits.length)
			expect(Number(browserHits[0]?.id), query).toBe(Number(nodeHits[0]?.id))
		}
	})

	test("scoped locality qualifier recovery matches identically across Node and browser/Worker", async () => {
		const cases = [
			{ text: "Chemnitz Sachs", placetype: "locality" as const, country: "DE" },
			{ text: "Borna b Leipzig", placetype: "locality" as const, country: "DE" },
			{ text: "Borsdorf a d Parthe", placetype: "locality" as const, country: "DE" },
			{ text: "Valle de Egüés / Eguesibar", placetype: "locality" as const, country: "ES", parentID: 85_682_795 },
			{ text: "Mutilva / Mutiloa", placetype: "locality" as const, country: "ES", parentID: 85_682_795 },
		]

		let matched = 0

		for (const query of cases) {
			const nodeHits = await node!.findPlace({ ...query, limit: 5 })
			const browserHits = await browser!.findPlace({ ...query, limit: 5 })

			expect(browserHits, query.text).toHaveLength(nodeHits.length)

			if (nodeHits.length) {
				matched++
				expect(Number(browserHits[0]?.id), query.text).toBe(Number(nodeHits[0]?.id))
			}
		}

		expect(matched, "scoped locality qualifier cases must resolve non-empty hits").toBeGreaterThan(0)
	})
})
