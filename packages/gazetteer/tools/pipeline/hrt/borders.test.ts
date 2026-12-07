// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"
import { describe, expect, it } from "vitest"

import { borderPolygonArea, buildHRTBorders, type HRTBordersGeoJSON } from "#tools/pipeline/hrt/borders"

function square(
	minLon: number,
	minLat: number,
	maxLon: number,
	maxLat: number
): Extract<AreaGeometry, { type: "Polygon" }> {
	return {
		type: "Polygon",
		coordinates: [
			[
				[minLon, minLat],
				[maxLon, minLat],
				[maxLon, maxLat],
				[minLon, maxLat],
				[minLon, minLat],
			],
		],
	}
}

describe("buildHRTBorders", () => {
	it("orders enclaves before enclosing countries and filters sentinel, inactive, and point-only records", async () => {
		await using tmp = await temporaryDirectory("hrt-borders-")
		const reposDir = tmp.path("repos")
		const out = tmp.path("borders.json")

		// Italy (large square) enclosing Vatican City (small square).
		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 85_633_253,
				properties: {
					"wof:id": 85_633_253,
					"wof:name": "Italy",
					"wof:placetype": "country",
					"wof:country": "IT",
					"iso:country": "IT",
					"mz:is_current": 1,
					"edtf:deprecated": "",
					"edtf:cessation": "uuuu",
					"wof:superseded_by": [],
				},
				geometry: square(7, 36, 19, 47),
			},
			reposDir("whosonfirst-data-admin-it", "data", "85633253.geojson")
		)

		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 85_633_959,
				properties: {
					"wof:id": 85_633_959,
					"wof:name": "Vatican City",
					"wof:placetype": "country",
					"wof:country": "VA",
					"iso:country": "VA",
					"mz:is_current": 1,
				},
				geometry: square(12.44, 41.9, 12.46, 41.91),
			},
			reposDir("whosonfirst-data-admin-va", "data", "85633959.geojson")
		)

		// Puerto Rico dependency: parent `wof:country` is US, own `iso:country` is PR.
		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 85_633_729,
				properties: {
					"wof:id": 85_633_729,
					"wof:name": "Puerto Rico",
					"wof:placetype": "dependency",
					"wof:country": "US",
					"iso:country": "PR",
					"mz:is_current": 1,
				},
				geometry: square(-67.3, 17.9, -65.6, 18.5),
			},
			reposDir("whosonfirst-data-admin-us", "data", "85633729.geojson")
		)

		// Sentinel country code XX and deprecated record must be skipped.
		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 1,
				properties: {
					"wof:id": 1,
					"wof:name": "Null Island",
					"wof:placetype": "country",
					"wof:country": "XX",
					"iso:country": "XX",
					"mz:is_current": 1,
				},
				geometry: square(-1, -1, 1, 1),
			},
			reposDir("whosonfirst-data-admin-xx", "data", "1.geojson")
		)

		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 2,
				properties: {
					"wof:id": 2,
					"wof:name": "Former Country",
					"wof:placetype": "country",
					"wof:country": "DE",
					"iso:country": "DE",
					"mz:is_current": 0,
				},
				geometry: square(6, 47, 15, 55),
			},
			reposDir("whosonfirst-data-admin-de", "data", "2.geojson")
		)

		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 3,
				properties: {
					"wof:id": 3,
					"wof:name": "Point-Only Country",
					"wof:placetype": "country",
					"wof:country": "FR",
					"iso:country": "FR",
					"mz:is_current": 1,
				},
				geometry: { type: "Point", coordinates: [2.35, 48.85] },
			},
			reposDir("whosonfirst-data-admin-fr", "data", "3.geojson")
		)

		const result = await buildHRTBorders({ out, reposDir, recordStore: false })

		expect(result.features).toBe(3)
		expect(result.isoCodes).toEqual(["IT", "PR", "VA"])
		expect(result.skippedInactive).toBe(1)
		expect(result.skippedInvalidCode).toBe(1)
		expect(result.skippedPointOnly).toBe(1)
		expect(result.missingISOCodes).toContain("FR")
		expect(result.missingISOCodes).not.toContain("VA")

		const written = await readLocalJSONFile<HRTBordersGeoJSON>(out)

		expect(written.type).toBe("FeatureCollection")
		// Area-ascending order puts Vatican City ahead of Puerto Rico and Italy.
		expect(written.features.map((feature) => feature.properties.iso1A2)).toEqual(["VA", "PR", "IT"])

		expect(written.features[0]?.properties).toEqual({
			iso1A2: "VA",
			country: "VA",
			nameEn: "Vatican City",
			wofID: 85_633_959,
		})
	})

	it("subtracts interior hole area and applies cosine latitude scaling", () => {
		const equatorial = borderPolygonArea(square(0, 0, 10, 10))
		const polar = borderPolygonArea(square(0, 60, 10, 70))

		const withHole = borderPolygonArea({
			type: "Polygon",
			coordinates: [square(0, 0, 10, 10).coordinates[0]!, square(2, 2, 8, 8).coordinates[0]!],
		})

		expect(polar).toBeLessThan(equatorial * 0.6)
		expect(withHole).toBeLessThan(equatorial * 0.7)
	})
})
