// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { resultUsesOSMSource } from "@mailwoman/api-kit"
import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { AddressPointRecord } from "@mailwoman/core/resolver"
import { LicenseObligation } from "@mailwoman/license/obligations"
import { describe, expect, it } from "vitest"

import { extractGeocodeResult } from "#geocode/result"
import { buildStandardizedProjection, buildTreeFromComponents } from "#geocode/result/standardized"

function makeResolvedTree(params: {
	raw: string
	houseNumber: string
	street: string
	unit?: string
	locality: string
	region?: string
	postcode?: string
	country: string
	apMeta: Record<string, unknown>
	resolvedLocalityName?: string
}): AddressTree {
	const streetChildren: AddressNode[] = [
		{
			tag: "house_number",
			value: params.houseNumber,
			start: 0,
			end: params.houseNumber.length,
			confidence: 0.99,
			children: [],
			metadata: { resolution_tier: "address_point" },
		},
	]

	const streetNode: AddressNode = {
		tag: "street",
		value: params.street,
		start: params.houseNumber.length + 1,
		end: params.houseNumber.length + 1 + params.street.length,
		confidence: 0.99,
		children: streetChildren,
		metadata: {
			resolution_tier: "address_point",
			address_point: params.apMeta,
		},
	}

	const roots: AddressNode[] = [streetNode]

	if (params.unit) {
		roots.push({
			tag: "unit",
			value: params.unit,
			start: 20,
			end: 20 + params.unit.length,
			confidence: 0.95,
			children: [],
		})
	}

	roots.push({
		tag: "locality",
		value: params.locality,
		start: 30,
		end: 30 + params.locality.length,
		confidence: 0.98,
		lat: 47.674,
		lon: -122.1215,
		placeID: "wof:101729803",
		sourceID: "locality:101729803",
		children: [],
		metadata: {
			resolver_name: params.resolvedLocalityName ?? params.locality,
			resolver_country: params.country,
		},
	})

	if (params.region) {
		roots.push({
			tag: "region",
			value: params.region,
			start: 45,
			end: 45 + params.region.length,
			confidence: 0.99,
			lat: 47.4,
			lon: -120.5,
			placeID: "wof:85688623",
			sourceID: "region:85688623",
			children: [],
			metadata: {
				resolver_name: params.region,
				resolver_country: params.country,
			},
		})
	}

	if (params.postcode) {
		roots.push({
			tag: "postcode",
			value: params.postcode,
			start: 50,
			end: 50 + params.postcode.length,
			confidence: 0.99,
			children: [],
		})
	}

	return { raw: params.raw, roots }
}

const REDMOND_RECORD: AddressPointRecord = {
	streetRaw: "Northeast ONE MICROSOFT Way",
	number: "15860",
	unit: null,
	postcode: "98052",
	locality: "REDMOND",
	region: "WA",
	names: [
		{ level: "locality", form: "postal", value: "REDMOND" },
		{ level: "region", form: "written", value: "WA" },
	],
	adminCode: "5357535",
	authority: "co.king.wa.us",
	source: "usgov-nad",
	license: "LicenseRef-USGov-Public-Domain",
	sourceRecordID: "NAD-1197343",
	sourceTextDisagreement: false,
}

