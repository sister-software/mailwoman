// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { absoluteMarkdownIndexLinks } from "./index-links.ts"

describe("absoluteMarkdownIndexLinks", () => {
	const index = "- [Home](/index.md)\n- [Start](/start.md)\n- [API](https://mailwoman.post/openapi/mailwoman.json)"

	it("links to the locale's Markdown artifacts rather than the English originals", () => {
		expect(absoluteMarkdownIndexLinks(index, "https://mailwoman.post", "/de")).toBe(
			"- [Home](https://mailwoman.post/de/index.md)\n- [Start](https://mailwoman.post/de/start.md)\n- [API](https://mailwoman.post/openapi/mailwoman.json)"
		)
	})

	it("uses the origin without a locale prefix for English", () => {
		expect(absoluteMarkdownIndexLinks(index, "https://mailwoman.post", "")).toContain(
			"[Start](https://mailwoman.post/start.md)"
		)
	})
})
