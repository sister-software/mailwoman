// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Live full integration test verifying `aggregatePOIs` against built
 *   `/mnt/mw/db/poi/poi-rollups.db` and `/mnt/mw/db/wof/admin-global-priority.db`.
 *   Skips when local artifacts are absent.
 */

import { CoverageBasis, EpistemicStatus } from "@mailwoman/evidence"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { describe, expect, test } from "vitest"

import { aggregatePOIs } from "#poi/aggregate/engine"
import { POIAggregateGroupBy, POIAggregateMetric } from "#poi/aggregate/types"

const ROLLUPS_PATH = poiRollupsDatabasePath().toString()
const ADMIN_PATH = wofExtractPathsByName().adminGlobalPriority
const HAVE_ARTIFACTS = (await pathExists(ROLLUPS_PATH)) && (await pathExists(ADMIN_PATH))

describe.skipIf(!HAVE_ARTIFACTS)("live epistemic POI aggregation over poi-rollups.db", () => {
	test("ranks UK localities for chinese_restaurant with London (wof:101750367) at #1", async () => {
		using rollupsDB = await openBuiltClient<POIRollupDatabase>(ROLLUPS_PATH)
		using adminDB = await openBuiltClient<PopulationDatabase>(ADMIN_PATH)

		const result = await aggregatePOIs(
			{
				category: "chinese_restaurant",
				groupBy: POIAggregateGroupBy.Locality,
				country: "GB",
				metric: POIAggregateMetric.Count,
				limit: 10,
			},
			{ rollupsDB, adminDB }
		)

		expect(result.provenance.coverageBasis).toBe(CoverageBasis.SourcePresent)
		expect(result.provenance.supportsExclusion).toBe(false)
		expect(result.rows).toHaveLength(10)
		expect(result.rows[0]?.wofID).toBe(101_750_367)
		expect(result.rows[0]?.name).toBe("London")
		expect(result.rows[0]?.poiCount).toBeGreaterThan(700)
		expect(result.rows[0]?.poiCountStatus).toBe(EpistemicStatus.Observed)
		expect(result.rows[0]?.per100kResidents).not.toBeNull()
	})

	test("ranks European countries for chinese_restaurant with per-capita rates and transcontinental provenance", async () => {
		using rollupsDB = await openBuiltClient<POIRollupDatabase>(ROLLUPS_PATH)
		using adminDB = await openBuiltClient<PopulationDatabase>(ADMIN_PATH)

		const result = await aggregatePOIs(
			{
				category: "Chinese restaurants",
				groupBy: POIAggregateGroupBy.Country,
				grouping: "europe",
				metric: POIAggregateMetric.Count,
				limit: 55,
			},
			{ rollupsDB, adminDB }
		)

		expect(result.query.resolvedCategoryID).toBe("chinese_restaurant")
		expect(result.rows.length).toBeGreaterThan(30)
		expect(result.rows[0]?.country).toBe("GB")
		expect(result.scopeSummary.transcontinentalIncluded).toContain("TR")
		expect(result.scopeSummary.transcontinentalIncluded).toContain("RU")

		const uk = result.rows.find((row) => row.country === "GB")
		expect(uk?.per100kResidents).toBeGreaterThan(5)
		expect(uk?.induction.parentCategoryShare).toBeGreaterThan(0.01)
	})
})
