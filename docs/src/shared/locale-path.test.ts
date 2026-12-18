// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { buildLocalePathname, stripLocalePrefix } from "./locale-path.ts"

describe("stripLocalePrefix", () => {
	it("strips bare and trailing-slash locale roots identically", () => {
		expect(stripLocalePrefix("/ja", "ja", "en")).toBe("/")
		expect(stripLocalePrefix("/ja/", "ja", "en")).toBe("/")
		expect(stripLocalePrefix("/", "en", "en")).toBe("/")
	})

	it("strips locale prefixes on nested pages and normalizes trailing slashes", () => {
		expect(stripLocalePrefix("/ja/start", "ja", "en")).toBe("/start")
		expect(stripLocalePrefix("/ja/start/", "ja", "en")).toBe("/start")
		expect(stripLocalePrefix("/features/address-parsing/", "en", "en")).toBe("/features/address-parsing")
	})
})

describe("buildLocalePathname", () => {
	it("preserves trailing slash on locale roots and omits it on nested routes", () => {
		expect(buildLocalePathname("en", "en", "/")).toBe("/")
		expect(buildLocalePathname("ja", "en", "/")).toBe("/ja/")
		expect(buildLocalePathname("en", "en", "/start")).toBe("/start")
		expect(buildLocalePathname("de", "en", "/start")).toBe("/de/start")
	})
})
