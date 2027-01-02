// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isPostalAddressID } from "@mailwoman/address-id"
import { block } from "@mailwoman/match"
import { describe, expect, it } from "vitest"

import { addressIDBlockingKey, recordPostalID } from "#address-key"
import type { SourceRecord } from "#types"

function record(id: string, raw: string, lat: number, lon: number, geocoded = true): SourceRecord {
	return {
		id,
		source: null,
		name: null,
		organization: null,
		phone: null,
		email: null,
		attributes: null,
		raw: null,
		address: {
			components: {},
			blockingKey: raw.toLowerCase(),
			raw,
			formatted: null,
			geocode: geocoded
				? {
						coordinate: { latitude: lat, longitude: lon },
						tier: "address_point",
						uncertaintyMeters: 1,
						hierarchy: null,
						poBox: null,
						multiUnit: null,
					}
				: null,
		},
	}
}

describe("recordPostalID", () => {
	it("derives a stable id from a geocoded record", () => {
		const id = recordPostalID(record("1", "100 Congress Ave, Austin, TX 78701", 30.2672, -97.7431))
		expect(id).not.toBeNull()
		expect(isPostalAddressID(id!)).toBe(true)
	})

	it("gives the same id to two records at the same place with the same address", () => {
		const a = recordPostalID(record("1", "100 Congress Ave, Austin, TX 78701", 30.2672, -97.7431))
		const b = recordPostalID(record("2", "100 CONGRESS AVE, austin, tx 78701", 30.2672, -97.7431))
		expect(a).toBe(b)
	})

	it("returns null for an un-geocoded record (no coordinate → no locality cell)", () => {
		expect(recordPostalID(record("3", "100 Congress Ave", 0, 0, false))).toBeNull()
	})

	it("anchors cross-script US and JP queries on resolved canonicalAddress", () => {
		const usCoord = { latitude: 37.422, longitude: -122.084 }
		const usCanonical = "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

		const jpQuery = record("jp-to-us", "マウンテンビュー アンフィシアター 1600", usCoord.latitude, usCoord.longitude)
		jpQuery.address!.components = { country: "US", region: "California" }
		jpQuery.address!.geocode!.canonicalAddress = usCanonical
		jpQuery.address!.geocode!.country = "US"
		jpQuery.address!.geocode!.region = "CA"

		const enQuery = record(
			"en-to-us",
			"1600 Amphitheatre Pkwy, Mountain View, CA 94043",
			usCoord.latitude,
			usCoord.longitude
		)
		enQuery.address!.components = { country: "US", region: "CA" }
		enQuery.address!.geocode!.canonicalAddress = usCanonical
		enQuery.address!.geocode!.country = "US"
		enQuery.address!.geocode!.region = "CA"

		const usIDFromJP = recordPostalID(jpQuery)
		const usIDFromEN = recordPostalID(enQuery)
		expect(usIDFromJP).not.toBeNull()
		expect(usIDFromJP).toBe(usIDFromEN)
		expect(usIDFromJP!.startsWith("us-ca.")).toBe(true)

		// Non-code region name ("California", "東京都") must not throw.
		const fullRegion = record("full-reg", "1600 Amphitheatre Pkwy", usCoord.latitude, usCoord.longitude)
		fullRegion.address!.components = { country: "US", region: "California" }
		fullRegion.address!.geocode!.canonicalAddress = usCanonical
		expect(() => recordPostalID(fullRegion)).not.toThrow()
		expect(recordPostalID(fullRegion)!.startsWith("us.")).toBe(true)

		const jpCoord = { latitude: 35.658, longitude: 139.7016 }
		const jpCanonical = "東京都渋谷区渋谷2丁目21-1"

		const enToJP = record("en-to-jp", "2-21-1 Shibuya, Shibuya-ku, Tokyo", jpCoord.latitude, jpCoord.longitude)
		enToJP.address!.components = { country: "JP", region: "東京都" }
		enToJP.address!.geocode!.canonicalAddress = jpCanonical
		enToJP.address!.geocode!.country = "JP"
		enToJP.address!.geocode!.region = "13"

		const jaToJP = record("ja-to-jp", "東京都渋谷区渋谷2-21-1", jpCoord.latitude, jpCoord.longitude)
		jaToJP.address!.components = { country: "JP", region: "東京都" }
		jaToJP.address!.geocode!.canonicalAddress = jpCanonical
		jaToJP.address!.geocode!.country = "JP"
		jaToJP.address!.geocode!.region = "13"

		const jpIDFromEN = recordPostalID(enToJP)
		const jpIDFromJA = recordPostalID(jaToJP)
		expect(jpIDFromEN).not.toBeNull()
		expect(jpIDFromEN).toBe(jpIDFromJA)
		expect(jpIDFromEN!.startsWith("jp-13.")).toBe(true)
	})
})

describe("addressIDBlockingKey", () => {
	it("blocks records that share an address-id together", () => {
		const a = record("1", "100 Congress Ave, Austin, TX 78701", 30.2672, -97.7431)
		const b = record("2", "100 Congress Ave, Austin, TX 78701", 30.2672, -97.7431)
		const c = record("3", "1 Infinite Loop, Cupertino, CA 95014", 37.3318, -122.0312)
		const { pairs } = block([a, b, c], [addressIDBlockingKey()])
		// a + b share the address-id → one candidate pair.
		// C has no matching member.
		expect(pairs).toHaveLength(1)
		expect([pairs[0]![0].id, pairs[0]![1].id].toSorted()).toEqual(["1", "2"])
	})
})
