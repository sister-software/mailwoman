// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import {
	renderShapeRequest,
	SHAPE_RESPONSE_SCHEMA,
	SHAPE_SYSTEM_PROMPT,
	shapeRequestID,
	shapeRequestParams,
} from "#tools/prominent-shapes/prompt"
import {
	assembleSeed,
	chunkSeedsByCountry,
	limitSeedsPerBand,
	type SeedInput,
	type ShapeSeed,
} from "#tools/prominent-shapes/seeds"
import { type ReturnedForm, validateForm } from "#tools/prominent-shapes/validate"

function seedOf(input: Partial<SeedInput>): ShapeSeed {
	const seed = assembleSeed({
		wof_id: 1,
		country: "JP",
		band: "locality",
		rank: 1,
		capital: false,
		postal_pair: false,
		names: [],
		parents: [],
		regions: [],
		region_abbreviations: [],
		countries: [
			{ text: "Japan", language: null, origin: "codex:countryRenderForms:JP" },
			{ text: "日本", language: "jpn", origin: "wof:names:85632429:jpn:preferred" },
		],
		...input,
	})

	if (typeof seed === "string") throw new TypeError(`no seed: ${seed}`)

	return seed
}

const kanazawa = seedOf({
	wof_id: 102_031_655,
	names: [
		{ text: "Kanazawa", language: null, origin: "census:name:102031655" },
		{ text: "金沢市", language: "jpn", origin: "wof:names:102031655:jpn:preferred" },
	],
	regions: [{ text: "Ishikawa", language: null, origin: "census:region:102031655" }],
})

const setagaya = seedOf({
	wof_id: 1_762_721_427,
	band: "sublocality",
	rank: 2,
	names: [{ text: "Setagaya", language: null, origin: "census:name:1762721427" }],
	parents: [{ text: "Tokyo", language: null, origin: "census:parent_locality:1762721427" }],
})

describe("renderShapeRequest", () => {
	test("lists the country's surfaces once and each place's surfaces under their keys", () => {
		expect(renderShapeRequest([kanazawa, setagaya], 8)).toBe(
			[
				'Country JP. Country surfaces: c1="Japan" c2="日本"[jpn]',
				"Write about 8 forms for each place, fewer when the place has few surfaces.",
				"",
				"Place 102031655 (city or town; every form contains one n)",
				'  n1="Kanazawa" n2="金沢市"[jpn]',
				'  r1="Ishikawa"',
				"Place 1762721427 (district of its parent city; every form contains one n and one p)",
				'  n1="Setagaya"',
				'  p1="Tokyo"',
			].join("\n")
		)
	})

	test("refuses places of more than one country", () => {
		expect(() => renderShapeRequest([kanazawa, { ...setagaya, country: "US" }], 8)).toThrow(/exactly one country/u)
		expect(() => renderShapeRequest([], 8)).toThrow(/exactly one country/u)
	})
})

describe("SHAPE_SYSTEM_PROMPT", () => {
	test("states that `uses` takes the numbered keys and shows a form citing them", () => {
		expect(SHAPE_SYSTEM_PROMPT).toMatch(/`uses` lists the numbered keys exactly as supplied, never the bare letter/u)
		expect(SHAPE_SYSTEM_PROMPT).toContain('"uses": ["n2", "c2"]')
	})

	test("its example form is one the validator keeps for the surfaces the example lists", () => {
		const example = seedOf({
			country: "DE",
			names: [
				{ text: "Munich", language: null, origin: "test" },
				{ text: "München", language: "deu", origin: "test" },
			],
			countries: [
				{ text: "Germany", language: null, origin: "test" },
				{ text: "Deutschland", language: "deu", origin: "test" },
			],
		})

		// The prompt writes the example's surfaces in the form a request renders them.
		const rendered = renderShapeRequest([example], 8)

		expect(SHAPE_SYSTEM_PROMPT).toContain(rendered.slice(rendered.lastIndexOf("\n") + 1).trim())

		const form = /\{"raw": "[^"]+", "uses": \[[^\]]+\]\}/u.exec(SHAPE_SYSTEM_PROMPT)

		expect(form).not.toBeNull()

		expect(validateForm(example, parseJSONStrict<ReturnedForm>(form![0]))).toMatchObject({
			keys_from_letters: false,
		})
	})
})

describe("shapeRequestParams", () => {
	test("asks for structured output at the given effort and sets no sampling or thinking field", () => {
		const params = shapeRequestParams([kanazawa], { model: "m", effort: "low", formsPerPlace: 8, maxTokens: 4000 })

		expect(params).toMatchObject({
			model: "m",
			max_tokens: 4000,
			output_config: { effort: "low", format: { type: "json_schema", schema: SHAPE_RESPONSE_SCHEMA } },
		})

		expect(Object.keys(params).toSorted()).toEqual(["max_tokens", "messages", "model", "output_config", "system"])
	})

	test("a request id sorts in request order and fits the batch's 64 characters", () => {
		expect(shapeRequestID(7)).toBe("shapes-00007")
		expect(shapeRequestID(7) < shapeRequestID(12)).toBe(true)
	})
})

describe("request grouping", () => {
	const seeds = [
		{ ...kanazawa, wof_id: 1, rank: 1 },
		{ ...kanazawa, wof_id: 2, rank: 2 },
		{ ...kanazawa, wof_id: 3, rank: 3, capital: true },
		{ ...kanazawa, wof_id: 4, rank: 1, country: "US" },
	]

	test("a request holds places of one country, at most the given number", () => {
		expect(chunkSeedsByCountry(seeds, 2).map((chunk) => chunk.map((seed) => seed.wof_id))).toEqual([[1, 2], [3], [4]])
	})

	test("a limit keeps each country and band's highest-ranked places and every capital", () => {
		expect(limitSeedsPerBand(seeds, 1).map((seed) => seed.wof_id)).toEqual([1, 3, 4])
	})
})
