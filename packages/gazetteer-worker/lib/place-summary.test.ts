// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { fetchPlaceSummary, parseQID, parseSummaryTitle } from "#place-summary"

describe("place summary aggregation", () => {
	test("validates Wikidata QIDs and title parameters", () => {
		expect(parseQID("Q4628")).toBe("Q4628")
		expect(parseQID("4628")).toBeNull()
		expect(parseQID("Q4628; DROP TABLE")).toBeNull()
		expect(parseSummaryTitle("Faroe Islands")).toBe("Faroe Islands")
		expect(parseSummaryTitle("   ")).toBeNull()
	})

	test("merges Wikidata claims and Wikipedia REST summary into a compact payload", async () => {
		const fakeFetch: typeof fetch = async (input) => {
			const url = String(input)

			if (url.includes("wikidata.org")) {
				return Response.json({
					entities: {
						Q4628: {
							labels: { en: { value: "Faroe Islands" } },
							descriptions: { en: { value: "archipelago in the North Atlantic Ocean" } },
							sitelinks: { enwiki: { title: "Faroe Islands" } },
							claims: {
								P1082: [{ rank: "preferred", mainsnak: { datavalue: { value: { amount: "+54676" } } } }],
								P2046: [
									{
										rank: "normal",
										mainsnak: {
											datavalue: { value: { amount: "+1399", unit: "http://www.wikidata.org/entity/Q712226" } },
										},
									},
								],
								P856: [{ rank: "normal", mainsnak: { datavalue: { value: "https://www.faroeislands.fo/" } } }],
							},
						},
					},
				})
			}

			return Response.json({
				title: "Faroe Islands",
				description: "Autonomous territory of Denmark",
				extract: "The Faroe Islands are a North Atlantic island group and an autonomous territory of Denmark.",
				thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/faroe.jpg" },
				content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Faroe_Islands" } },
			})
		}

		const result = await fetchPlaceSummary({ qid: "Q4628", title: null }, fakeFetch)

		expect(result).toEqual({
			qid: "Q4628",
			title: "Faroe Islands",
			description: "Autonomous territory of Denmark",
			extract: "The Faroe Islands are a North Atlantic island group and an autonomous territory of Denmark.",
			thumbnailURL: "https://upload.wikimedia.org/wikipedia/commons/thumb/faroe.jpg",
			wikipediaURL: "https://en.wikipedia.org/wiki/Faroe_Islands",
			facts: {
				population: 54_676,
				areaKm2: 1399,
				elevationM: null,
				website: "https://www.faroeislands.fo/",
			},
			attribution: "Wikipedia & Wikidata contributors",
			license: "CC BY-SA 4.0 / CC0-1.0",
		})
	})
})
