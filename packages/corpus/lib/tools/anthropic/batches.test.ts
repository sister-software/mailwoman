// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { type MessageBatchResult, parseMessageBatchResults, resultText } from "#tools/anthropic/batches"

const succeeded: MessageBatchResult = {
	custom_id: "shapes-00001",
	result: {
		type: "succeeded",
		message: {
			content: [{ type: "text", text: '{"places":[]}' }],
			stop_reason: "end_turn",
			usage: { input_tokens: 10, output_tokens: 4 },
		},
	},
}

const expired: MessageBatchResult = { custom_id: "shapes-00002", result: { type: "expired" } }

describe("parseMessageBatchResults", () => {
	test("reads every result line of a saved body, whatever its outcome, and skips blank lines", () => {
		const body = `${stringifyJSON(succeeded)}\n\n${stringifyJSON(expired)}\n`
		const results = parseMessageBatchResults(body, "results.jsonl")

		expect(results).toEqual([succeeded, expired])
		expect(results.map(resultText)).toEqual(['{"places":[]}', null])
	})

	test("throws on a line that isn't a batch result rather than returning a shorter list", () => {
		const body = `${stringifyJSON(succeeded)}\n{"custom_id":"shapes-00002"`

		expect(() => parseMessageBatchResults(body, "results.jsonl")).toThrow(/results\.jsonl holds a result line/u)

		expect(() => parseMessageBatchResults('{"custom_id":"shapes-00002"}', "results.jsonl")).toThrow(
			/not a batch result/u
		)
	})

	test("throws on a body without a result, so an empty file isn't read as a batch that returned nothing", () => {
		expect(() => parseMessageBatchResults("\n", "results.jsonl")).toThrow(/results\.jsonl holds no batch result/u)
	})
})
