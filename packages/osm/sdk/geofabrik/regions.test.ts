// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Every Geofabrik region names valid ISO 3166-1 alpha-2 country codes, every partial
 * country appears in the region's country list, and every URL composes against a base URL.
 */

import { getCountryByAlpha2 } from "@mailwoman/registry/iso3166/records"
import { describe, expect, it } from "vitest"

import { geofabrikExtractURL, geofabrikRegion, geofabrikRegions, geofabrikRegionsHolding } from "#sdk/geofabrik/regions"

describe("the Geofabrik region registry", () => {
	it("lists valid ISO 3166-1 alpha-2 countries and indexes every region by country", () => {
		for (const region of geofabrikRegions()) {
			expect(region.countries.length).toBeGreaterThan(0)

			for (const country of region.countries) {
				expect(getCountryByAlpha2(country), `${region.id} country ${country}`).not.toBeNull()
				expect(geofabrikRegionsHolding(country).map((candidate) => candidate.id)).toContain(region.id)
			}

			for (const partial of region.partial) {
				expect(region.countries).toContain(partial)
			}
		}
	})

	it("composes the latest-extract URL under a base URL", () => {
		const region = geofabrikRegion("/europe/dach/")!

		expect(geofabrikExtractURL(region)).toBe("https://download.geofabrik.de/europe/dach-latest.osm.pbf")

		expect(geofabrikExtractURL(region, "http://mirror.example/osm")).toBe(
			"http://mirror.example/osm/europe/dach-latest.osm.pbf"
		)
	})
})
