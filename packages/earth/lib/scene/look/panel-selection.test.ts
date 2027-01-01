// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { resolveEarthPanelIDs } from "#scene/look/panel-selection"

describe("resolveEarthPanelIDs", () => {
	test("defaults to temporal and atmosphere when no flags are set", () => {
		expect(resolveEarthPanelIDs("")).toEqual(["temporal", "atmosphere"])
		expect(resolveEarthPanelIDs("?q=Tokyo")).toEqual(["temporal", "atmosphere"])
	})

	test("enables all six panels when ?lookdev=1 is set", () => {
		expect(resolveEarthPanelIDs("?lookdev=1")).toEqual([
			"temporal",
			"atmosphere",
			"buildings",
			"foliage",
			"landmarks",
			"transitions",
		])
	})

	test("honors explicit ?panels= subsets, deduplication, unknown filtering, and ?panels=none", () => {
		expect(resolveEarthPanelIDs("?panels=buildings,temporal,buildings,unknown")).toEqual(["buildings", "temporal"])
		expect(resolveEarthPanelIDs("?lookdev=1&panels=atmosphere")).toEqual(["atmosphere"])
		expect(resolveEarthPanelIDs("?panels=none")).toEqual([])
		expect(resolveEarthPanelIDs("?panels=")).toEqual([])
	})
})
