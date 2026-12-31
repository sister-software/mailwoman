// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { requireHTMLResponsePlugin } from "#require-html-response"

describe("requireHTMLResponsePlugin", () => {
	test("passes through HTTP 200 text/html navigation responses", async () => {
		const plugin = requireHTMLResponsePlugin()

		const html = new Response("<!doctype html>", {
			status: 200,
			headers: { "content-type": "text/html; charset=utf-8" },
		})

		const fetched = await plugin.fetchDidSucceed?.({
			request: new Request("https://earth.mailwoman.post/"),
			response: html,
			event: {} as ExtendableEvent,
		})

		expect(fetched).toBe(html)
	})

	test("throws on 5xx responses so PrecacheFallbackPlugin serves cached index.html", async () => {
		const plugin = requireHTMLResponsePlugin()

		const serverError = new Response("Bad Gateway", {
			status: 502,
			headers: { "content-type": "text/html; charset=utf-8" },
		})

		await expect(
			plugin.fetchDidSucceed?.({
				request: new Request("https://earth.mailwoman.post/"),
				response: serverError,
				event: {} as ExtendableEvent,
			})
		).rejects.toThrow(/HTTP 502/u)
	})

	test("throws on non-HTML responses so PrecacheFallbackPlugin serves cached index.html", async () => {
		const plugin = requireHTMLResponsePlugin()

		const json = new Response("{}", {
			status: 200,
			headers: { "content-type": "application/json" },
		})

		await expect(
			plugin.fetchDidSucceed?.({
				request: new Request("https://earth.mailwoman.post/"),
				response: json,
				event: {} as ExtendableEvent,
			})
		).rejects.toThrow(/application\/json/u)
	})
})
