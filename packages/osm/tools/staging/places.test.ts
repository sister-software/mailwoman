// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import {
	estimateOSMPlaceImportance,
	matchesOSMPlaceClass,
	osmElementQID,
	stagingRowToLandmarkNameRows,
} from "#tools/staging/places"

describe("staging OSM place helpers", () => {
	it("formats node, way, and relation keys matching LandmarkSqliteLookup", () => {
		expect(osmElementQID("node", 10)).toBe("osm:N10")
		expect(osmElementQID("way", 9_382_820)).toBe("osm:W9382820")
		expect(osmElementQID("relation", 55)).toBe("osm:R55")
		expect(osmElementQID("unknown", 1)).toBeNull()
	})

	it("matches the OSM landmark classes and expands multilingual name tags", () => {
		expect(matchesOSMPlaceClass("leisure=stadium")).toBe(true)
		expect(matchesOSMPlaceClass("amenity=university")).toBe(true)
		expect(matchesOSMPlaceClass("place=islet")).toBe(true)
		expect(matchesOSMPlaceClass("shop=bakery")).toBe(false)

		const rows = stagingRowToLandmarkNameRows({
			elementType: "way",
			elementID: 9_382_820,
			primaryTag: "leisure=stadium",
			name: "Stade Josy Barthel",
			country: "lu",
			lat: 49.6155569,
			lon: 6.1097568,
			wikidata: "Q726761",
			tagsJSON: stringifyJSON({
				name: "Stade Josy Barthel",
				"name:de": "Josy-Barthel-Stadion",
				"name:en": "Josy Barthel Stadium",
				"name:etymology:wikidata": "Q318862",
				wikipedia: "en:Stade Josy Barthel",
			}),
		})

		expect(rows.map((row) => row.name_key).toSorted()).toEqual([
			"josy barthel stadium",
			"josy-barthel-stadion",
			"stade josy barthel",
		])

		expect(rows[0]).toMatchObject({
			qid: "osm:W9382820",
			name: "Josy Barthel Stadium",
			kind: "venue",
			country: "LU",
			is_primary: 0,
		})

		expect(rows[0]!.importance).toBeGreaterThan(estimateOSMPlaceImportance("leisure=stadium", {}, null, 1))
	})
})
