// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type {
	AddressPointLookup,
	InterpolationLookup,
	RegionDatabases,
	StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import { describe, expect, it } from "vitest"

import { firstCoveringSource, type NationalDatabaseSource } from "#geocode/layers/contributions"

function fakeSource(entries: Readonly<Record<string, RegionDatabases>>): NationalDatabaseSource {
	return {
		for: (country) => entries[country.toLowerCase()] ?? {},
		[Symbol.dispose]: () => undefined,
	}
}

describe("firstCoveringSource", () => {
	it("returns {} when there are no sources or no source covers the country", () => {
		expect(firstCoveringSource([])("gb")).toEqual({})
		expect(firstCoveringSource([fakeSource({ fr: { addressPoints: { find: () => null } } })])("gb")).toEqual({})
	})

	it("merges addressPoints and streetCentroids across separate sources in priority order", () => {
		const customerPoints: AddressPointLookup = { find: () => null }
		const fallbackPoints: AddressPointLookup = { find: () => null }
		const openRoadsStreets: StreetCentroidLookup = { find: () => null }
		const secondaryStreets: StreetCentroidLookup = { find: () => null }
		const interp: InterpolationLookup = { find: () => null, radiusCalibration: null }

		const merged = firstCoveringSource([
			fakeSource({ gb: { addressPoints: customerPoints } }),
			fakeSource({ gb: { streetCentroids: openRoadsStreets } }),
			fakeSource({ gb: { addressPoints: fallbackPoints, streetCentroids: secondaryStreets, interpolation: interp } }),
		])("gb")

		expect(merged.addressPoints).toBe(customerPoints)
		expect(merged.streetCentroids).toBe(openRoadsStreets)
		expect(merged.interpolation).toBe(interp)
	})

	it("preserves later addressPoints when an earlier source supplies only streetCentroids", () => {
		const openRoadsStreets: StreetCentroidLookup = { find: () => null }
		const overturePoints: AddressPointLookup = { find: () => null }

		const merged = firstCoveringSource([
			fakeSource({ gb: { streetCentroids: openRoadsStreets } }),
			fakeSource({ gb: { addressPoints: overturePoints } }),
		])("gb")

		expect(merged.streetCentroids).toBe(openRoadsStreets)
		expect(merged.addressPoints).toBe(overturePoints)
	})
})