describe("buildStandardizedProjection", () => {
	it("returns ACCEPT with zero semantic corrections and separate formatting_changes on a valid address", () => {
		const raw = "15860 Northeast One Microsoft Way, Redmond, Washington 98052"

		const tree = makeResolvedTree({
			raw,
			houseNumber: "15860",
			street: "Northeast One Microsoft Way",
			locality: "Redmond",
			region: "Washington",
			postcode: "98052",
			country: "US",
			apMeta: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "written",
				record: REDMOND_RECORD,
			},
		})

		const result: GeocodeResult = extractGeocodeResult(raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		// Top-level parsed fields stay verbatim.
		expect(result.street).toBe("Northeast One Microsoft Way")
		expect(result.locality).toBe("Redmond")
		expect(result.region).toBe("Washington")
		expect(result.postcode).toBe("98052")
		expect(result.components.street).toBe("Northeast One Microsoft Way")

		const std = result.standardized!

		expect(std.action).toBe("ACCEPT")
		expect(std.basis).toBe("address_point")
		expect(std.standard).toBe("usps-pub28")
		expect(std.formatted).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")
		expect(std.lines).toEqual(["15860 NE ONE MICROSOFT WAY", "REDMOND WA  98052"])
		expect(std.single_line).toBe("15860 NE ONE MICROSOFT WAY REDMOND WA  98052")

		// Stylistic USPS Pub 28 rewrites live strictly in formatting_changes with zero semantic corrections.
		expect(std.corrections).toEqual([])
		expect(std.formatting_changes.map((c) => c.field).toSorted()).toEqual(["locality", "region", "street"])

		expect(std.field_provenance).toMatchObject({
			house_number: "verified",
			street: "verified",
			locality: "verified",
			region: "verified",
			postcode: "verified",
		})

		expect(std.source_text_disagreement).toBe(false)
		expect(resultUsesOSMSource(result)).toBe(false)
	})

	it("never lets a base-building hit verify a missing unit and marks unit unverified with action CONFIRM", () => {
		const raw = "700 Tower Ave Apt 999, Green Bay, WI 54304"

		const baseRecord: AddressPointRecord = {
			streetRaw: "Tower Ave",
			number: "700",
			unit: null,
			postcode: "54304",
			locality: "GREEN BAY",
			region: "WI",
			names: [
				{ level: "locality", form: "postal", value: "GREEN BAY" },
				{ level: "region", form: "written", value: "WI" },
			],
			adminCode: null,
			authority: "co.brown.wi.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-700-BASE",
			sourceTextDisagreement: false,
		}

		const tree = makeResolvedTree({
			raw,
			houseNumber: "700",
			street: "Tower Ave",
			unit: "Apt 999",
			locality: "Green Bay",
			region: "WI",
			postcode: "54304",
			country: "US",
			apMeta: {
				lat: 44.51,
				lon: -88.05,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "700",
				number_match: "written",
				matched_street: "tower avenue",
				street_match: "written",
				unit_matched: false,
				record: baseRecord,
			},
		})

		const result = extractGeocodeResult(raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		const std = result.standardized!

		expect(std.action).toBe("CONFIRM")
		expect(std.components.unit).toBe("APT 999")
		expect(std.field_provenance.unit).toBe("unverified")
		expect(std.field_provenance.unit).not.toBe("verified")
		expect(std.corrections.find((c) => c.field === "unit")).toBeUndefined()
		expect(std.issues.some((issue) => issue.code === "unverified_unit" && issue.field === "unit")).toBe(true)
		expect(result.unit).toBe("Apt 999")
	})

	it("marks a matched unit as verified and returns ACCEPT when unitMatched is true", () => {
		const raw = "700 Tower Ave Apt 205, Green Bay, WI 54304"

		const unitRecord: AddressPointRecord = {
			streetRaw: "Tower Ave",
			number: "700",
			unit: "Apt 205",
			postcode: "54304",
			locality: "GREEN BAY",
			region: "WI",
			names: [
				{ level: "locality", form: "postal", value: "GREEN BAY" },
				{ level: "region", form: "written", value: "WI" },
			],
			adminCode: null,
			authority: "co.brown.wi.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-700-205",
			sourceTextDisagreement: false,
		}

		const tree = makeResolvedTree({
			raw,
			houseNumber: "700",
			street: "Tower Ave",
			unit: "Apt 205",
			locality: "Green Bay",
			region: "WI",
			postcode: "54304",
			country: "US",
			apMeta: {
				lat: 44.512,
				lon: -88.05,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "700",
				number_match: "written",
				matched_street: "tower avenue",
				street_match: "written",
				unit_matched: true,
				record: unitRecord,
			},
		})

		const result = extractGeocodeResult(raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		expect(result.standardized?.action).toBe("ACCEPT")
		expect(result.standardized?.field_provenance.unit).toBe("verified")
		expect(result.standardized?.issues).toEqual([])
	})

	it("preserves caller house-number suffix on numberMatch === base and marks house_number unverified", () => {
		const raw = "10A Main St, Adell, WI 53001"

		const baseRecord: AddressPointRecord = {
			streetRaw: "Main St",
			number: "10",
			unit: null,
			postcode: "53001",
			locality: "ADELL",
			region: "WI",
			names: [
				{ level: "locality", form: "postal", value: "ADELL" },
				{ level: "region", form: "written", value: "WI" },
			],
			adminCode: null,
			authority: null,
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-10",
			sourceTextDisagreement: false,
		}

		const tree = makeResolvedTree({
			raw,
			houseNumber: "10A",
			street: "Main St",
			locality: "Adell",
			region: "WI",
			postcode: "53001",
			country: "US",
			apMeta: {
				lat: 43.6,
				lon: -88,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "10",
				number_match: "base",
				matched_street: "main street",
				street_match: "written",
				record: baseRecord,
			},
		})

		const result = extractGeocodeResult(raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		const std = result.standardized!

		expect(std.action).toBe("CONFIRM")
		expect(std.components.house_number).toBe("10A")
		expect(std.formatted).toBe("10A MAIN ST\nADELL WI  53001")
		expect(std.field_provenance.house_number).toBe("unverified")
		expect(std.corrections.find((c) => c.field === "house_number")).toBeUndefined()
		expect(std.issues.some((issue) => issue.code === "house_number_suffix_unverified")).toBe(true)
	})

	it("degrades OSM-backed records to input_only / ABSTAIN with zero OSM leakage when allowOSMStandardization is false, and stamps ODbL when opted in", () => {
		const raw = "100 Friedrichstrase, 10117 Berlen"

		const osmRecord: AddressPointRecord = {
			streetRaw: "Friedrichstraße",
			number: "100",
			unit: null,
			postcode: "10117",
			locality: "Berlin",
			names: [{ level: "locality", form: "written", value: "Berlin" }],
			adminCode: null,
			authority: null,
			source: "openstreetmap:de",
			license: "ODbL-1.0",
			sourceRecordID: "osm:N100",
			sourceTextDisagreement: false,
		}

		const tree = makeResolvedTree({
			raw,
			houseNumber: "100",
			street: "Friedrichstrase",
			locality: "Berlen",
			postcode: "10117",
			country: "DE",
			resolvedLocalityName: "Berlin",
			apMeta: {
				lat: 52.5208,
				lon: 13.3883,
				source: "openstreetmap:de",
				release: "2026-10-26",
				matched_number: "100",
				number_match: "written",
				matched_street: "friedrichstrasse",
				street_match: "fuzzy-edit1",
				record: osmRecord,
			},
		})

		const baseResult = extractGeocodeResult(raw, tree)

		const blocked = buildStandardizedProjection(baseResult, tree, {
			standard: "din-5008",
			allowOSMStandardization: false,
		})

		expect(blocked.action).toBe("ABSTAIN")
		expect(blocked.basis).toBe("input_only")
		expect(blocked.corrections).toEqual([])
		expect(blocked.record_source).toBeNull()
		expect(blocked.issues.some((issue) => issue.code === "osm_standardization_disallowed")).toBe(true)
		expect(resultUsesOSMSource({ standardized: blocked })).toBe(false)

		const allowed = buildStandardizedProjection(baseResult, tree, {
			standard: "din-5008",
			allowOSMStandardization: true,
		})

		expect(allowed.action).toBe("FIX")
		expect(allowed.basis).toBe("address_point")

		expect(allowed.record_source).toMatchObject({
			source: "openstreetmap:de",
			license: "ODbL-1.0",
			obligations: expect.arrayContaining([LicenseObligation.Attribution, LicenseObligation.ShareAlike]),
		})

		expect(allowed.corrections.length).toBeGreaterThanOrEqual(1)

		for (const correction of allowed.corrections) {
			expect(correction.source).toBe("openstreetmap:de")
			expect(correction.license).toBe("ODbL-1.0")
			expect(correction.obligations).toContain(LicenseObligation.ShareAlike)
		}

		expect(resultUsesOSMSource({ standardized: allowed })).toBe(true)
	})

	it("emits action CONFIRM and source_text_disagreement issue when multi-source text disagrees", () => {
		const raw = "15860 NE ONE MICROSOFT WAY, REDMOND WA 98052"

		const tree = makeResolvedTree({
			raw,
			houseNumber: "15860",
			street: "NE ONE MICROSOFT WAY",
			locality: "REDMOND",
			region: "WA",
			postcode: "98052",
			country: "US",
			apMeta: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "written",
				record: { ...REDMOND_RECORD, sourceTextDisagreement: true },
			},
		})

		const result = extractGeocodeResult(raw, tree, { includeStandardized: true, postalStandard: "usps-pub28" })

		expect(result.standardized?.action).toBe("CONFIRM")
		expect(result.standardized?.source_text_disagreement).toBe(true)
		expect(result.standardized?.issues.some((issue) => issue.code === "source_text_disagreement")).toBe(true)
	})

	it("buildTreeFromComponents preserves street prefix, base, and suffix in postal span order", () => {
		const tree = buildTreeFromComponents(
			{
				house_number: "15860",
				street_prefix: "NE",
				street: "One Microsoft",
				street_suffix: "Way",
				locality: "Redmond",
				region: "WA",
			},
			"15860 NE One Microsoft Way\nRedmond WA"
		)

		const street = tree.roots.find((n) => n.tag === "street")!
		const prefix = street.children.find((n) => n.tag === "street_prefix")!
		const suffix = street.children.find((n) => n.tag === "street_suffix")!

		expect(prefix.start).toBeLessThan(street.start)
		expect(street.start).toBeLessThan(suffix.start)
	})

	it("preserves exact native-script and exonym locality names on admin hits without emitting semantic corrections", () => {
		const cases = [
			{ raw: "عمان", locality: "عمان", resolvedName: "Amman", country: "JO", placeID: "wof:421200421" },
			{ raw: "Brugia", locality: "Brugia", resolvedName: "Brugge", country: "BE", placeID: "wof:101748097" },
			{
				raw: "ואדי אל-פארעה",
				locality: "ואדי אל-פארעה",
				resolvedName: "Wadi al Far'a",
				country: "PS",
				placeID: "wof:101921275",
			},
		] as const

		for (const item of cases) {
			const tree: AddressTree = {
				raw: item.raw,
				roots: [
					{
						tag: "locality",
						value: item.locality,
						start: 0,
						end: item.locality.length,
						confidence: 0.99,
						lat: 31.95,
						lon: 35.93,
						placeID: item.placeID,
						sourceID: `locality:${item.placeID.slice(4)}`,
						children: [],
						metadata: {
							resolver_name: item.resolvedName,
							resolver_country: item.country,
							resolver_matched_alias: true,
							resolver_exact_match: true,
						},
					},
				],
			}

			const result = extractGeocodeResult(item.raw, tree, { includeStandardized: true })
			const std = result.standardized!

			expect(std.action, item.raw).toBe("ACCEPT")
			expect(std.basis, item.raw).toBe("admin")
			expect(std.components.locality, item.raw).toBe(item.locality)
			expect(std.formatted, item.raw).toBe(item.locality)
			expect(std.corrections, item.raw).toEqual([])
			expect(std.field_provenance.locality, item.raw).toBe("verified")
		}
	})

	it("emits FIX and a semantic locality correction on genuine admin-tier fuzzy typo recovery", () => {
		const raw = "Redmund, WA"

		const tree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "Redmund",
					start: 0,
					end: 7,
					confidence: 0.98,
					lat: 47.674,
					lon: -122.1215,
					placeID: "wof:101729803",
					sourceID: "locality:101729803",
					children: [],
					metadata: {
						resolver_name: "Redmond",
						resolver_country: "US",
						resolver_exact_match: false,
						resolver_fuzzy_match: true,
					},
				},
				{
					tag: "region",
					value: "WA",
					start: 9,
					end: 11,
					confidence: 0.99,
					lat: 47.4,
					lon: -120.5,
					placeID: "wof:85688623",
					sourceID: "region:85688623",
					children: [],
					metadata: {
						resolver_name: "Washington",
						resolver_country: "US",
					},
				},
			],
		}

		const result = extractGeocodeResult(raw, tree, { includeStandardized: true, postalStandard: "usps-pub28" })
		const std = result.standardized!

		expect(std.action).toBe("FIX")
		expect(std.basis).toBe("admin")
		expect(std.components.locality).toBe("REDMOND")

		expect(std.corrections).toContainEqual(
			expect.objectContaining({
				field: "locality",
				from: "Redmund",
				to: "REDMOND",
				kind: "semantic",
				reason: "gazetteer_locality_correction",
			})
		)
	})

	it("formats region-only, parish-only, and unknown-country admin matches into non-empty standardized output", () => {
		const cases = [
			{ raw: "أبرشية  سانديس", tag: "region" as const, resolvedName: "Sandys", country: "BM", placeID: "wof:85669377" },
			{
				raw: "سینٹ پال پیرش، ڈومینیکا",
				tag: "region" as const,
				resolvedName: "Saint Paul",
				country: "DM",
				placeID: "wof:85670527",
			},
			{
				raw: "سۇغد ۋىلايىتى",
				tag: "region" as const,
				resolvedName: "Leninabad",
				country: "TJ",
				placeID: "wof:85678913",
			},
			{ raw: "بمبور", tag: "locality" as const, resolvedName: "Pampore", country: "XX", placeID: "wof:1125917077" },
		]

		for (const item of cases) {
			const tree: AddressTree = {
				raw: item.raw,
				roots: [
					{
						tag: item.tag,
						value: item.raw,
						start: 0,
						end: item.raw.length,
						confidence: 0.99,
						lat: 32.3,
						lon: -64.86,
						placeID: item.placeID,
						sourceID: `${item.tag}:${item.placeID.slice(4)}`,
						children: [],
						metadata: {
							resolver_name: item.resolvedName,
							resolver_country: item.country,
							resolver_matched_alias: true,
							resolver_exact_match: true,
						},
					},
				],
			}

			const result = extractGeocodeResult(item.raw, tree, { includeStandardized: true })
			const std = result.standardized!

			expect(std.action, item.raw).toBe("ACCEPT")
			expect(std.basis, item.raw).toBe("admin")
			expect(std.formatted.trim().length, item.raw).toBeGreaterThan(0)
			expect(std.single_line.trim().length, item.raw).toBeGreaterThan(0)
			expect(std.lines.length, item.raw).toBeGreaterThan(0)
			expect(std.corrections, item.raw).toEqual([])
		}
	})

	it("preserves valid alternate record names, matched unit designators, and international postcode prefixes without semantic edits", () => {
		const nyRecord: AddressPointRecord = {
			streetRaw: "Mall Drive",
			number: "74",
			unit: "UNIT 103",
			postcode: "11725",
			locality: "Smithtown",
			region: "NY",
			names: [
				{ level: "locality", form: "written", value: "Smithtown" },
				{ level: "locality", form: "written", value: "Commack" },
				{ level: "region", form: "written", value: "NY" },
			],
			adminCode: null,
			authority: "co.suffolk.ny.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-74-MALL",
			sourceTextDisagreement: false,
		}

		const nyTree = makeResolvedTree({
			raw: "74 Mall Drive Ste 103, Commack, NY 11725",
			houseNumber: "74",
			street: "Mall Drive",
			unit: "Ste 103",
			locality: "Commack",
			region: "NY",
			postcode: "11725",
			country: "US",
			apMeta: {
				lat: 40.84,
				lon: -73.29,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "74",
				number_match: "written",
				matched_street: "mall drive",
				street_match: "written",
				unit_matched: true,
				record: nyRecord,
			},
		})

		const nyResult = extractGeocodeResult("74 Mall Drive Ste 103, Commack, NY 11725", nyTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		expect(nyResult.standardized?.action).toBe("ACCEPT")
		expect(nyResult.standardized?.components.locality).toBe("COMMACK")
		expect(nyResult.standardized?.components.unit).toBe("STE 103")
		expect(nyResult.standardized?.corrections).toEqual([])

		// Flat non-US register record with international postcode prefix ("FI-00100" vs "00100") and null record locality.
		const fiRecord: AddressPointRecord = {
			streetRaw: "Malminkatu",
			number: "34",
			unit: null,
			postcode: "00100",
			locality: null,
			names: [],
			adminCode: null,
			authority: null,
			source: "overture:fi/countrywide-fi",
			license: "CC-BY-4.0",
			sourceRecordID: "",
			sourceTextDisagreement: false,
		}

		const fiTree = makeResolvedTree({
			raw: "Malminkatu 34, FI-00100 Helsinki",
			houseNumber: "34",
			street: "Malminkatu",
			locality: "Helsinki",
			postcode: "FI-00100",
			country: "FI",
			apMeta: {
				lat: 60.168,
				lon: 24.931,
				source: "overture:fi/countrywide-fi",
				release: "2026-11-18.0",
				matched_number: "34",
				number_match: "written",
				matched_street: "malminkatu",
				street_match: "written",
				record: fiRecord,
			},
		})

		const fiResult = extractGeocodeResult("Malminkatu 34, FI-00100 Helsinki", fiTree, { includeStandardized: true })

		expect(fiResult.standardized?.action).toBe("ACCEPT")
		expect(fiResult.standardized?.basis).toBe("address_point")
		expect(fiResult.standardized?.record_source?.source).toBe("overture:fi/countrywide-fi")
		expect(fiResult.standardized?.record_source?.license).toBe("CC-BY-4.0")
		expect(fiResult.standardized?.corrections).toEqual([])
	})
})
