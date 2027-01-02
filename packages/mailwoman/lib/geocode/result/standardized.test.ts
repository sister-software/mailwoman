// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { resultUsesOSMSource } from "@mailwoman/api-kit"
import { ComponentMatchGrade, ComponentMatchGradeSchema, type GeocodeResult } from "@mailwoman/core/geocode"
import type { AddressPointRecord } from "@mailwoman/core/resolver"
import { LicenseObligation } from "@mailwoman/license/obligations"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { extractGeocodeResult } from "#geocode/result"
import { buildStandardizedProjection, buildTreeFromComponents } from "#geocode/result/standardized"
import {
	fieldsSemanticallyDiffer,
	isEvidencedAdminLocalityRepair,
	isEvidencedLocalityTypo,
	isEvidencedStreetRecovery,
} from "#geocode/result/standardized/matching"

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

	it("treats ligatures, diacritics, parish/saint abbreviations, canton prefixes, and directional reorders as formatting rather than semantic edits", () => {
		// Swiss canton prefix (`SG 9630` vs `9630`).
		const chRecord: AddressPointRecord = {
			streetRaw: "Lindenhofstrasse",
			number: "8a",
			unit: null,
			postcode: "9630",
			locality: "Wattwil",
			names: [{ level: "locality", form: "written", value: "Wattwil" }],
			adminCode: null,
			authority: null,
			source: "overture:ch",
			license: "CC0-1.0",
			sourceRecordID: "CH-1",
			sourceTextDisagreement: false,
		}

		const chTree = makeResolvedTree({
			raw: "8a Lindenhofstrasse, Wattwil, SG 9630",
			houseNumber: "8a",
			street: "Lindenhofstrasse",
			locality: "Wattwil",
			postcode: "SG 9630",
			country: "CH",
			apMeta: {
				lat: 47.3,
				lon: 9.08,
				source: "overture:ch",
				release: "2026-12-21",
				matched_number: "8a",
				number_match: "written",
				matched_street: "lindenhofstrasse",
				street_match: "written",
				record: chRecord,
			},
		})

		expect(extractGeocodeResult(chTree.raw, chTree, { includeStandardized: true }).standardized?.action).toBe("ACCEPT")

		// Canadian French surface-routed street (`Boulevard De Gaulle` vs `boul. De Gaulle`).
		const caRecord: AddressPointRecord = {
			streetRaw: "boul. De Gaulle",
			number: "270",
			unit: null,
			postcode: "J6K 4X7",
			locality: "Châteauguay",
			names: [{ level: "locality", form: "written", value: "Châteauguay" }],
			adminCode: null,
			authority: null,
			source: "overture:ca",
			license: "CC0-1.0",
			sourceRecordID: "CA-1",
			sourceTextDisagreement: false,
		}

		const caTree = makeResolvedTree({
			raw: "270 Boulevard De Gaulle, Châteauguay, J6K4X7",
			houseNumber: "270",
			street: "Boulevard De Gaulle",
			locality: "Châteauguay",
			postcode: "J6K4X7",
			country: "CA",
			apMeta: {
				lat: 45.36,
				lon: -73.75,
				source: "overture:ca",
				release: "2026-12-21",
				matched_number: "270",
				number_match: "written",
				matched_street: "boulevard de gaulle",
				street_match: "written",
				record: caRecord,
			},
		})

		expect(extractGeocodeResult(caTree.raw, caTree, { includeStandardized: true }).standardized?.action).toBe("ACCEPT")

		// Prefix vs suffix directional reorder (`W 11th St` vs `11th St W`).
		const dirRecord: AddressPointRecord = {
			streetRaw: "11TH ST W",
			number: "1113",
			unit: null,
			postcode: "58237",
			locality: "GRAFTON",
			region: "ND",
			names: [{ level: "locality", form: "postal", value: "GRAFTON" }],
			adminCode: null,
			authority: null,
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "ND-1",
			sourceTextDisagreement: false,
		}

		const dirTree = makeResolvedTree({
			raw: "1113 W 11th St, Grafton, ND 58237",
			houseNumber: "1113",
			street: "W 11th St",
			locality: "Grafton",
			region: "ND",
			postcode: "58237",
			country: "US",
			apMeta: {
				lat: 48.41,
				lon: -97.41,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "1113",
				number_match: "written",
				matched_street: "11th street west",
				street_match: "directional-relaxed",
				record: dirRecord,
			},
		})

		const dirStd = extractGeocodeResult(dirTree.raw, dirTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(dirStd.action).toBe("ACCEPT")
		expect(dirStd.corrections).toEqual([])

		// Latvian parish abbreviation (`Ķekavas pag.` vs `Ķekavas pagasts`) and Nordic `oe`/`ø` (`Snaroeya` vs `SNARØYA`).
		const noRecord: AddressPointRecord = {
			streetRaw: "Furstveien",
			number: "5A",
			unit: null,
			postcode: "1367",
			locality: "SNARØYA",
			names: [{ level: "locality", form: "written", value: "SNARØYA" }],
			adminCode: null,
			authority: null,
			source: "kartverket",
			license: "CC-BY-4.0",
			sourceRecordID: "NO-1",
			sourceTextDisagreement: false,
		}

		const noTree = makeResolvedTree({
			raw: "Furstveien 5A, 1367 Snaroeya",
			houseNumber: "5A",
			street: "Furstveien",
			locality: "Snaroeya",
			postcode: "1367",
			country: "NO",
			apMeta: {
				lat: 59.88,
				lon: 10.61,
				source: "kartverket",
				release: "2026-12-21",
				matched_number: "5a",
				number_match: "written",
				matched_street: "furstveien",
				street_match: "written",
				record: noRecord,
			},
		})

		expect(extractGeocodeResult(noTree.raw, noTree, { includeStandardized: true }).standardized?.action).toBe("ACCEPT")

		// French repetition index abbreviation (`42 t` vs `42 TER`) in Réunion (`RE`).
		const reRecord: AddressPointRecord = {
			streetRaw: "Rue des Remparts",
			number: "42 ter",
			unit: null,
			postcode: "97438",
			locality: "Sainte-Marie",
			names: [{ level: "locality", form: "written", value: "Sainte-Marie" }],
			adminCode: null,
			authority: null,
			source: "ban:re",
			license: "etalab-2.0",
			sourceRecordID: "BAN-RE-1",
			sourceTextDisagreement: false,
		}

		const reTree = makeResolvedTree({
			raw: "42 t Rue des Remparts, 97438 Ste-Marie",
			houseNumber: "42 t",
			street: "Rue des Remparts",
			locality: "Ste-Marie",
			postcode: "97438",
			country: "RE",
			apMeta: {
				lat: -20.89,
				lon: 55.55,
				source: "ban:re",
				release: "2026-12-21",
				matched_number: "42 ter",
				number_match: "respelled",
				matched_street: "rue des remparts",
				street_match: "written",
				record: reRecord,
			},
		})

		expect(extractGeocodeResult(reTree.raw, reTree, { includeStandardized: true }).standardized?.action).toBe("ACCEPT")
	})

	it("emits CONFIRM rather than FIX when a clean input disagrees with a register or admin fuzzy hit without typo evidence", () => {
		// Uncorroborated postal-city vs municipal-town disagreement (`Plainfield` vs `CALAIS`) emits CONFIRM.
		const vtRecord: AddressPointRecord = {
			streetRaw: "Lightening Ridge Rd",
			number: "321",
			unit: null,
			postcode: "05667",
			locality: "CALAIS",
			region: "VT",
			names: [{ level: "locality", form: "written", value: "CALAIS" }],
			adminCode: null,
			authority: null,
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "VT-1",
			sourceTextDisagreement: false,
		}

		const vtTree = makeResolvedTree({
			raw: "321 Lightening Ridge Rd, Plainfield, VT 05667",
			houseNumber: "321",
			street: "Lightening Ridge Rd",
			locality: "Plainfield",
			region: "VT",
			postcode: "05667",
			country: "US",
			apMeta: {
				lat: 44.36,
				lon: -72.45,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "321",
				number_match: "written",
				matched_street: "lightening ridge road",
				street_match: "written",
				record: vtRecord,
			},
		})

		expect(
			extractGeocodeResult(vtTree.raw, vtTree, { includeStandardized: true, postalStandard: "usps-pub28" }).standardized
				?.action
		).toBe("CONFIRM")

		// Uncorroborated admin fuzzy match (`Sankoye` -> `Tankoye` with no region qualifier) emits CONFIRM.
		const adminFuzzyTree: AddressTree = {
			raw: "Sankoye, Senegal",
			roots: [
				{
					tag: "locality",
					value: "Sankoye",
					start: 0,
					end: 7,
					confidence: 0.99,
					lat: 12.6,
					lon: -15.5,
					placeID: "wof:1",
					sourceID: "locality:1",
					children: [],
					metadata: {
						resolver_name: "Tankoye",
						resolver_country: "SN",
						resolver_exact_match: false,
						resolver_fuzzy_match: true,
					},
				},
			],
		}

		expect(
			extractGeocodeResult(adminFuzzyTree.raw, adminFuzzyTree, { includeStandardized: true }).standardized?.action
		).toBe("CONFIRM")
	})

	it("emits CONFIRM rather than FIX on uncorroborated Latin street disagreements and omitted directionals", () => {
		// Uncorroborated street disagreement (exact lookup marked `written`, not `fuzzy-edit1`/`bare-core`) -> CONFIRM.
		const uncorroboratedStreetRecord: AddressPointRecord = {
			streetRaw: "Oak Avenue",
			number: "14",
			unit: null,
			postcode: "98052",
			locality: "REDMOND",
			region: "WA",
			names: [{ level: "locality", form: "postal", value: "REDMOND" }],
			adminCode: null,
			authority: "co.king.wa.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-14-OAK",
			sourceTextDisagreement: false,
		}

		const uncorroboratedTree = makeResolvedTree({
			raw: "14 Oak Street, Redmond, WA 98052",
			houseNumber: "14",
			street: "Oak Street",
			locality: "Redmond",
			region: "WA",
			postcode: "98052",
			country: "US",
			apMeta: {
				lat: 47.674,
				lon: -122.1215,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "14",
				number_match: "written",
				matched_street: "oak avenue",
				street_match: "written",
				record: uncorroboratedStreetRecord,
			},
		})

		const uncorroboratedStd = extractGeocodeResult(uncorroboratedTree.raw, uncorroboratedTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(uncorroboratedStd.action).toBe("CONFIRM")
		expect(uncorroboratedStd.suggestions?.length).toBeGreaterThanOrEqual(1)

		// A caller-stated directional differing from the register (`N Main St` vs `S Main St`) emits CONFIRM.
		const conflictDirRecord: AddressPointRecord = {
			streetRaw: "S Main St",
			number: "100",
			unit: null,
			postcode: "98052",
			locality: "REDMOND",
			region: "WA",
			names: [{ level: "locality", form: "postal", value: "REDMOND" }],
			adminCode: null,
			authority: "co.king.wa.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-100-S-MAIN",
			sourceTextDisagreement: false,
		}

		const conflictDirTree = makeResolvedTree({
			raw: "100 N Main St, Redmond, WA 98052",
			houseNumber: "100",
			street: "N Main St",
			locality: "Redmond",
			region: "WA",
			postcode: "98052",
			country: "US",
			apMeta: {
				lat: 47.674,
				lon: -122.1215,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "100",
				number_match: "written",
				matched_street: "south main street",
				street_match: "directional-relaxed",
				record: conflictDirRecord,
			},
		})

		expect(
			extractGeocodeResult(conflictDirTree.raw, conflictDirTree, {
				includeStandardized: true,
				postalStandard: "usps-pub28",
			}).standardized?.action
		).toBe("CONFIRM")

		// Omitted directional (`One Microsoft Way` -> `NE One Microsoft Way`) emits non-mutating CONFIRM with suggestion.
		const omittedDirTree = makeResolvedTree({
			raw: "15860 One Microsoft Way, Redmond, WA 98052",
			houseNumber: "15860",
			street: "One Microsoft Way",
			locality: "Redmond",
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
				street_match: "directional-relaxed",
				record: REDMOND_RECORD,
			},
		})

		const omittedDirStd = extractGeocodeResult(omittedDirTree.raw, omittedDirTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(omittedDirStd.action).toBe("CONFIRM")
		expect(omittedDirStd.corrections).toEqual([])
		expect(omittedDirStd.components.street).toBe("ONE MICROSOFT WAY")
		expect(omittedDirStd.suggestions?.[0]?.formatted).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")
	})

	it("populates unified Did-You-Mean suggestions[] on CONFIRM/ABSTAIN, omits them on ACCEPT, and blocks OSM suggestions when disallowed", () => {
		// Clean ACCEPT keeps suggestions absent.
		const cleanTree = makeResolvedTree({
			raw: "15860 Northeast One Microsoft Way, Redmond, WA 98052",
			houseNumber: "15860",
			street: "Northeast One Microsoft Way",
			locality: "Redmond",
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
				record: REDMOND_RECORD,
			},
		})

		const cleanStd = extractGeocodeResult(cleanTree.raw, cleanTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(cleanStd.action).toBe("ACCEPT")
		expect(cleanStd.suggestions).toBeUndefined()

		// ABSTAIN populates top-N ranked suggestions capped at 5, filtering out OSM candidates when disallowed.
		const emptyTree: AddressTree = { raw: "Missis", roots: [] }
		const ambiguousResult = extractGeocodeResult("Missis", emptyTree)

		ambiguousResult.candidates = [
			{
				name: "Mississauga, ON",
				tag: "locality",
				value: "Missis",
				placetype: "locality",
				lat: 43.589,
				lon: -79.6441,
				countryCode: "CA",
				placeID: "wof:101736545",
				score: 9.2,
			},
			{
				name: "OSM Secret Place",
				tag: "locality",
				value: "Missis",
				placetype: "locality",
				lat: 44,
				lon: -80,
				countryCode: "CA",
				placeID: "openstreetmap:ca:12345",
				score: 9.1,
			},
			{
				name: "Mississippi, US",
				tag: "region",
				value: "Missis",
				placetype: "region",
				lat: 32.3547,
				lon: -89.3985,
				countryCode: "US",
				placeID: "wof:85688615",
				score: 8.7,
			},
			{
				name: "Missoula, MT",
				tag: "locality",
				value: "Missis",
				placetype: "locality",
				lat: 46.8721,
				lon: -113.994,
				countryCode: "US",
				placeID: "wof:101718323",
				score: 7.9,
			},
			{
				name: "Mission, TX",
				tag: "locality",
				value: "Missis",
				placetype: "locality",
				lat: 26.2159,
				lon: -98.3253,
				countryCode: "US",
				placeID: "wof:101725311",
				score: 7.4,
			},
			{
				name: "Mission Viejo, CA",
				tag: "locality",
				value: "Missis",
				placetype: "locality",
				lat: 33.6,
				lon: -117.672,
				countryCode: "US",
				placeID: "wof:85923517",
				score: 7.1,
			},
			{
				name: "Missillac, FR",
				tag: "locality",
				value: "Missis",
				placetype: "locality",
				lat: 47.482,
				lon: -2.158,
				countryCode: "FR",
				placeID: "wof:101750001",
				score: 6,
			},
		]

		const strictProjection = buildStandardizedProjection(ambiguousResult, emptyTree, {
			allowOSMStandardization: false,
			excludeOSMSources: true,
		})

		expect(strictProjection.action).toBe("ABSTAIN")
		expect(strictProjection.suggestions).toHaveLength(5)

		expect(strictProjection.suggestions?.map((s) => s.label)).toEqual([
			"Mississauga, ON",
			"Mississippi, US",
			"Missoula, MT",
			"Mission, TX",
			"Mission Viejo, CA",
		])

		expect(strictProjection.suggestions?.some((s) => s.label.includes("OSM"))).toBe(false)
		expect(strictProjection.suggestions?.[0]?.marginToTop).toBe(0)
		expect(strictProjection.suggestions?.[1]?.marginToTop).toBeCloseTo(0.5, 4)
		expect(resultUsesOSMSource({ standardized: strictProjection })).toBe(false)
	})

	it("demotes postcode_unfollowed to CONFIRM with register suggestion without mutating caller components while keeping postcode_edit1_recovered as FIX", () => {
		const wiRecord: AddressPointRecord = {
			streetRaw: "Blanchard St",
			number: "6840",
			unit: null,
			postcode: "53213",
			locality: "WAUWATOSA",
			region: "WI",
			names: [{ level: "locality", form: "postal", value: "WAUWATOSA" }],
			adminCode: null,
			authority: "co.milwaukee.wi.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-6840",
			sourceTextDisagreement: false,
		}

		// postcode_unfollowed -> CONFIRM, caller postcode preserved, register postcode in suggestions[].
		const unfollowedTree = makeResolvedTree({
			raw: "6840 Blanchard St, Wauwatosa, WI 53299",
			houseNumber: "6840",
			street: "Blanchard St",
			locality: "Wauwatosa",
			region: "WI",
			postcode: "53299",
			country: "US",
			apMeta: {
				lat: 43.0512,
				lon: -88.005,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "6840",
				number_match: "written",
				matched_street: "blanchard street",
				street_match: "written",
				postcode_match: "unfollowed",
				record: wiRecord,
			},
		})

		const unfollowedStd = extractGeocodeResult(unfollowedTree.raw, unfollowedTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(unfollowedStd.action).toBe("CONFIRM")
		expect(unfollowedStd.components.postcode).toBe("53299")
		expect(unfollowedStd.formatted).toContain("53299")
		expect(unfollowedStd.corrections).toEqual([])
		expect(unfollowedStd.issues.some((issue) => issue.code === "postcode_unfollowed")).toBe(true)

		expect(unfollowedStd.suggestions?.[0]).toMatchObject({
			reason: "postcode_unfollowed",
			basis: "address_point",
			source: "usgov-nad",
			components: expect.objectContaining({ postcode: "53213" }),
		})

		// Corroborated 1-edit postcode typo (`53231` -> `53213`) stays automatic FIX.
		const edit1Tree = makeResolvedTree({
			raw: "6840 Blanchard St, Wauwatosa, WI 53231",
			houseNumber: "6840",
			street: "Blanchard St",
			locality: "Wauwatosa",
			region: "WI",
			postcode: "53231",
			country: "US",
			apMeta: {
				lat: 43.0512,
				lon: -88.005,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "6840",
				number_match: "written",
				matched_street: "blanchard street",
				street_match: "written",
				postcode_match: "edit1",
				record: wiRecord,
			},
		})

		const edit1Std = extractGeocodeResult(edit1Tree.raw, edit1Tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(edit1Std.action).toBe("FIX")
		expect(edit1Std.components.postcode).toBe("53213")

		expect(edit1Std.corrections).toContainEqual(
			expect.objectContaining({
				field: "postcode",
				from: "53231",
				to: "53213",
				kind: "semantic",
				reason: "postcode_edit1_recovered",
			})
		)
	})

	it("treats Danish/Norwegian aa/å, German/Austrian/Swiss ss/ß, and g./str./pl. abbreviations as formatting-only ACCEPT", () => {
		const cases = [
			{
				label: "DK aa <-> å",
				country: "DK",
				inputStreet: "Dalsgaardsvej",
				canonStreet: "Dalsgårdsvej",
				locality: "Aalborg",
				postcode: "9000",
				streetMatch: "fuzzy-edit1",
			},
			{
				label: "NO aa <-> å",
				country: "NO",
				inputStreet: "Aasveien",
				canonStreet: "Åsveien",
				locality: "Oslo",
				postcode: "0150",
				streetMatch: "fuzzy-edit1",
			},
			{
				label: "DE ss <-> sß compound contraction",
				country: "DE",
				inputStreet: "Mertenstrasse",
				canonStreet: "Mertensstraße",
				locality: "Köln",
				postcode: "50667",
				streetMatch: "fuzzy-edit1",
			},
			{
				label: "CH Strasse <-> Straße",
				country: "CH",
				inputStreet: "Bahnhofstrasse",
				canonStreet: "Bahnhofstraße",
				locality: "Zürich",
				postcode: "8001",
				streetMatch: "written",
			},
			{
				label: "AT g. <-> gasse",
				country: "AT",
				inputStreet: "Geßlg.",
				canonStreet: "Geßlgasse",
				locality: "Wien",
				postcode: "1230",
				streetMatch: "fuzzy-edit1",
			},
			{
				label: "DE str. <-> straße",
				country: "DE",
				inputStreet: "Hauptstr.",
				canonStreet: "Hauptstraße",
				locality: "Berlin",
				postcode: "10115",
				streetMatch: "written",
			},
			{
				label: "AT pl. <-> platz",
				country: "AT",
				inputStreet: "Stephanspl.",
				canonStreet: "Stephansplatz",
				locality: "Wien",
				postcode: "1010",
				streetMatch: "fuzzy-edit1",
			},
		] as const

		for (const item of cases) {
			const record: AddressPointRecord = {
				streetRaw: item.canonStreet,
				number: "12",
				unit: null,
				postcode: item.postcode,
				locality: item.locality,
				names: [{ level: "locality", form: "written", value: item.locality }],
				adminCode: null,
				authority: null,
				source: `register:${item.country.toLowerCase()}`,
				license: "CC0-1.0",
				sourceRecordID: `${item.country}-12`,
				sourceTextDisagreement: false,
			}

			const tree = makeResolvedTree({
				raw: `${item.inputStreet} 12, ${item.postcode} ${item.locality}`,
				houseNumber: "12",
				street: item.inputStreet,
				locality: item.locality,
				postcode: item.postcode,
				country: item.country,
				apMeta: {
					lat: 48.2,
					lon: 16.3,
					source: record.source,
					release: "2026-12-22",
					matched_number: "12",
					number_match: "written",
					matched_street: item.canonStreet.toLowerCase(),
					street_match: item.streetMatch,
					record,
				},
			})

			const std = extractGeocodeResult(tree.raw, tree, { includeStandardized: true }).standardized!

			expect(std.action, item.label).toBe("ACCEPT")
			expect(std.corrections, item.label).toEqual([])
		}
	})

	it("keeps pure omitted-postcode enrichment distinct from semantic edits", () => {
		const raw = "15860 NE One Microsoft Way, Redmond, WA"

		const tree = makeResolvedTree({
			raw,
			houseNumber: "15860",
			street: "NE One Microsoft Way",
			locality: "Redmond",
			region: "WA",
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

		const std = extractGeocodeResult(raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(std.corrections).toHaveLength(1)

		expect(std.corrections[0]).toMatchObject({
			field: "postcode",
			from: null,
			to: "98052",
			kind: "enrichment",
			reason: "register_postcode_enrichment",
		})

		expect(std.corrections.filter((c) => c.kind === "semantic")).toEqual([])
		expect(std.field_provenance.postcode).toBe("enriched")

		expect(std.componentMatchGrades).toEqual({
			house_number: ComponentMatchGrade.Verified,
			street: ComponentMatchGrade.Verified,
			locality: ComponentMatchGrade.Verified,
			region: ComponentMatchGrade.Verified,
			postcode: ComponentMatchGrade.Appended,
		})
	})

	it("derives verified, corrected, appended, and unmatched componentMatchGrades and enforces ODbL isolation", () => {
		// 1. Valid address with formatting-only USPS rewrites: all stated components are `verified`.
		const validRaw = "15860 Northeast One Microsoft Way, Redmond, Washington 98052"

		const validTree = makeResolvedTree({
			raw: validRaw,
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

		const validStd = extractGeocodeResult(validRaw, validTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(validStd.componentMatchGrades).toEqual({
			house_number: ComponentMatchGrade.Verified,
			street: ComponentMatchGrade.Verified,
			locality: ComponentMatchGrade.Verified,
			region: ComponentMatchGrade.Verified,
			postcode: ComponentMatchGrade.Verified,
		})

		// Absent components are omitted from the compact partial map.
		// ComponentMatchGradeSchema accepts ComponentMatchGrade.Absent.
		expect(validStd.componentMatchGrades?.unit).toBeUndefined()
		expect(ComponentMatchGradeSchema.parse(ComponentMatchGrade.Absent)).toBe("absent")

		// 2a.
		// Typo-recovered street and locality become `corrected` and omitted postcode becomes `appended` on FIX.
		const fixRaw = "15860 NE One Microwsoft Way, Redmund, WA"

		const fixTree = makeResolvedTree({
			raw: fixRaw,
			houseNumber: "15860",
			street: "NE One Microwsoft Way",
			locality: "Redmund",
			region: "WA",
			country: "US",
			apMeta: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "fuzzy-edit1",
				record: REDMOND_RECORD,
			},
			resolvedLocalityName: "Redmond",
		})

		const fixStd = extractGeocodeResult(fixRaw, fixTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(fixStd.action).toBe("FIX")

		expect(fixStd.componentMatchGrades).toEqual({
			house_number: ComponentMatchGrade.Verified,
			street: ComponentMatchGrade.Corrected,
			locality: ComponentMatchGrade.Corrected,
			region: ComponentMatchGrade.Verified,
			postcode: ComponentMatchGrade.Appended,
		})

		// 2b.
		// Unverified unit emits non-mutating CONFIRM with unit marked `unmatched` and caller fields intact.
		const mixedRaw = "15860 NE One Microwsoft Way Apt 99, Redmund, WA"

		const mixedTree = makeResolvedTree({
			raw: mixedRaw,
			houseNumber: "15860",
			street: "NE One Microwsoft Way",
			unit: "Apt 99",
			locality: "Redmund",
			region: "WA",
			country: "US",
			apMeta: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "fuzzy-edit1",
				unit_matched: false,
				record: REDMOND_RECORD,
			},
			resolvedLocalityName: "Redmond",
		})

		const mixedStd = extractGeocodeResult(mixedRaw, mixedTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(mixedStd.action).toBe("CONFIRM")
		expect(mixedStd.components.street).toBe("NE ONE MICROWSOFT WAY")
		expect(mixedStd.components.locality).toBe("REDMUND")
		expect(mixedStd.components.postcode).toBeUndefined()
		expect(mixedStd.corrections).toEqual([])

		expect(mixedStd.componentMatchGrades).toEqual({
			house_number: ComponentMatchGrade.Verified,
			street: ComponentMatchGrade.Unmatched,
			unit: ComponentMatchGrade.Unmatched,
			locality: ComponentMatchGrade.Unmatched,
			region: ComponentMatchGrade.Verified,
		})

		// 3. ODbL isolation: allowOSMStandardization: false emits input_only and ABSTAIN
		// with zero OSM-derived appended or corrected grades.
		const osmRaw = "100 Friedrichstrase, Berlin"

		const osmRecord: AddressPointRecord = {
			streetRaw: "Friedrichstraße",
			number: "100",
			unit: null,
			postcode: "10117",
			locality: "Berlin",
			names: [{ level: "locality", form: "written", value: "Berlin" }],
			adminCode: null,
			authority: "OpenStreetMap contributors",
			source: "openstreetmap:de",
			license: "ODbL-1.0",
			sourceRecordID: "osm:N100",
			sourceTextDisagreement: false,
		}

		const osmTree = makeResolvedTree({
			raw: osmRaw,
			houseNumber: "100",
			street: "Friedrichstrase",
			locality: "Berlin",
			country: "DE",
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

		const osmBlockedStd = extractGeocodeResult(osmRaw, osmTree, {
			includeStandardized: true,
			allowOSMStandardization: false,
		}).standardized!

		expect(osmBlockedStd.action).toBe("ABSTAIN")
		expect(osmBlockedStd.basis).toBe("input_only")
		expect(osmBlockedStd.corrections).toEqual([])

		expect(osmBlockedStd.componentMatchGrades).toEqual({
			house_number: ComponentMatchGrade.Unmatched,
			street: ComponentMatchGrade.Unmatched,
			locality: ComponentMatchGrade.Unmatched,
		})

		expect(Object.values(osmBlockedStd.componentMatchGrades ?? {})).not.toContain(ComponentMatchGrade.Appended)
		expect(Object.values(osmBlockedStd.componentMatchGrades ?? {})).not.toContain(ComponentMatchGrade.Corrected)
	})

	it("downgrades disputed address-point FIX to non-mutating CONFIRM with disputed_source_coordinates", () => {
		const raw = "15860 NE One Microwsoft Way, Redmund, WA"

		const disputedRecord: AddressPointRecord = {
			...REDMOND_RECORD,
			disputed: true,
		}

		const tree = makeResolvedTree({
			raw,
			houseNumber: "15860",
			street: "NE One Microwsoft Way",
			locality: "Redmund",
			region: "WA",
			country: "US",
			apMeta: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "fuzzy-edit1",
				disputed: true,
				record: disputedRecord,
			},
			resolvedLocalityName: "Redmond",
		})

		const result = extractGeocodeResult(raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		expect(result.disputed).toBe(true)
		expect(result.rooftop?.disputed).toBe(true)

		const std = result.standardized!

		expect(std.action).toBe("CONFIRM")
		expect(std.disputed).toBe(true)
		expect(std.corrections).toEqual([])
		expect(std.components.street).toBe("NE ONE MICROWSOFT WAY")
		expect(std.components.locality).toBe("REDMUND")
		expect(std.components.postcode).toBeUndefined()
		expect(std.issues.some((issue) => issue.code === "disputed_source_coordinates")).toBe(true)

		expect(std.suggestions?.[0]).toMatchObject({
			reason: "disputed_source_coordinates",
			basis: "address_point",
			source: "usgov-nad",
		})

		expect(std.suggestions?.[0]?.components?.postcode).toBe("98052")

		expect(std.componentMatchGrades).toEqual({
			house_number: ComponentMatchGrade.Verified,
			street: ComponentMatchGrade.Unmatched,
			locality: ComponentMatchGrade.Unmatched,
			region: ComponentMatchGrade.Verified,
		})
	})

	it("classifies bilingual hyphen-vs-space Marie-Victorin Boulevard -> boul. Marie-Victorin as formatting-only ACCEPT", () => {
		const qcRecord: AddressPointRecord = {
			streetRaw: "boul. Marie-Victorin",
			number: "1000",
			unit: null,
			postcode: "J4G 1A1",
			locality: "Longueuil",
			region: "QC",
			names: [{ level: "locality", form: "written", value: "Longueuil" }],
			adminCode: null,
			authority: null,
			source: "overture:OpenAddresses/MRNF",
			license: "CC-BY-4.0",
			sourceRecordID: "ca:13326264",
			sourceTextDisagreement: false,
		}

		const tree = makeResolvedTree({
			raw: "1000 marie-victorin boulevard, longueuil qc j4g 1a1",
			houseNumber: "1000",
			street: "marie-victorin boulevard",
			locality: "longueuil",
			region: "qc",
			postcode: "j4g 1a1",
			country: "CA",
			apMeta: {
				lat: 45.55,
				lon: -73.49,
				source: qcRecord.source,
				release: "2026-12-21",
				matched_number: "1000",
				number_match: "written",
				matched_street: "boulevard marie victorin",
				street_match: "fuzzy-edit1",
				record: qcRecord,
			},
		})

		const std = extractGeocodeResult(tree.raw, tree, { includeStandardized: true }).standardized!

		expect(std.action).toBe("ACCEPT")
		expect(std.corrections).toEqual([])
	})

	it("emits non-mutating CONFIRM with register expansion in suggestions[] when street omits thoroughfare class", () => {
		const cases = [
			{
				label: "TX West Reiman -> W REIMAN ST",
				raw: "700 West Reiman, Seymour, TX 76380",
				number: "700",
				street: "West Reiman",
				canonStreet: "W REIMAN ST",
				locality: "Seymour",
				region: "TX",
				postcode: "76380",
				country: "US",
				streetMatch: "bare-core" as const,
				expectedWrittenStreet: "W REIMAN",
				expectedSuggestionFragment: "W REIMAN ST",
			},
			{
				label: "CA Côte-de-Liesse -> ch. de la Côte-de-Liesse",
				raw: "10636 Côte-de-Liesse, Montreal QC H8T 1A5",
				number: "10636",
				street: "Côte-de-Liesse",
				canonStreet: "ch. de la Côte-de-Liesse",
				locality: "Montreal",
				region: "QC",
				postcode: "H8T 1A5",
				country: "CA",
				streetMatch: "bare-core" as const,
				expectedWrittenStreet: "CÔTE-DE-LIESSE",
				expectedSuggestionFragment: "CH DE LA CÔTE-DE-LIESSE",
			},
			{
				label: "VT Mill HL -> MILL HILL RD",
				raw: "17 MILL HL, HIGHGATE, VT 05459",
				number: "17",
				street: "Mill HL",
				canonStreet: "MILL HILL RD",
				locality: "HIGHGATE",
				region: "VT",
				postcode: "05459",
				country: "US",
				streetMatch: "bare-core" as const,
				expectedWrittenStreet: "MILL HL",
				expectedSuggestionFragment: "MILL HILL RD",
			},
			{
				label: "WA NE ONE MICROWSOFT -> NE ONE MICROSOFT WAY (fuzzy-edit1 without thoroughfare class)",
				raw: "15860 NE ONE MICROWSOFT\nREDMUND WA",
				number: "15860",
				street: "NE One Microwsoft",
				canonStreet: "NE One Microsoft Way",
				locality: "Redmund",
				region: "WA",
				postcode: undefined,
				country: "US",
				streetMatch: "fuzzy-edit1" as const,
				expectedWrittenStreet: "NE ONE MICROWSOFT",
				expectedSuggestionFragment: "NE ONE MICROSOFT WAY",
			},
		]

		for (const item of cases) {
			const record: AddressPointRecord = {
				streetRaw: item.canonStreet,
				number: item.number,
				unit: null,
				postcode: item.postcode ?? "98052",
				locality: item.locality === "Redmund" ? "REDMOND" : item.locality.toUpperCase(),
				region: item.region,
				names: [{ level: "locality", form: "postal", value: item.locality === "Redmund" ? "REDMOND" : item.locality }],
				adminCode: null,
				authority: null,
				source: "usgov-nad",
				license: "LicenseRef-USGov-Public-Domain",
				sourceRecordID: `REC-${item.number}`,
				sourceTextDisagreement: false,
			}

			const tree = makeResolvedTree({
				raw: item.raw,
				houseNumber: item.number,
				street: item.street,
				locality: item.locality,
				region: item.region,
				...(item.postcode ? { postcode: item.postcode } : {}),
				country: item.country,
				apMeta: {
					lat: 44.5,
					lon: -73,
					source: record.source,
					release: "2026-12-21",
					matched_number: item.number,
					number_match: "written",
					matched_street: item.canonStreet.toLowerCase(),
					street_match: item.streetMatch,
					record,
				},
			})

			const std = extractGeocodeResult(tree.raw, tree, {
				includeStandardized: true,
				postalStandard: item.country === "US" ? "usps-pub28" : "national",
			}).standardized!

			expect(std.action, item.label).toBe("CONFIRM")
			expect(std.corrections, item.label).toEqual([])
			expect(std.components.street?.toUpperCase(), item.label).toBe(item.expectedWrittenStreet)
			expect(std.suggestions?.length, item.label).toBeGreaterThanOrEqual(1)
			expect(std.suggestions?.[0]?.formatted.toUpperCase(), item.label).toContain(item.expectedSuggestionFragment)
		}
	})

	it("downgrades postcode_edit1_recovered to CONFIRM when written locality/postcode conflicts with the matched record", () => {
		const vtRecord: AddressPointRecord = {
			streetRaw: "East CRAFTSBURY Road",
			number: "1972",
			unit: null,
			postcode: "05826",
			locality: "CRAFTSBURY",
			region: "VT",
			names: [{ level: "locality", form: "postal", value: "CRAFTSBURY" }],
			adminCode: null,
			authority: null,
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "VT-201225",
			sourceTextDisagreement: false,
		}

		const tree = makeResolvedTree({
			raw: "John W Simpson Memorial, 1972 E Craftsbury Rd, Craftsbury Common, VT 05827",
			houseNumber: "1972",
			street: "E Craftsbury Rd",
			locality: "Craftsbury Common",
			region: "VT",
			postcode: "05827",
			country: "US",
			apMeta: {
				lat: 44.6365,
				lon: -72.3712,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "1972",
				number_match: "written",
				matched_street: "east craftsbury road",
				street_match: "written",
				postcode_match: "edit1",
				record: vtRecord,
			},
		})

		const std = extractGeocodeResult(tree.raw, tree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(std.action).toBe("CONFIRM")
		expect(std.components.postcode).toBe("05827")
		expect(std.corrections).toEqual([])
		expect(std.suggestions?.[0]?.components?.postcode).toBe("05826")
	})

	it("allows evidenced 1-edit locality typo alongside invalid postcode_edit1_recovered while blocking valid resolved postcode conflicts", () => {
		// Case 1: 1-edit locality typo (`Redmund` -> `Redmond`) + invalid/unresolved postcode (`98O52` -> `98052`) -> FIX.
		const invalidPostcodeTree = makeResolvedTree({
			raw: "15860 NE One Microsoft Way, Redmund, WA 98O52",
			houseNumber: "15860",
			street: "NE One Microsoft Way",
			locality: "Redmund",
			resolvedLocalityName: "Redmond",
			region: "WA",
			postcode: "98O52",
			country: "US",
			apMeta: {
				lat: 47.6401,
				lon: -122.1288,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "written",
				postcode_match: "edit1",
				record: REDMOND_RECORD,
			},
		})

		const fixedStd = extractGeocodeResult(invalidPostcodeTree.raw, invalidPostcodeTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(fixedStd.action).toBe("FIX")
		expect(fixedStd.components.locality).toBe("REDMOND")
		expect(fixedStd.components.postcode).toBe("98052")

		expect(fixedStd.corrections).toContainEqual(
			expect.objectContaining({
				field: "postcode",
				from: "98O52",
				to: "98052",
				kind: "semantic",
				reason: "postcode_edit1_recovered",
			})
		)

		expect(fixedStd.corrections).toContainEqual(
			expect.objectContaining({
				field: "locality",
				from: "Redmund",
				to: "REDMOND",
				kind: "semantic",
			})
		)

		// Case 2: Same 1-edit locality typo (`Redmund`) paired with a valid resolved postcode (`98053`) -> CONFIRM.
		const validPostcodeTree = makeResolvedTree({
			raw: "15860 NE One Microsoft Way, Redmund, WA 98053",
			houseNumber: "15860",
			street: "NE One Microsoft Way",
			locality: "Redmund",
			resolvedLocalityName: "Redmond",
			region: "WA",
			postcode: "98053",
			country: "US",
			apMeta: {
				lat: 47.6401,
				lon: -122.1288,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "15860",
				number_match: "written",
				matched_street: "northeast one microsoft way",
				street_match: "written",
				postcode_match: "edit1",
				record: REDMOND_RECORD,
			},
		})

		const postcodeNode = validPostcodeTree.roots.find((node) => node.tag === "postcode")!

		postcodeNode.lat = 47.69
		postcodeNode.lon = -122.02
		postcodeNode.placeID = "wof:558732053"
		postcodeNode.metadata = { resolver_name: "98053", resolver_country: "US" }

		const blockedStd = extractGeocodeResult(validPostcodeTree.raw, validPostcodeTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(blockedStd.action).toBe("CONFIRM")
		expect(blockedStd.components.postcode).toBe("98053")
		expect(blockedStd.corrections).toEqual([])
		expect(blockedStd.suggestions?.[0]?.components?.postcode).toBe("98052")
	})

	it("excludes bare venue hits with zero geographic qualifiers from admin enrichment FIX", () => {
		const tree: AddressTree = {
			raw: "Laguna  San  José",
			roots: [
				{
					tag: "venue",
					value: "Laguna  San  José",
					start: 0,
					end: 17,
					confidence: 0.99,
					lat: 18.426,
					lon: -66.026,
					placeID: "overture:laguna-pr",
					children: [],
					metadata: {
						resolution_tier: "venue",
						resolver_name: "Laguna San José",
						resolver_country: "PR",
					},
				},
			],
		}

		const result: GeocodeResult = {
			...extractGeocodeResult(tree.raw, tree),
			lat: 18.426,
			lon: -66.026,
			countryCode: "PR",
			resolution_tier: "venue",
			venue: "Laguna  San  José",
			locality: null,
			region: null,
			postcode: null,
			components: { venue: "Laguna  San  José" },
		}

		const std = buildStandardizedProjection(result, tree, { standard: "usps-pub28" })

		expect(std.action).toBe("ABSTAIN")
		expect(std.basis).toBe("input_only")
		expect(std.components.region).toBeUndefined()
		expect(std.corrections).toEqual([])
		expect(std.formatted).not.toContain("PR")
	})

	it("supports narrow opt-in admin CONFIRM -> FIX promotion only when all safety preconditions hold", () => {
		const raw = "Sacremento, CA"

		const tree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "Sacremento",
					start: 0,
					end: 10,
					confidence: 0.98,
					lat: 38.5816,
					lon: -121.4944,
					placeID: "wof:85922583",
					children: [],
					metadata: {
						resolver_name: "Sacramento",
						resolver_country: "US",
					},
				},
				{
					tag: "region",
					value: "CA",
					start: 12,
					end: 14,
					confidence: 0.99,
					lat: 36.7783,
					lon: -119.4179,
					placeID: "wof:85688637",
					children: [],
					metadata: {
						resolver_name: "California",
						resolver_country: "US",
					},
				},
			],
		}

		const baseResult = extractGeocodeResult(raw, tree)

		const fixRankerDecision = {
			result: {
				action: "FIX" as const,
				abstained: false,
				winner: {
					index: 0,
					id: "wof:85922583",
					rawLogit: 4.5,
					probability: 0.99,
					calibratedConfidence: 0.995,
					features: [],
				},
				ranked: [
					{
						index: 0,
						id: "wof:85922583",
						rawLogit: 4.5,
						probability: 0.99,
						calibratedConfidence: 0.995,
						features: [],
					},
				],
				noMatchLogit: -2,
				noMatchProbability: 0.01,
				rawWinnerProbability: 0.99,
				calibratedConfidence: 0.995,
				calibratedMarginToSecond: 0.995,
				scoreMarginToSecond: 6.5,
				scoreMarginOverNoMatch: 6.5,
				changedTop1: false,
				decisionReason: "high_confidence_fix" as const,
			},
			candidates: [
				{
					id: "wof:85922583",
					name: "Sacramento",
					countryCode: "US",
					placetype: "locality",
					baseScore: 5.5,
				},
			],
		}

		// Eligible single-edit locality repair with corroborating region qualifier promotes CONFIRM -> FIX.
		const promoted = buildStandardizedProjection(baseResult, tree, {
			standard: "usps-pub28",
			rankerDecision: fixRankerDecision,
		})

		expect(promoted.action).toBe("FIX")
		expect(promoted.components.locality).toBe("SACRAMENTO")
		expect(promoted.corrections).toHaveLength(1)

		expect(promoted.corrections[0]).toMatchObject({
			field: "locality",
			from: "Sacremento",
			to: "SACRAMENTO",
			kind: "semantic",
		})

		// Refuses promotion when budgetTruncated is true.
		const budgetRefused = buildStandardizedProjection(baseResult, tree, {
			standard: "usps-pub28",
			rankerDecision: fixRankerDecision,
			budgetTruncated: true,
		})

		expect(budgetRefused.action).toBe("CONFIRM")
		expect(budgetRefused.components.locality).toBe("SACREMENTO")
		expect(budgetRefused.corrections).toEqual([])

		// Refuses promotion when a venue or street component is present.
		const withVenueResult: GeocodeResult = {
			...baseResult,
			venue: "State Capitol",
			components: { ...baseResult.components, venue: "State Capitol" },
		}

		const venueRefused = buildStandardizedProjection(withVenueResult, tree, {
			standard: "usps-pub28",
			rankerDecision: fixRankerDecision,
		})

		expect(venueRefused.action).toBe("CONFIRM")
		expect(venueRefused.components.locality).toBe("SACREMENTO")
		expect(venueRefused.corrections).toEqual([])

		// Refuses promotion when coordinates disagree between winner hierarchy and result.
		const coordMismatchResult: GeocodeResult = {
			...baseResult,
			lat: 39,
		}

		const coordMismatchRefused = buildStandardizedProjection(coordMismatchResult, tree, {
			standard: "usps-pub28",
			rankerDecision: fixRankerDecision,
		})

		expect(coordMismatchRefused.action).toBe("CONFIRM")
		expect(coordMismatchRefused.corrections).toEqual([])
	})

	it("treats German and Nordic ASCII digraphs and Luxembourgish/German LU exonyms as formatting-only equivalence", () => {
		expect(fieldsSemanticallyDiffer("street", "Grüntalerstr.", "Gruentalerstraße", "DE", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("street", "Niedergruenewald", "Niedergrünewald", "DE", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("street", "OEvre Groendokkvei", "Øvre Grøndokkvei", "NO", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("street", "Bjoerneveien", "Bjørneveien", "NO", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("street", "Soendergårdsvej", "Søndergårdsvej", "DK", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("locality", "Luxemburg", "Luxembourg", "LU", null)).toBe(false)
	})

	it("treats pure internal whitespace, hyphen, and slash boundary diffs as formatting while preserving real typos", () => {
		const fuzzyMeta = { street_match: "fuzzy-edit1" as const }

		expect(fieldsSemanticallyDiffer("locality", "MC Gehee", "MCGEHEE", "US", null)).toBe(false)

		const formattingOnlyStreetPairs: ReadonlyArray<readonly [string, string, string]> = [
			["Walmart DR", "WAL-MART DR", "US"],
			["Miling/Watheroo RD", "Miling Watheroo Road", "AU"],
			["MILL CREEK CIR", "MILLCREEK CIR", "US"],
			["WILLOWBROOK CLOSE", "WILLOW BROOK CLOSE", "GB"],
			["SHADY LANE RD", "SHADYLANE RD", "US"],
			["CL KANDELA ZUBIETA", "CALLE KANDELAZUBIETA", "ES"],
			["Joel Vilkintie", "Joel Vilkin tie", "FI"],
			["Via Pierluigi Nervi", "VIA PIER LUIGI NERVI", "IT"],
			[`Ruelle ${"All"}o M Che`, `RUELLE ${"ALL"}O MCHE`, "FR"],
		]

		for (const [written, canonical, country] of formattingOnlyStreetPairs) {
			expect(fieldsSemanticallyDiffer("street", written, canonical, country, fuzzyMeta), written).toBe(false)
		}

		// Real spelling typos and adjacent-digit boundary splits remain semantic.
		expect(fieldsSemanticallyDiffer("street", "NE One Microwsoft Way", "NE One Microsoft Way", "US", fuzzyMeta)).toBe(
			true
		)

		expect(fieldsSemanticallyDiffer("street", "Plantin Rd", "Plantain Rd", "US", fuzzyMeta)).toBe(true)
		expect(fieldsSemanticallyDiffer("locality", "Redmund", "Redmond", "US", null)).toBe(true)
		expect(fieldsSemanticallyDiffer("street", "10 5th St", "105th St", "US", fuzzyMeta)).toBe(true)
	})

	it("treats canonical street qualifiers already present in input parentheses as non-semantic formatting", () => {
		const aliasMeta = { street_match: "canonical-alias" as const }

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"Impasse de l’Église",
				"IMPASSE DE L EGLISE LA ROUSSIERE",
				"FR",
				aliasMeta,
				"1 Impasse de l’Église (La Roussière), 27270 Mesnil-en-Ouche"
			)
		).toBe(false)

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"R PROF ALBANO AIRES",
				"RUA PROF ALBANO AIRES SR ALBANINHO",
				"PT",
				aliasMeta,
				"34 R PROF ALBANO AIRES (SR ALBANINHO), VILA REAL"
			)
		).toBe(false)

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"CALLE INOCENTE AGUADO",
				"CALLE INOCENTE AGUADO PANTALEON",
				"ES",
				aliasMeta,
				"CALLE INOCENTE AGUADO (PANTALEON), 10, 31521 Murchante"
			)
		).toBe(false)

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"Rue de l'Eglise",
				"RUE DE L EGLISE LE GUILLAUME",
				"RE",
				aliasMeta,
				"6 Rue de l'Eglise (guillaume), 97423 Saint-Paul"
			)
		).toBe(false)

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"Rue des Jacarandas",
				"RUE DES JACARANDAS LE GUILLAUME",
				"RE",
				aliasMeta,
				"18 Rue des Jacarandas (guil), 97423 Saint-Paul"
			)
		).toBe(false)

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"Voie E à nommer",
				"VOIE E A NOMMER IMPASSE",
				"FR",
				aliasMeta,
				"7 Voie E à nommer (Impasse ?), 11510 Caves"
			)
		).toBe(false)

		// Without the qualifier in input parentheses, adding a different qualifier stays semantic.
		expect(
			fieldsSemanticallyDiffer(
				"street",
				"Rue de l'Eglise",
				"RUE DE L EGLISE LE GUILLAUME",
				"RE",
				aliasMeta,
				"6 Rue de l'Eglise, 97423 Saint-Paul"
			)
		).toBe(true)

		expect(
			fieldsSemanticallyDiffer(
				"street",
				"Voie E à nommer",
				"VOIE E A NOMMER IMPASSE",
				"FR",
				aliasMeta,
				"7 Voie E à nommer, 11510 Caves"
			)
		).toBe(true)

		const cavesRecord: AddressPointRecord = {
			streetRaw: "VOIE E A NOMMER IMPASSE",
			number: "7",
			unit: null,
			postcode: "11510",
			locality: "Caves",
			names: [{ level: "locality", form: "written", value: "Caves" }],
			adminCode: "11086",
			authority: "IGN",
			source: "ban:fr",
			license: "etalab-2.0",
			sourceRecordID: "11086_caves_7",
			sourceTextDisagreement: false,
		}

		const cavesTree = makeResolvedTree({
			raw: "7 Voie E à nommer (Impasse ?), 11510 Caves",
			houseNumber: "7",
			street: "Voie E à nommer",
			locality: "Caves",
			postcode: "11510",
			country: "FR",
			apMeta: {
				lat: 42.931,
				lon: 2.976,
				source: "ban:fr",
				release: "2026-12-21",
				matched_number: "7",
				number_match: "written",
				matched_street: "voie e a nommer impasse",
				street_match: "canonical-alias",
				record: cavesRecord,
			},
		})

		const cavesStd = extractGeocodeResult(cavesTree.raw, cavesTree, { includeStandardized: true }).standardized!

		expect(cavesStd.action).toBe("ACCEPT")
		expect(cavesStd.corrections).toEqual([])
	})

	it("downgrades cross-country and unmatched-dependent-locality register_postcode_enrichment to CONFIRM while preserving corroborated enrichment", () => {
		// 1. Countryless, regionless, postcodeless input with cross-country candidates
		// (`Torquay` AU vs GB) downgrades to CONFIRM.
		const torquayAURecord: AddressPointRecord = {
			streetRaw: "Woodland Close",
			number: "2",
			unit: null,
			postcode: "4655",
			locality: "Torquay",
			region: "QLD",
			names: [
				{ level: "locality", form: "postal", value: "Torquay" },
				{ level: "region", form: "written", value: "QLD" },
			],
			adminCode: null,
			authority: "Geoscape",
			source: "overture:G-NAF",
			license: "CC-BY-4.0",
			sourceRecordID: "au:torquay-2",
			sourceTextDisagreement: false,
		}

		const torquayTree = makeResolvedTree({
			raw: "2 Woodland Close, Torquay",
			houseNumber: "2",
			street: "Woodland Close",
			locality: "Torquay",
			country: "AU",
			apMeta: {
				lat: -25.284,
				lon: 152.874,
				source: "overture:G-NAF",
				release: "2026-12-21",
				matched_number: "2",
				number_match: "written",
				matched_street: "woodland close",
				street_match: "written",
				record: torquayAURecord,
			},
		})

		const torquayLocality = torquayTree.roots.find((node) => node.tag === "locality")!

		torquayLocality.alternatives = [
			{
				id: 101_750_001,
				name: "Torquay",
				placetype: "locality",
				country: "GB",
				lat: 50.4619,
				lon: -3.5253,
				score: 9.2,
			},
		]

		const torquayResult = extractGeocodeResult(torquayTree.raw, torquayTree, { includeStandardized: true })
		const torquayStd = torquayResult.standardized!

		expect(torquayResult.lat).toBe(-25.284)
		expect(torquayStd.action).toBe("CONFIRM")
		expect(torquayStd.corrections).toEqual([])
		expect(torquayStd.components.postcode).toBeUndefined()
		expect(torquayStd.suggestions?.[0]?.reason).toBe("ambiguous_postcode_enrichment")
		expect(torquayStd.suggestions?.[0]?.components?.postcode).toBe("4655")

		// 2. Countryless input with `dependent_locality: "Nawton"` absent from the matched
		// Canadian record downgrades to CONFIRM.
		const hamiltonCARecord: AddressPointRecord = {
			streetRaw: "Ben Lomond Place",
			number: "15",
			unit: null,
			postcode: "L8V 2S9",
			locality: "Hamilton",
			region: "ON",
			dependentLocality: null,
			names: [
				{ level: "locality", form: "postal", value: "Hamilton" },
				{ level: "region", form: "written", value: "ON" },
			],
			adminCode: null,
			authority: "StatCan",
			source: "overture:NAR",
			license: "OGL-CA-2.0",
			sourceRecordID: "ca:hamilton-15",
			sourceTextDisagreement: false,
		}

		const nawtonTree = makeResolvedTree({
			raw: "15 Ben Lomond Place, Nawton, Hamilton",
			houseNumber: "15",
			street: "Ben Lomond Place",
			locality: "Hamilton",
			country: "CA",
			apMeta: {
				lat: 43.22,
				lon: -79.85,
				source: "overture:NAR",
				release: "2026-12-21",
				matched_number: "15",
				number_match: "written",
				matched_street: "ben lomond place",
				street_match: "written",
				record: hamiltonCARecord,
			},
		})

		nawtonTree.roots.push({
			tag: "dependent_locality",
			value: "Nawton",
			start: 21,
			end: 27,
			confidence: 0.96,
			children: [],
		})

		const nawtonStd = extractGeocodeResult(nawtonTree.raw, nawtonTree, { includeStandardized: true }).standardized!

		expect(nawtonStd.action).toBe("CONFIRM")
		expect(nawtonStd.corrections).toEqual([])
		expect(nawtonStd.components.postcode).toBeUndefined()
		expect(nawtonStd.suggestions?.[0]?.reason).toBe("ambiguous_postcode_enrichment")
		expect(nawtonStd.suggestions?.[0]?.components?.postcode).toBe("L8V 2S9")

		// 3. Countryless input with `dependent_locality: "Rototuna North"` absent from the
		// matched Australian record downgrades to CONFIRM.
		const hamiltonAURecord: AddressPointRecord = {
			streetRaw: "Grace Avenue",
			number: "7",
			unit: null,
			postcode: "3300",
			locality: "Hamilton",
			region: "VIC",
			dependentLocality: null,
			names: [
				{ level: "locality", form: "postal", value: "Hamilton" },
				{ level: "region", form: "written", value: "VIC" },
			],
			adminCode: null,
			authority: "Geoscape",
			source: "overture:G-NAF",
			license: "CC-BY-4.0",
			sourceRecordID: "au:hamilton-7",
			sourceTextDisagreement: false,
		}

		const rototunaTree = makeResolvedTree({
			raw: "7 Grace Avenue, Rototuna North, Hamilton",
			houseNumber: "7",
			street: "Grace Avenue",
			locality: "Hamilton",
			country: "AU",
			apMeta: {
				lat: -37.743,
				lon: 142.021,
				source: "overture:G-NAF",
				release: "2026-12-21",
				matched_number: "7",
				number_match: "written",
				matched_street: "grace avenue",
				street_match: "written",
				record: hamiltonAURecord,
			},
		})

		rototunaTree.roots.push({
			tag: "dependent_locality",
			value: "Rototuna North",
			start: 16,
			end: 30,
			confidence: 0.96,
			children: [],
		})

		const rototunaStd = extractGeocodeResult(rototunaTree.raw, rototunaTree, {
			includeStandardized: true,
		}).standardized!

		expect(rototunaStd.action).toBe("CONFIRM")
		expect(rototunaStd.corrections).toEqual([])
		expect(rototunaStd.components.postcode).toBeUndefined()
		expect(rototunaStd.suggestions?.[0]?.reason).toBe("ambiguous_postcode_enrichment")
		expect(rototunaStd.suggestions?.[0]?.components?.postcode).toBe("3300")

		// 4. Positive control: explicit region (`WA`) continues to enrich postcode as `FIX`.
		const microsoftRecord: AddressPointRecord = {
			...REDMOND_RECORD,
			streetRaw: "Microsoft Way",
			number: "1",
			postcode: "98052-8300",
		}

		const microsoftTree = makeResolvedTree({
			raw: "1 Microsoft Way, Redmond, WA",
			houseNumber: "1",
			street: "Microsoft Way",
			locality: "Redmond",
			region: "WA",
			country: "US",
			apMeta: {
				lat: 47.640115,
				lon: -122.128886,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "1",
				number_match: "written",
				matched_street: "microsoft way",
				street_match: "written",
				record: microsoftRecord,
			},
		})

		const microsoftStd = extractGeocodeResult(microsoftTree.raw, microsoftTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(microsoftStd.action).toBe("FIX")
		expect(microsoftStd.components.postcode).toBe("98052-8300")

		expect(microsoftStd.corrections).toContainEqual(
			expect.objectContaining({
				field: "postcode",
				from: null,
				to: "98052-8300",
				kind: "enrichment",
				reason: "register_postcode_enrichment",
			})
		)

		// 5. Positive control: explicit region with a neighborhood absent from the US NAD
		// record still enriches as `FIX`.
		const seattleRecord: AddressPointRecord = {
			streetRaw: "Main St",
			number: "100",
			unit: null,
			postcode: "98107",
			locality: "SEATTLE",
			region: "WA",
			dependentLocality: null,
			names: [
				{ level: "locality", form: "postal", value: "SEATTLE" },
				{ level: "region", form: "written", value: "WA" },
			],
			adminCode: null,
			authority: "co.king.wa.us",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			sourceRecordID: "NAD-SEATTLE-100",
			sourceTextDisagreement: false,
		}

		const seattleTree = makeResolvedTree({
			raw: "100 Main St, Ballard, Seattle, WA",
			houseNumber: "100",
			street: "Main St",
			locality: "Seattle",
			region: "WA",
			country: "US",
			apMeta: {
				lat: 47.668,
				lon: -122.384,
				source: "usgov-nad",
				release: "2026-12-21",
				matched_number: "100",
				number_match: "written",
				matched_street: "main street",
				street_match: "written",
				record: seattleRecord,
			},
		})

		seattleTree.roots.push({
			tag: "dependent_locality",
			value: "Ballard",
			start: 13,
			end: 20,
			confidence: 0.97,
			children: [],
		})

		const seattleStd = extractGeocodeResult(seattleTree.raw, seattleTree, {
			includeStandardized: true,
			postalStandard: "usps-pub28",
		}).standardized!

		expect(seattleStd.action).toBe("FIX")
		expect(seattleStd.components.postcode).toBe("98107")
	})

	it("treats Belgian/French Ch and St street abbreviations as formatting-only equivalence and downgrades directional-relaxed to CONFIRM", () => {
		expect(
			fieldsSemanticallyDiffer(
				"street",
				"CH DE Mont ST Jean",
				"Chaussée de Mont Saint-Jean",
				"BE",
				{ street_match: "fuzzy-edit1" },
				"alain de clery, ch de mont st jean 192, 1420 braine-l'alleud"
			)
		).toBe(false)

		expect(
			isEvidencedStreetRecovery("Madison Ave", "MADISON AVE NW", "US", {
				street_match: "directional-relaxed",
			})
		).toBe(false)

		expect(
			isEvidencedStreetRecovery("ROOSEVELT RD", "E ROOSEVELT RD", "US", {
				street_match: "directional-relaxed",
			})
		).toBe(false)
	})

	it("treats Han Traditional/Simplified orthographic variants as ACCEPT equivalence with zero display mutation", () => {
		expect(fieldsSemanticallyDiffer("locality", "廣州市", "广州市", "CN", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("locality", "臺北市", "台北市", "TW", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("locality", "新竹縣", "新竹县", "TW", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("street", "高鐵七路", "高铁七路", "TW", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("region", "廣東省", "广东省", "CN", null)).toBe(false)
		// Japanese stays routed through Japanese shinjitai folding.
		expect(fieldsSemanticallyDiffer("locality", "東京都澁谷區", "東京都渋谷区", "JP", null)).toBe(false)

		const simplifiedRecord: AddressPointRecord = {
			streetRaw: "高铁七路",
			number: "10",
			unit: null,
			postcode: "302",
			locality: "台北市",
			region: "台湾",
			names: [{ level: "locality", form: "postal", value: "台北市" }],
			adminCode: null,
			authority: "tw.gov",
			source: "tw-register",
			license: "CC-BY-4.0",
			sourceRecordID: "TW-10",
			sourceTextDisagreement: false,
		}

		const raw = "臺北市高鐵七路10號"

		const tree = makeResolvedTree({
			raw,
			houseNumber: "10",
			street: "高鐵七路",
			locality: "臺北市",
			region: "臺灣",
			postcode: "302",
			country: "TW",
			apMeta: {
				lat: 25.033,
				lon: 121.565,
				source: "tw-register",
				release: "2026-12-26",
				matched_number: "10",
				number_match: "written",
				matched_street: "高鐵七路",
				street_match: "written",
				record: simplifiedRecord,
			},
			resolvedLocalityName: "台北市",
		})

		const std = extractGeocodeResult(raw, tree, { includeStandardized: true }).standardized!

		expect(std.action).toBe("ACCEPT")
		expect(std.corrections).toEqual([])
		// Visitor Traditional Chinese display text is preserved verbatim.
		expect(std.components.street).toBe("高鐵七路")
		expect(std.components.locality).toBe("臺北市")
	})

	it("refuses automatic edit-1 FIX on 1-4 character Han and Japanese place and street names", () => {
		const raw = "東京"

		const fuzzyTree: AddressTree = {
			raw,
			roots: [
				{
					tag: "locality",
					value: "東京",
					start: 0,
					end: 2,
					confidence: 0.9,
					lat: 35.6762,
					lon: 139.6503,
					placeID: "wof:102030601",
					sourceID: "locality:102030601",
					children: [],
					metadata: {
						resolver_name: "東北",
						resolver_country: "JP",
						resolver_fuzzy_match: true,
					},
				},
			],
		}

		const jpResult: GeocodeResult = {
			...extractGeocodeResult(raw, fuzzyTree),
			countryCode: "JP",
			region: "東京都",
			postcode: "100-0001",
		}

		expect(isEvidencedAdminLocalityRepair("東京", "東北", jpResult)).toBe(false)
		expect(isEvidencedAdminLocalityRepair("大阪", "大垣", jpResult)).toBe(false)
		expect(isEvidencedLocalityTypo("東京", "東北", "address_point", fuzzyTree, jpResult)).toBe(false)
		expect(isEvidencedLocalityTypo("大阪", "大垣", "address_point", fuzzyTree, jpResult)).toBe(false)

		const twResult: GeocodeResult = { ...jpResult, countryCode: "TW", region: "臺灣", postcode: "950" }

		expect(isEvidencedAdminLocalityRepair("台東", "台西", twResult)).toBe(false)
		expect(isEvidencedLocalityTypo("台東", "台西", "address_point", fuzzyTree, twResult)).toBe(false)

		const cnResult: GeocodeResult = { ...jpResult, countryCode: "CN", region: "北京市", postcode: "100000" }

		expect(isEvidencedAdminLocalityRepair("北京", "北海", cnResult)).toBe(false)
		expect(isEvidencedLocalityTypo("北京", "北海", "address_point", fuzzyTree, cnResult)).toBe(false)

		// 4-char Han street fuzzy edit-1 is refused, while 5+ char Han streets remain eligible.
		expect(isEvidencedStreetRecovery("高鐵七路", "高鐵八路", "TW", { street_match: "fuzzy-edit1" })).toBe(false)

		expect(
			isEvidencedStreetRecovery("新竹縣竹北市高鐵七路", "新竹縣竹北市高鐵八路", "TW", {
				street_match: "fuzzy-edit1",
			})
		).toBe(true)
	})
})

describe("Phase 3.4 ComponentTag coverage", () => {
	it("treats intersection_a/b, cedex, and JP/CN block tags consistently", () => {
		expect(fieldsSemanticallyDiffer("municipality", "Shibuya-ku", "shibuya ku", "JP", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("district", "Xinyi", "Xinyi", "TW", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("prefecture", "東京都", "東京都", "JP", null)).toBe(false)
		expect(fieldsSemanticallyDiffer("cedex", "CEDEX 01", "CEDEX 02", "FR", null)).toBe(true)
		expect(fieldsSemanticallyDiffer("intersection_a", "Main St", "Main St", "US", null)).toBe(false)
	})
})
