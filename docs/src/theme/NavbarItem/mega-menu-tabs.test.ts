// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { groupMegaMenuTabs, slugKey } from "./mega-menu-tabs.ts"

describe("groupMegaMenuTabs", () => {
	test("keeps ungrouped sections as individual horizontal tabs", () => {
		const tabs = groupMegaMenuTabs([
			{
				label: "Parsing & geocoding",
				description: "Read address text and find places.",
				items: [{ label: "Address parsing", to: "/features/form-address-parsing" }],
			},
			{
				label: "Record processing",
				description: "Prepare address data.",
				items: [{ label: "Address validation", to: "/features/address-validation" }],
			},
		])

		expect(tabs.map((tab) => tab.label)).toEqual(["Parsing & geocoding", "Record processing"])
		expect(tabs[0]?.description).toBe("Read address text and find places.")
		expect(tabs[0]?.sections).toHaveLength(1)
		expect(tabs[1]?.sections).toHaveLength(1)
	})

	test("collapses consecutive sections with the same group into one tab of subsections", () => {
		const tabs = groupMegaMenuTabs([
			{ label: "Getting started", items: [{ label: "Start", to: "/start" }] },
			{ label: "Plan and test", group: "How-to guides", items: [{ label: "Plan", to: "/guides/plan" }] },
			{ label: "Prepare input", group: "How-to guides", items: [{ label: "Normalize", to: "/guides/normalize" }] },
			{ label: "Reference", items: [{ label: "CLI", to: "/reference/cli" }] },
		])

		expect(tabs.map((tab) => tab.label)).toEqual(["Getting started", "How-to guides", "Reference"])
		expect(tabs[1]?.sections.map((section) => section.label)).toEqual(["Plan and test", "Prepare input"])
		expect(tabs[1]?.description).toBeUndefined()
	})

	test("slugKey normalizes punctuation and spacing", () => {
		expect(slugKey("Parsing & geocoding")).toBe("parsing-geocoding")
		expect(slugKey("How-to guides")).toBe("how-to-guides")
	})
})
