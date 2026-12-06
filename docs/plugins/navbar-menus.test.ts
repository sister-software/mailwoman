// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { describe, expect, test } from "vitest"

import { createSidebarMegaMenu } from "./navbar-menus.ts"

const DOCS_ROOT = resolvePackagePath("@mailwoman/docs").toString()

describe("createSidebarMegaMenu", () => {
	const buildMenu = createSidebarMegaMenu(DOCS_ROOT)

	test("reads frontmatter descriptions for page links in the Product menu", () => {
		const menu = buildMenu("product", { label: "Product" })
		const items = menu.sections.flatMap((section) => section.items)

		expect(items.length).toBeGreaterThan(0)

		for (const item of items) {
			expect(item.description, `Missing description for ${item.label}`).toBeTruthy()
		}
	})

	test("groups Solutions into workflow and operating-requirement sections with descriptions", () => {
		const menu = buildMenu("solutions", { label: "Solutions" })

		expect(menu.sections.map((section) => section.label)).toEqual(["By workflow", "By operating requirement"])

		for (const item of menu.sections.flatMap((section) => section.items)) {
			expect(item.description, `Missing description for ${item.label}`).toBeTruthy()
		}
	})

	test("groups Resources into comparisons, country guides, and evidence sections with descriptions", () => {
		const menu = buildMenu("resources", { label: "Resources" })

		expect(menu.sections.map((section) => section.label)).toEqual([
			"Compare geocoders",
			"Address guides by country",
			"Evidence and field notes",
		])

		const items = menu.sections.flatMap((section) => section.items)

		for (const item of items) {
			expect(item.description, `Missing description for ${item.label}`).toBeTruthy()
		}

		expect(items.find((item) => item.to === "/research")?.description).toContain("Iteration notes")
		expect(items.find((item) => item.to === "/docs/reference/coverage")?.description).toBeTruthy()
	})
})
