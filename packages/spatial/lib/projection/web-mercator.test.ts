// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	lonLatToQuadkey,
	lonLatToUnitMercator,
	lonLatToWebMercator,
	webMercatorToLonLat,
} from "#projection/web-mercator"

describe("Web Mercator projection", () => {
	test("round-trips WGS84 longitude and latitude through EPSG:3857 meters", () => {
		const [x, y] = lonLatToWebMercator(-73.969, 40.663)

		expect(x).toBeCloseTo(-8_234_191.2, 0)
		expect(y).toBeCloseTo(4_962_760.6, 0)

		const [lon, lat] = webMercatorToLonLat(x, y)

		expect(lon).toBeCloseTo(-73.969, 6)
		expect(lat).toBeCloseTo(40.663, 6)
	})

	test("maps null island to the center of the unit square and clamps polar latitudes", () => {
		expect(lonLatToUnitMercator(0, 0)).toEqual([0.5, 0.5])

		const [, northY] = lonLatToUnitMercator(0, 90)
		const [, southY] = lonLatToUnitMercator(0, -90)

		expect(northY).toBeCloseTo(0, 6)
		expect(southY).toBeLessThan(1)
		expect(southY).toBeGreaterThan(0.999)
	})

	test("computes zoom-9 Bing quadkeys", () => {
		expect(lonLatToQuadkey(-73.969, 40.663, 9)).toBe("032010110")
	})
})
