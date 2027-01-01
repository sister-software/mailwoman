// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies canonical country and locality population resolution against the
 *   built `admin-global-priority.db` artifact on disk.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { describe, expect, test } from "vitest"

import { wofDatabasePath } from "#paths"
import {
	PopulationStatus,
	type PopulationDatabase,
	resolveCountryPopulations,
	resolvePlacePopulations,
} from "#population"

const ADMIN_DB = wofDatabasePath("admin-global-priority.db")

describe.skipIf(!(await pathExists(ADMIN_DB)))("population resolution on admin-global-priority.db", () => {
	test("deduplicates BE, IE, PL, and SE to canonical WOF rows while surfacing Overture conflicts", async () => {
		using db = await openBuiltClient<PopulationDatabase>(ADMIN_DB)
		const results = await resolveCountryPopulations(db, ["BE", "IE", "PL", "SE", "GB"])

		const be = results.get("BE")!
		expect(be.status).toBe(PopulationStatus.ResolvedWithConflicts)
		expect(be.canonical?.formattedID).toBe("wof:85632997")
		expect(be.population).toBe(11_617_623)
		expect(be.conflicts.some((c) => c.source === "overture" && c.population === 11_035_948)).toBe(true)

		const ie = results.get("IE")!
		expect(ie.status).toBe(PopulationStatus.ResolvedWithConflicts)
		expect(ie.canonical?.formattedID).toBe("wof:85633241")
		expect(ie.population).toBe(5_060_004)
		expect(ie.conflicts.some((c) => c.source === "overture" && c.population === 5_525_600)).toBe(true)

		const pl = results.get("PL")!
		expect(pl.status).toBe(PopulationStatus.ResolvedWithConflicts)
		expect(pl.canonical?.formattedID).toBe("wof:85633723")
		expect(pl.population).toBe(37_654_247)
		expect(pl.conflicts.some((c) => c.source === "overture" && c.population === 37_332_500)).toBe(true)

		const se = results.get("SE")!
		expect(se.status).toBe(PopulationStatus.ResolvedWithConflicts)
		expect(se.canonical?.formattedID).toBe("wof:85633789")
		expect(se.population).toBe(10_452_326)
		expect(se.conflicts.some((c) => c.source === "overture" && c.population === 9_276_509)).toBe(true)

		const gb = results.get("GB")!
		expect(gb.status).toBe(PopulationStatus.Resolved)
		expect(gb.canonical?.formattedID).toBe("wof:85633159")
		expect(gb.population).toBe(67_326_569)
	})

	test("resolves canonical UK locality populations for London, Birmingham, and Glasgow", async () => {
		using db = await openBuiltClient<PopulationDatabase>(ADMIN_DB)
		const results = await resolvePlacePopulations(db, [101_750_367, 101_750_467, 1_175_612_707])

		expect(results.get(101_750_367)?.canonical?.name).toBe("London")
		expect(results.get(101_750_367)?.population).toBe(8_799_728)

		expect(results.get(101_750_467)?.canonical?.name).toBe("Birmingham")
		expect(results.get(101_750_467)?.population).toBe(1_137_100)

		expect(results.get(1_175_612_707)?.canonical?.name).toBe("Glasgow")
		expect(results.get(1_175_612_707)?.population).toBe(635_640)
	})
})
