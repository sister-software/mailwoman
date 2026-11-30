// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import {
	NameComparison,
	parsePlaceTwinResponse,
	placeTwinRequestParams,
	renderPlaceTwinItems,
	type AddedPlaceItem,
} from "#tools/place-twins/prompt"

const added: AddedPlaceItem = {
	id: 8_000_000_000_001,
	source: "overture",
	sourceID: "00001948-c83b-4c7a-87be-97344710a0e0",
	names: ["Санкт-Петербург"],
	placetype: "locality",
	country: "RU",
	latitude: 59.93863,
	longitude: 30.31413,
	candidates: [
		{ wofID: 85_977_539, names: ["Saint Petersburg", "Sankt-Peterburg"], placetype: "locality", km: 0.42 },
		{ wofID: 7, names: ["Kolpino"], placetype: "locality", km: 4.9 },
	],
	comparison: NameComparison.Romanized,
	similarity: 0.9,
}

const label = (i: number, match: number, reason: string) => ({ i, match, reason, confidence: "high" })

describe("renderPlaceTwinItems", () => {
	it("writes one JSON line per item, with each candidate under its index", () => {
		expect(tryParsingJSON(renderPlaceTwinItems([added]))).toMatchObject({
			i: 0,
			added: { names: ["Санкт-Петербург"], country: "RU" },
			candidates: [
				{ index: 0, names: ["Saint Petersburg", "Sankt-Peterburg"], km: 0.4 },
				{ index: 1, names: ["Kolpino"], km: 4.9 },
			],
		})
	})
})

describe("placeTwinRequestParams", () => {
	it("sends the effort and a structured-output schema", () => {
		expect(placeTwinRequestParams([added], { model: "claude-opus-5-5", effort: "medium" })).toMatchObject({
			model: "claude-opus-5-5",
			output_config: { effort: "medium", format: { type: "json_schema" } },
		})
	})
})

describe("parsePlaceTwinResponse", () => {
	it("returns the paired candidate's index, and null for a place that pairs with none", () => {
		const text = stringifyJSON({ labels: [label(1, -1, "different_place"), label(0, 0, "transliteration")] })

		expect(parsePlaceTwinResponse(text, [2, 3])).toEqual([
			{ match: 0, reason: "transliteration", confidence: "high" },
			{ match: null, reason: "different_place", confidence: "high" },
		])
	})

	it.each([
		["a match index outside the item's candidates", [label(0, 2, "spelling")], /pairs with candidate 2 of 2/],
		[
			"a match given with the reason different_place",
			[label(0, 0, "different_place")],
			/different_place with the match 0/,
		],
		["a pairing reason given without a match", [label(0, -1, "translation")], /translation with the match -1/],
		["a missing item", [], /leaves index 0 of 1 unlabeled/],
		["a repeated index", [label(0, 0, "spelling"), label(0, 1, "spelling")], /labels index 0 twice/],
		["a reason outside the enumeration", [label(0, 0, "nearby")], /has the reason nearby/],
	])("throws on %s", (_name, labels, message) => {
		expect(() => parsePlaceTwinResponse(stringifyJSON({ labels }), [2])).toThrow(message)
	})
})
