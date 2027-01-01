// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	writeLayerCoverage,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { CoverageBasis, EpistemicStatus, StatementKind } from "@mailwoman/evidence"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	createPOIRollupIndexes,
	createPOIRollupTables,
	POIContainmentBasis,
	type POIRollupDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { aggregatePOIs } from "#poi/aggregate/engine"
import { POIAggregateGroupBy, POIAggregateMetric } from "#poi/aggregate/types"

async function createFixtureDatabases(dir: { path: (name: string) => { toString(): string } }) {
	const rollupsPath = dir.path("poi-rollups.db").toString()
	const adminPath = dir.path("admin.db").toString()

	{
		using rollups = new DatabaseClient<POIRollupDatabase>(rollupsPath)

		await createPOIRollupTables(rollups)
		await createPOIRollupIndexes(rollups)
		await createLayerManifestTable(rollups)
		await createLayerCoverageTable(rollups)

		await writeLayerManifest(rollups, {
			name: "poi-rollups",
			version: "2026-12-10",
			schemaVersion: 1,
			tier: LayerTier.Shipped,
			license: "CDLA-Permissive-2.0",
			attribution: "Overture Maps Foundation",
			source: "overture-places",
			sourceVintage: "2026-11-18",
			buildCmd: "mailwoman gazetteer build poi rollups",
			buildSHA: "abc123",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { wofID: "poi_rollup_place.wof_id", h3: { column: "layer_coverage.h3_cell", resolution: 6 } },
			createdAt: "2026-12-10T00:00:00.000Z",
			sourceRecords: null,
			transformations: ["poi_md5:1111", "admin_md5:2222", "polygons_md5:3333"],
		})

		await writeLayerCoverage(rollups, [
			{ h3Cell: 1001, completeness: 1, observedRows: 500, basis: CoverageBasis.SourcePresent },
			{ h3Cell: 1002, completeness: 1, observedRows: 200, basis: CoverageBasis.SourcePresent },
		])

		rollups.exec(`
			INSERT INTO poi_rollup_country_totals VALUES ('GB', 100000, 120, 'source_present');
			INSERT INTO poi_rollup_country_totals VALUES ('IE', 20000, 40, 'source_present');
			INSERT INTO poi_rollup_country_totals VALUES ('PL', 5000, 10, 'source_present');
			INSERT INTO poi_rollup_country_totals VALUES ('TR', 30000, 50, 'source_present');

			INSERT INTO poi_rollup_country VALUES ('chinese_restaurant', 'GB', 8000, 'restaurant', 80000, 100000, 120, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('chinese_restaurant', 'IE', 900, 'restaurant', 10000, 20000, 40, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('chinese_restaurant', 'PL', 80, 'restaurant', 800, 5000, 10, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('chinese_restaurant', 'TR', 200, 'restaurant', 20000, 30000, 50, 'source_present');

			INSERT INTO poi_rollup_country VALUES ('asian_restaurant', 'GB', 9500, 'restaurant', 80000, 100000, 120, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('asian_restaurant', 'PL', 400, 'restaurant', 800, 5000, 10, 'source_present');

			INSERT INTO poi_rollup_country VALUES ('restaurant', 'GB', 80000, 'eat_and_drink', 90000, 100000, 120, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('restaurant', 'IE', 10000, 'eat_and_drink', 15000, 20000, 40, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('restaurant', 'PL', 800, 'eat_and_drink', 1000, 5000, 10, 'source_present');
			INSERT INTO poi_rollup_country VALUES ('restaurant', 'TR', 20000, 'eat_and_drink', 25000, 30000, 50, 'source_present');

			INSERT INTO poi_rollup_place_totals VALUES (101750367, 'locality', 'GB', 'London', 'polygon', 40000, 40, 'source_present');
			INSERT INTO poi_rollup_place_totals VALUES (101750401, 'locality', 'GB', 'Manchester', 'bbox', 8000, 10, 'source_present');

			INSERT INTO poi_rollup_place VALUES ('chinese_restaurant', 101750367, 'locality', 'GB', 'London', 'polygon', 877, 'restaurant', 12000, 40000, 40, 'source_present');
			INSERT INTO poi_rollup_place VALUES ('chinese_restaurant', 101750401, 'locality', 'GB', 'Manchester', 'bbox', 250, 'restaurant', 3000, 8000, 10, 'source_present');
			INSERT INTO poi_rollup_place VALUES ('asian_restaurant', 101750367, 'locality', 'GB', 'London', 'polygon', 1100, 'restaurant', 12000, 40000, 40, 'source_present');
			INSERT INTO poi_rollup_place VALUES ('asian_restaurant', 101750401, 'locality', 'GB', 'Manchester', 'bbox', 420, 'restaurant', 3000, 8000, 10, 'source_present');
		`)
	}

	{
		using admin = new DatabaseClient<PopulationDatabase>(adminPath)

		admin.exec(`
			CREATE TABLE spr (
				id INTEGER PRIMARY KEY, name TEXT, placetype TEXT, country TEXT,
				is_current INTEGER, is_deprecated INTEGER, lastmodified INTEGER
			);
			CREATE TABLE place_population (id INTEGER PRIMARY KEY, population INTEGER);

			INSERT INTO spr VALUES (85633159, 'United Kingdom', 'country', 'GB', 1, 0, 1700000000);
			INSERT INTO place_population VALUES (85633159, 67000000);

			INSERT INTO spr VALUES (85633241, 'Ireland', 'country', 'IE', 1, 0, 1700000000);
			INSERT INTO place_population VALUES (85633241, 5000000);

			INSERT INTO spr VALUES (85633723, 'Poland', 'country', 'PL', 1, 0, 1700000000);
			INSERT INTO place_population VALUES (85633723, 38000000);

			INSERT INTO spr VALUES (85633799, 'Turkey', 'country', 'TR', 1, 0, 1700000000);
			INSERT INTO place_population VALUES (85633799, 85000000);

			INSERT INTO spr VALUES (101750367, 'London', 'locality', 'GB', 1, 0, 1700000000);
			INSERT INTO place_population VALUES (101750367, 8982000);

			INSERT INTO spr VALUES (101750401, 'Manchester', 'locality', 'GB', 1, 0, 1700000000);
		`)
	}

	return { rollupsPath, adminPath }
}

