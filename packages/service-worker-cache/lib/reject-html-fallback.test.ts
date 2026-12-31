// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { rejectHTMLFallbackPlugin } from "#reject-html-fallback"

describe("rejectHTMLFallbackPlugin", () => {
	test("converts an HTTP 200 text/html SPA fallback to 404 and refuses to cache it", async () => {
		const plugin = rejectHTMLFallbackPlugin()

		const html = new Response("<!doctype html>", {
			status: 200,
			headers: { "content-type": "text/html; charset=utf-8" },
		})

		const fetched = await plugin.fetchDidSucceed?.({
			request: new Request("https://earth.mailwoman.post/assets/Scene3D-old.js"),
			response: html,
			event: {} as ExtendableEvent,
		})

		expect(fetched?.status).toBe(404)

		const cached = await plugin.cacheWillUpdate?.({
			request: new Request("https://earth.mailwoman.post/assets/Scene3D-old.js"),
			response: html,
			event: {} as ExtendableEvent,
		})

		expect(cached).toBeNull()
	})

	test("passes through valid JavaScript asset responses unchanged", async () => {
		const plugin = rejectHTMLFallbackPlugin()

		const js = new Response("export default 1", {
			status: 200,
			headers: { "content-type": "text/javascript; charset=utf-8" },
		})

		const fetched = await plugin.fetchDidSucceed?.({
			request: new Request("https://earth.mailwoman.post/assets/Scene3D-new.js"),
			response: js,
			event: {} as ExtendableEvent,
		})

		expect(fetched).toBe(js)

		const cached = await plugin.cacheWillUpdate?.({
			request: new Request("https://earth.mailwoman.post/assets/Scene3D-new.js"),
			response: js,
			event: {} as ExtendableEvent,
		})

		expect(cached).toBe(js)
	})
})
