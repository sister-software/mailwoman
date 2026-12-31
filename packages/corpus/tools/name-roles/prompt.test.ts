// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { TextSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import {
	nameRoleRequestParams,
	parseNameRoleResponse,
	renderNameRoleItems,
	type VariantNameItem,
} from "#tools/name-roles/prompt"

const jimtown: VariantNameItem = {
	wofID: 1_276_146_507,
	name: "Grange",
	language: "und",
	holder: "Jimtown",
	county: "Greene",
	region: "Pennsylvania",
	latitude: 39.81234,
	longitude: -80.15678,
	siblings: ["Parkville"],
	collisions: 3,
	nearest: { wofID: 7, name: "Grange", county: "Fayette", region: "Pennsylvania", km: 41.6 },
}

const label = (i: number) => ({ i, role: "other_place", basis: "context", confidence: "high" })

describe("renderNameRoleItems", () => {
	it("writes one JSON line per item with its index, the collision count and the rounded distance", () => {
		const text = renderNameRoleItems([jimtown, { ...jimtown, name: "Parkville", nearest: null, collisions: 0 }])
		const lines = TextSpliterator.from(text).toArray()

		expect(lines).toHaveLength(2)

		expect(tryParsingJSON(lines[0]!)).toMatchObject({
			i: 0,
			variant: "Grange",
			holder: "Jimtown",
			lat: 39.812,
			localities_with_this_primary_name: 3,
			nearest: { name: "Grange", km: 42 },
		})

		expect(tryParsingJSON(lines[1]!)).toMatchObject({ i: 1, variant: "Parkville", nearest: null })
	})
})

describe("nameRoleRequestParams", () => {
	it("sends the effort and a structured-output schema, and no sampling parameter", () => {
		const params = nameRoleRequestParams([jimtown], { model: "claude-opus-5-5", effort: "medium" })

		expect(params).toMatchObject({
			model: "claude-opus-5-5",
			output_config: { effort: "medium", format: { type: "json_schema" } },
		})

		expect(params).not.toHaveProperty("temperature")
	})
})

describe("parseNameRoleResponse", () => {
	it("returns the labels in item order whatever order the response lists them in", () => {
		const text = stringifyJSON({ labels: [{ ...label(1), role: "feature" }, label(0)] })

		expect(parseNameRoleResponse(text, 2).map((entry) => entry.role)).toEqual(["other_place", "feature"])
	})

	it.each([
		["a response that is not JSON", "not json", 1, /holds no `labels` array/],
		["a missing item", stringifyJSON({ labels: [label(0)] }), 2, /leaves index 1 of 2 unlabeled/],
		["an index outside the request", stringifyJSON({ labels: [label(0), label(5)] }), 2, /labels index 5/],
		["a repeated index", stringifyJSON({ labels: [label(0), label(0)] }), 2, /labels index 0 twice/],
		[
			"a role outside the enumeration",
			stringifyJSON({ labels: [{ ...label(0), role: "nickname" }] }),
			1,
			/has the role nickname/,
		],
	])("throws on %s", (_name, text, count, message) => {
		expect(() => parseNameRoleResponse(text, count)).toThrow(message)
	})
})