describe("epistemic POI aggregation engine", () => {
	test("aggregates European countries with per-capita rates, transcontinental metadata, and abductive diagnostics", async () => {
		await using dir = await temporaryDirectory("poi-agg-country-")
		const { rollupsPath, adminPath } = await createFixtureDatabases(dir)

		using rollupsDB = new DatabaseClient<POIRollupDatabase>(rollupsPath, { readOnly: true })
		using adminDB = new DatabaseClient<PopulationDatabase>(adminPath, { readOnly: true })

		const result = await aggregatePOIs(
			{
				category: "Chinese restaurants",
				groupBy: POIAggregateGroupBy.Country,
				grouping: "europe",
				metric: POIAggregateMetric.PerCapita,
				limit: 50,
			},
			{ rollupsDB, adminDB, asOf: "2026-12-10" }
		)

		expect(result.query.resolvedCategoryID).toBe("chinese_restaurant")
		expect(result.query.parentCategoryID).toBe("restaurant")
		expect(result.provenance.coverageBasis).toBe(CoverageBasis.SourcePresent)
		expect(result.provenance.supportsExclusion).toBe(false)
		expect(result.regionClaim.excluded).toEqual([])

		// Ireland (18 per 100k) outranks UK (~11.94 per 100k) on per-capita rate.
		expect(result.rows[0]?.country).toBe("IE")
		expect(result.rows[0]?.per100kStatus).toBe(EpistemicStatus.Derived)
		expect(result.rows[1]?.country).toBe("GB")

		// Turkey appears with explicit transcontinental metadata.
		const turkey = result.rows.find((row) => row.country === "TR")
		expect(turkey?.transcontinental?.transcontinental).toBe(true)
		expect(turkey?.transcontinental?.continents).toEqual(["asia", "europe"])
		expect(result.scopeSummary.transcontinentalIncluded).toContain("TR")

		// Poland triggers abductive diagnostics with StatementKind facts and hypotheses.
		const poland = result.rows.find((row) => row.country === "PL")
		expect(poland?.diagnostics).not.toBeNull()
		expect(poland?.diagnostics?.facts[0]?.kind).toBe(StatementKind.Fact)
		expect(poland?.diagnostics?.hypotheses.length).toBe(4)

		// The includeTranscontinental: false option removes TR and records it explicitly.
		const withoutTranscontinental = await aggregatePOIs(
			{
				category: "chinese_restaurant",
				groupBy: POIAggregateGroupBy.Country,
				grouping: "europe",
				includeTranscontinental: false,
				limit: 60,
			},
			{ rollupsDB, adminDB, asOf: "2026-12-10" }
		)

		expect(withoutTranscontinental.rows.find((row) => row.country === "TR")).toBeUndefined()
		expect(withoutTranscontinental.scopeSummary.transcontinentalExcluded).toContain("TR")
	})

	test("aggregates UK localities, preserving polygon vs bbox containment and null population absence", async () => {
		await using dir = await temporaryDirectory("poi-agg-locality-")
		const { rollupsPath, adminPath } = await createFixtureDatabases(dir)

		using rollupsDB = new DatabaseClient<POIRollupDatabase>(rollupsPath, { readOnly: true })
		using adminDB = new DatabaseClient<PopulationDatabase>(adminPath, { readOnly: true })

		const result = await aggregatePOIs(
			{
				category: "chinese_restaurant",
				groupBy: POIAggregateGroupBy.Locality,
				country: "GB",
				metric: POIAggregateMetric.Count,
			},
			{ rollupsDB, adminDB }
		)

		expect(result.rows).toHaveLength(2)
		expect(result.rows[0]?.name).toBe("London")
		expect(result.rows[0]?.containmentBasis).toBe(POIContainmentBasis.Polygon)
		expect(result.rows[0]?.per100kResidents).toBeCloseTo(9.764, 2)

		expect(result.rows[1]?.name).toBe("Manchester")
		expect(result.rows[1]?.containmentBasis).toBe(POIContainmentBasis.BBox)
		expect(result.rows[1]?.population.status).toBe("absent")
		expect(result.rows[1]?.per100kResidents).toBeNull()
		expect(result.rows[1]?.per100kStatus).toBe(EpistemicStatus.Unresolved)
		expect(result.rows[1]?.diagnostics?.triggers).toContain("bbox_containment_fallback")
		expect(result.rows[1]?.diagnostics?.triggers).toContain("missing_population_denominator")
	})
})
