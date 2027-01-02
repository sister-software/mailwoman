// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { type AddressGeocode, type PostalAddress, toPostalAddress, withGeocode } from "#address"

const US: PostalAddress["components"] = {
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
	country: "US",
}

describe("toPostalAddress", () => {
	it("fills the tagged pre-geocode blocking key and a single-line formatted form", () => {
		const record = toPostalAddress(US)

		expect(record.blockingKey).toBe("hn=123|st=main st|loc=portland|reg=or|pc=97201|cc=us")
		expect(record.components).toBe(US)
		expect(record.formatted).toBeTruthy()
		expect(record.formatted).not.toContain("\n")
		expect(record.formatted).toContain("Portland")
	})

	it("derives the country from the component when not given explicitly", () => {
		const record = toPostalAddress({ locality: "Paris", postcode: "75008", country: "FR" })
		expect(record.blockingKey).toContain("loc=paris")
		expect(record.formatted).toContain("Paris")
	})

	it("skips the formatted form when format is false", () => {
		const record = toPostalAddress(US, { format: false })
		expect(record.formatted).toBeNull()
		expect(record.blockingKey).toBeTruthy()
	})

	it("retains the raw input as provenance when provided", () => {
		const record = toPostalAddress(US, { raw: "123 Main St, Portland OR 97201" })
		expect(record.raw).toBe("123 Main St, Portland OR 97201")
	})

	it("starts with no geocode", () => {
		expect(toPostalAddress(US).geocode).toBeNull()
	})
})

describe("withGeocode", () => {
	const geocode: AddressGeocode = {
		coordinate: { latitude: 45.5152, longitude: -122.6784 },
		tier: "address_point",
		uncertaintyMeters: 1,
		hierarchy: [
			{ tag: "locality", value: "Portland", placeID: "101715829" },
			{ tag: "region", value: "Oregon", placeID: "85688513" },
		],
		poBox: null,
		multiUnit: null,
	}

	it("attaches a resolved geocode without mutating the original record", () => {
		const base = toPostalAddress(US)
		const located = withGeocode(base, geocode)

		expect(base.geocode).toBeNull()
		expect(located.geocode).toBe(geocode)
		expect(located.geocode?.tier).toBe("address_point")
		expect(located.blockingKey).toBe(base.blockingKey)
	})
})

describe("addressBlockingKey", () => {
	it("sorts intersection legs and folds non-Latin and non-NFKD Latin scripts", () => {
		const a = toPostalAddress({
			intersection_a: "Main St",
			intersection_b: "Oak Ave",
			locality: "Portland",
		}).blockingKey
		const b = toPostalAddress({
			intersection_a: "Oak Ave",
			intersection_b: "Main St",
			locality: "Portland",
		}).blockingKey
		expect(a).toBe(b)
		expect(a).toContain("ix=main st oak ave")

		const jp = toPostalAddress({ prefecture: "東京都", municipality: "渋谷区", block: "1", sub_block: "2" }).blockingKey
		expect(jp).toContain("pref=東京都")
		expect(jp).toContain("mun=渋谷区")
		expect(jp).toContain("blk=1")
		expect(jp).toContain("sblk=2")

		const de = toPostalAddress({ street: "Straße", house_number: "1", country: "DE" }).blockingKey
		expect(de).toContain("strasse")
	})

	it("excludes venue and attention and strips prefixes for fuzzy comparison", () => {
		const key = toPostalAddress({ venue: "Acme Clinic", attention: "Front Desk", locality: "Reno" }).blockingKey
		expect(key).toBe("loc=reno")
		expect(toPostalAddress({ venue: "Acme" }).blockingKey).toBe("")
	})
})
