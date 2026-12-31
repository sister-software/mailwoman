// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { POIIntent } from "@mailwoman/core/pipeline"
import { getPOICategory } from "@mailwoman/poi-taxonomy"
import { emitOverpassQL, resolveOverpassTagSet } from "@mailwoman/poi-taxonomy/overpass"
import { describe, expect, it } from "vitest"

const category = (anchor: POIIntent["anchor"] = null): POIIntent => ({
	subject: { kind: "category", categoryIDs: ["hospital"], matched: "hospital", countryBinding: null },
	relation: null,
	anchor,
	limit: null,
})

describe("emitOverpassQL", () => {
	it("emits a global tag query for a bare category", () => {
		const ql = emitOverpassQL(category(), { osmTags: ["amenity=hospital"] })
		expect(ql).toContain('nwr["amenity"="hospital"]')
		expect(ql).toContain("[out:json]")
		expect(ql).toContain("out center")
	})

	it("scopes to a named area when the anchor tree resolved a locality", () => {
		const ql = emitOverpassQL(
			category({
				text: "Springfield IL",
				tree: {
					raw: "Springfield IL",
					roots: [
						{ tag: "locality", value: "Springfield", start: 0, end: 11, confidence: 0.9, children: [] },
						{ tag: "region", value: "IL", start: 12, end: 14, confidence: 0.9, children: [] },
					],
				},
				biasPoint: null,
				radiusM: null,
			}),
			{ osmTags: ["amenity=hospital"] }
		)

		expect(ql).toContain('area["name"="Springfield"]->.anchor')
		expect(ql).toContain('nwr["amenity"="hospital"](area.anchor)')
	})

	// A subject reaching several categories asks Overpass for the same set the POI branch searched.
	// The union block is the language's own way of saying it.
	// The members sit inside it in the subject's order with no preference between them.
	it("emits a union block for a category subject reaching several categories", () => {
		const ql = emitOverpassQL(
			{ subject: { kind: "category", categoryIDs: ["drugstore", "pharmacy"] }, anchor: null },
			{ osmTags: ["shop=chemist", "amenity=pharmacy"] }
		)

		expect(ql).toContain('(nwr["shop"="chemist"];nwr["amenity"="pharmacy"];);')
	})

	it("scopes every member of a union to the anchor area", () => {
		const ql = emitOverpassQL(
			{
				subject: { kind: "category", categoryIDs: ["drugstore", "pharmacy"] },
				anchor: { tree: { roots: [{ tag: "locality", value: "Coalinga" }] } },
			},
			{ osmTags: ["shop=chemist", "amenity=pharmacy"] }
		)

		expect(ql).toContain('(nwr["shop"="chemist"](area.anchor);nwr["amenity"="pharmacy"](area.anchor););')
	})

	it("falls back to a name regex for name subjects, with escaping", () => {
		const ql = emitOverpassQL({ subject: { kind: "name", text: 'Joe"s "Diner"' }, anchor: null })
		expect(ql).toContain('nwr["name"~"Joe\\"s \\"Diner\\"",i]')
	})

	it("emits a brand name filter for brand subjects", () => {
		const ql = emitOverpassQL({ subject: { kind: "brand", name: "McDonald's" }, anchor: null })
		expect(ql).toContain('nwr["name"~"McDonald\'s",i]')
	})

	it("throws on a category subject with no osmTag provided", () => {
		expect(() => emitOverpassQL(category())).toThrow(/osmTag/)
	})

	it("escapes regex metacharacters in name subjects for the ~ context", () => {
		const ql = emitOverpassQL({ subject: { kind: "name", text: "St. Mary's Hospital (Main)" }, anchor: null })
		expect(ql).toContain(String.raw`nwr["name"~"St\\. Mary's Hospital \\(Main\\)",i]`)
	})

	it("emits distinct OverpassQL tags for station_exit, motorway_junction, and their union", () => {
		const stationQL = emitOverpassQL(
			{ subject: { kind: "category", categoryIDs: ["station_exit"] }, anchor: null },
			{ osmTags: ["railway=subway_entrance"] }
		)

		expect(stationQL).toContain('nwr["railway"="subway_entrance"];')

		const junctionQL = emitOverpassQL(
			{ subject: { kind: "category", categoryIDs: ["motorway_junction"] }, anchor: null },
			{ osmTags: ["highway=motorway_junction"] }
		)

		expect(junctionQL).toContain('nwr["highway"="motorway_junction"];')

		const unionQL = emitOverpassQL(
			{ subject: { kind: "category", categoryIDs: ["station_exit", "motorway_junction"] }, anchor: null },
			{ osmTags: ["railway=subway_entrance", "highway=motorway_junction"] }
		)

		expect(unionQL).toContain('(nwr["railway"="subway_entrance"];nwr["highway"="motorway_junction"];);')
	})

	it("throws on a malformed osmTag", () => {
		const intent = category()
		expect(() => emitOverpassQL(intent, { osmTags: ["amenity"] })).toThrow(/malformed osmTag/)
		expect(() => emitOverpassQL(intent, { osmTags: ["a=b=c"] })).toThrow(/malformed osmTag/)
		expect(() => emitOverpassQL(intent, { osmTags: ["=value"] })).toThrow(/malformed osmTag/)
	})

	it("scopes locality areas by ISO3166-1 country when resolver_country metadata is present", () => {
		const ql = emitOverpassQL(
			{
				subject: { kind: "category", categoryIDs: ["chinese_restaurant"] },
				anchor: {
					tree: {
						roots: [{ tag: "locality", value: "London", metadata: { resolver_country: "GB" } }],
					},
				},
			},
			{ osmTagSets: [["amenity=restaurant", "cuisine=chinese"]] }
		)

		expect(ql).toContain('area["ISO3166-1"="GB"][admin_level=2]->.country;')
		expect(ql).toContain('area["name"="London"](area.country)->.anchor;')
		expect(ql).toContain('nwr["amenity"="restaurant"]["cuisine"="chinese"](area.anchor);')
	})

	it("resolves restaurant cuisine subcategories and fallback hierarchy tags through resolveOverpassTagSet", () => {
		expect(resolveOverpassTagSet("chinese_restaurant", getPOICategory)).toEqual([
			"amenity=restaurant",
			"cuisine=chinese",
		])

		expect(resolveOverpassTagSet("asian_restaurant", getPOICategory)).toEqual(["amenity=restaurant"])
		expect(resolveOverpassTagSet("bakery", getPOICategory)).toEqual(["shop=bakery"])
	})
})
