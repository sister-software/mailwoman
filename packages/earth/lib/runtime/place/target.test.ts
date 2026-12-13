// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CODEPOINT_ID_BASE, OVERTURE_POSTAL_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { describe, expect, test } from "vitest"

import type { Gazetteer } from "#explorers/Gazette/gazetteer"
import { lookupPlaceAncestors, lookupPlaceWikidataID, resolvePlaceTarget } from "#runtime/place/target"

function makeFakeGazetteer(
	rows: Array<Record<string, unknown>>,
	concordances: Array<{ id: number; other_id: string }>
): Gazetteer {
	const database: Pick<Gazetteer["database"], "query"> = {
		query: async <T>(sql: string, params?: readonly unknown[]): Promise<T[]> => {
			if (sql.includes("FROM candidate WHERE")) {
				const nameKey = params?.[0]

				return rows.filter((row) => row.name_key === nameKey) as T[]
			}

			if (sql.includes("FROM concordances")) {
				const qid = params?.at(-1)
				const ids = new Set(params?.slice(0, -1))

				return concordances.filter((row) => ids.has(row.id) && row.other_id === qid) as T[]
			}

			return []
		},
	}

	return {
		version: "test",
		codes: {
			countries: new Map([
				[1, "FO"],
				[2, "IE"],
			]),
			placetypes: new Map([
				[1, "country"],
				[2, "region"],
				[3, "locality"],
			]),
		},
		database: database as Gazetteer["database"],
	}
}

describe("resolvePlaceTarget", () => {
	test("resolves a Wikidata concordance to the canonical Overture country record over legacy WOF duplicates", async () => {
		const gazetteer = makeFakeGazetteer(
			[
				{
					name_key: "faroe islands",
					spr_id: 85_671_213,
					name: "Faroe Islands",
					country_id: 1,
					placetype_id: 2,
					latitude: 62.1,
					longitude: -6.8,
					min_lat: 61.4,
					max_lat: 62.4,
					min_lon: -7.6,
					max_lon: -6.3,
					population: 50_000,
					importance: 0.5,
					is_primary: 1,
					name_role: null,
					neg_rank: -4.7,
				},
				{
					name_key: "faroe islands",
					spr_id: 9_000_002_622_320,
					name: "Faroe Islands",
					country_id: 1,
					placetype_id: 1,
					latitude: 62.01,
					longitude: -6.77,
					min_lat: 61.39,
					max_lat: 62.4,
					min_lon: -7.69,
					max_lon: -6.26,
					population: 54_000,
					importance: 0.7,
					is_primary: 1,
					name_role: null,
					neg_rank: -4.8,
				},
			],
			[
				{ id: 85_671_213, other_id: "Q4628" },
				{ id: 9_000_002_622_320, other_id: "Q4628" },
			]
		)

		const place = await resolvePlaceTarget(
			"Faroe Islands",
			{
				name: "Faroe Islands",
				placetype: "country",
				lngLat: [-6.88, 62.03],
				wikidataID: "Q4628",
			},
			{
				getGazetteer: async () => gazetteer,
				readWOF: async () => {
					throw new Error("should not call readWOF")
				},
				underseaFeaturesURL: new URL("https://example.invalid/undersea.json"),
			}
		)

		expect(place?.id).toBe(9_000_002_622_320)
		expect(place?.placetype).toBe("country")
		expect(await lookupPlaceWikidataID(place!, async () => null)).toBe("Q4628")
	})

	test("keeps an OSM-only clicked feature anchored to its coordinates instead of jumping to a distant namesake", async () => {
		const gazetteer = makeFakeGazetteer(
			[
				{
					name_key: "islands",
					spr_id: 101,
					name: "Islands",
					country_id: 2,
					placetype_id: 3,
					latitude: 52.73444,
					longitude: -7.59306,
					min_lat: null,
					max_lat: null,
					min_lon: null,
					max_lon: null,
					population: 200,
					importance: null,
					is_primary: 1,
					name_role: null,
					neg_rank: -2.3,
				},
			],
			[]
		)

		const place = await resolvePlaceTarget(
			"Islands",
			{
				name: "Islands",
				placetype: "island",
				lngLat: [-6.88, 62.03],
			},
			{
				getGazetteer: async () => gazetteer,
				readWOF: async () => {
					throw new Error("should not call readWOF")
				},
				underseaFeaturesURL: new URL("https://example.invalid/undersea.json"),
			}
		)

		expect(place).toEqual({
			id: 0,
			name: "Islands",
			placetype: "island",
			lat: 62.03,
			lon: -6.88,
			score: 1,
			bbox: null,
			tier: null,
			uncertaintyM: null,
		})
	})

	test("skips gazetteer probes for synthetic postcode ids in lookupPlaceWikidataID and lookupPlaceAncestors", async () => {
		const failIfOpened = async (): Promise<Gazetteer | null> => {
			throw new Error("should not open gazetteer for synthetic postcode ids")
		}

		for (const id of [OVERTURE_POSTAL_ID_BASE + 1, CODEPOINT_ID_BASE + 42]) {
			const place = {
				id,
				name: "K1A 0B1",
				placetype: "postalcode",
				lat: 45.4215,
				lon: -75.6972,
				score: 1,
				bbox: null,
				tier: null,
				uncertaintyM: null,
			}

			expect(await lookupPlaceWikidataID(place, failIfOpened)).toBeNull()
			expect(await lookupPlaceAncestors(id, failIfOpened)).toEqual([])
		}
	})

	test("falls back to target coordinates when readWOF lacks a boundary polygon for a known WOF id", async () => {
		const place = await resolvePlaceTarget(
			"Cascade Locks, Oregon",
			{
				name: "Cascade Locks",
				placetype: "locality",
				lngLat: [-121.8895, 45.6704],
				wofID: 101_716_023,
			},
			{
				getGazetteer: async () => null,
				readWOF: async () => {
					throw new Error("wof:101716023 has no polygon in the boundary file")
				},
				underseaFeaturesURL: new URL("https://example.invalid/undersea.json"),
			}
		)

		expect(place).toMatchObject({
			id: 101_716_023,
			name: "Cascade Locks",
			placetype: "locality",
			lat: 45.6704,
			lon: -121.8895,
		})
	})
})
