// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CoverageQuestionKind, defaultLayerCoverageProvider, readLayerManifest } from "@mailwoman/core/layers"
import { CoverageBasis } from "@mailwoman/evidence"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { PLACE_BBOX_TABLE } from "@mailwoman/resolver-wof-sqlite"
import {
	createPOITable,
	createPOIStagingTables,
	POI_H3_RESOLUTION,
	POIContainmentBasis,
	type POIDatabase,
	type POIRollupDatabase,
} from "@mailwoman/resolver-wof-sqlite/poi"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { createPolygonsTable, type PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { shortCellToInt } from "@mailwoman/spatial/h3/cell"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { describe, expect, test } from "vitest"

import { buildPOIRollupsDatabase } from "#tools/pipeline/poi/build/rollups"
import { inspectPOIRollupsFreshness } from "#tools/pipeline/poi/build/rollups/freshness"

describe("poi-rollups.db sealed builder", () => {
	test("builds disjoint polygon and bbox rollups, taxonomy subtree counts, coverage, and freshness", async () => {
		await using dir = await temporaryDirectory("poi-rollups-test-")
		const poiPath = dir.path("poi.db")
		const adminPath = dir.path("admin.db")
		const polyPath = dir.path("polygons.db")
		const outPath = dir.path("poi-rollups.db")

		{
			using admin = new DatabaseClient<WOFDatabase>(adminPath)

			admin.exec(`
				CREATE TABLE spr (
					id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
					latitude REAL, longitude REAL,
					min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
					is_current INTEGER, is_deprecated INTEGER
				);
				CREATE VIRTUAL TABLE ${PLACE_BBOX_TABLE} USING rtree(id, min_lat, max_lat, min_lon, max_lon);
				-- Polygon-backed London locality + England region
				INSERT INTO spr VALUES (101750367, 85683815, 'London', 'locality', 'GB', 51.5, -0.1, 51.4, 51.6, -0.2, 0.0, 1, 0);
				INSERT INTO ${PLACE_BBOX_TABLE} VALUES (101750367, 51.4, 51.6, -0.2, 0.0);
				INSERT INTO spr VALUES (85683815, 85633159, 'England', 'region', 'GB', 52.0, -1.0, 50.0, 55.0, -5.0, 2.0, 1, 0);
				INSERT INTO ${PLACE_BBOX_TABLE} VALUES (85683815, 50.0, 55.0, -5.0, 2.0);
				-- BBox-only Manchester locality (no polygon row)
				INSERT INTO spr VALUES (101750401, 85683815, 'Manchester', 'locality', 'GB', 53.48, -2.24, 53.4, 53.55, -2.35, -2.15, 1, 0);
				INSERT INTO ${PLACE_BBOX_TABLE} VALUES (101750401, 53.4, 53.55, -2.35, -2.15);
			`)
		}

		{
			using poly = new DatabaseClient<PolygonDatabase>(polyPath)

			await createPolygonsTable(poly)

			const insPoly = poly.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)")

			insPoly.run(
				101_750_367,
				stringifyJSON({
					type: "Polygon",
					coordinates: [
						[
							[-0.2, 51.4],
							[0, 51.4],
							[0, 51.6],
							[-0.2, 51.6],
							[-0.2, 51.4],
						],
					],
				})
			)

			insPoly.run(
				85_683_815,
				stringifyJSON({
					type: "Polygon",
					coordinates: [
						[
							[-5, 50],
							[2, 50],
							[2, 55],
							[-5, 55],
							[-5, 50],
						],
					],
				})
			)
		}

		{
			using poi = new DatabaseClient<POIDatabase>(poiPath)

			await createPOIStagingTables(poi)
			await createPOITable(poi)

			poi.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)").run(1, "chinese_restaurant")
			poi.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)").run(2, "asian_restaurant")
			poi.prepare("INSERT INTO poi_category_codes (id, category) VALUES (?, ?)").run(3, "restaurant")

			const insPOI = poi.prepare(`
				INSERT INTO poi (
					h3_cell, category_id, neg_rank, rowid_key, name, name_key,
					brand_wikidata, latitude, longitude, country, confidence, gers_id, street
				) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, 0.95, NULL, NULL)
			`)

			const londonCell = shortCellToInt(latLngToCell(51.5074, -0.1278, POI_H3_RESOLUTION))
			const manchesterCell = shortCellToInt(latLngToCell(53.4808, -2.2426, POI_H3_RESOLUTION))

			insPOI.run(londonCell, 1, 0.01, 1, "Golden Dragon", 51.5074, -0.1278, "GB")
			insPOI.run(londonCell, 2, 0.01, 2, "East Kitchen", 51.5075, -0.1277, "GB")
			insPOI.run(londonCell, 3, 0.01, 3, "Bistro One", 51.5076, -0.1276, "GB")
			insPOI.run(manchesterCell, 1, 0.01, 4, "Jade Palace", 53.4808, -2.2426, "GB")
		}

		const result = await buildPOIRollupsDatabase({
			poiDBPath: poiPath,
			adminDBPath: adminPath,
			polygonsDBPath: polyPath,
			out: outPath,
		})

		expect(result.poiRowsScanned).toBe(4)
		expect(result.countryCount).toBe(1)
		expect(result.placeCount).toBe(3)
		expect(result.bboxFallbackPOIs).toBe(1)
		expect(result.polygonAssignedPOIs).toBe(7)

		{
			using rollups = new DatabaseClient<POIRollupDatabase>(outPath, { readOnly: true })

			const gbChinese = await rollups
				.selectFrom("poi_rollup_country")
				.selectAll()
				.where("category_id", "=", "chinese_restaurant")
				.where("country", "=", "GB")
				.executeTakeFirst()

			expect(gbChinese).toBeDefined()
			expect(gbChinese!.poi_count).toBe(2)
			expect(gbChinese!.parent_category_id).toBe("restaurant")
			expect(gbChinese!.parent_category_poi_count).toBe(4)
			expect(gbChinese!.all_poi_count).toBe(4)
			expect(gbChinese!.occupied_h3_r6_cells).toBe(2)
			expect(gbChinese!.coverage_basis).toBe(CoverageBasis.SourcePresent)

			const londonChinese = await rollups
				.selectFrom("poi_rollup_place")
				.selectAll()
				.where("category_id", "=", "chinese_restaurant")
				.where("wof_id", "=", 101_750_367)
				.executeTakeFirst()

			expect(londonChinese!.poi_count).toBe(1)
			expect(londonChinese!.parent_category_poi_count).toBe(3)
			expect(londonChinese!.containment_basis).toBe(POIContainmentBasis.Polygon)

			const manchesterChinese = await rollups
				.selectFrom("poi_rollup_place")
				.selectAll()
				.where("category_id", "=", "chinese_restaurant")
				.where("wof_id", "=", 101_750_401)
				.executeTakeFirst()

			expect(manchesterChinese!.poi_count).toBe(1)
			expect(manchesterChinese!.containment_basis).toBe(POIContainmentBasis.BBox)

			const manifest = await readLayerManifest(rollups)
			expect(manifest.name).toBe("poi-rollups")
			expect(manifest.transformations).toContain(`poi_md5:${result.poiMD5}`)
			expect(manifest.transformations).toContain(`admin_md5:${result.adminMD5}`)

			const coverage = await defaultLayerCoverageProvider.answer(rollups, {
				kind: CoverageQuestionKind.POICategoryAggregation,
				country: "GB",
			})

			expect(coverage.answerable).toBe(true)

			if (coverage.answerable) {
				expect(coverage.basis).toBe(CoverageBasis.SourcePresent)
				expect(coverage.supportsExclusion).toBe(false)
				expect(coverage.occupiedCells).toBe(2)
			}
		}

		const fresh = await inspectPOIRollupsFreshness(poiPath, adminPath, outPath, polyPath)
		expect(fresh.present).toBe(true)
		expect(fresh.manifestPresent).toBe(true)
		expect(fresh.staleReason).toBeNull()
	})
})
