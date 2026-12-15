// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { describe, expect, test } from "vitest"

import { createSidebarMegaMenu } from "./navbar-menus.ts"

const DOCS_ROOT = resolvePackagePath("@mailwoman/docs").toString()

describe("createSidebarMegaMenu", () => {
	const buildMenu = createSidebarMegaMenu(DOCS_ROOT)

	test("shows the distinct address features with descriptions and marketing destinations", () => {
		const menu = buildMenu("features", { label: "Features", className: "mw-feature-menu", activeBasePath: "/features" })
		const items = menu.sections.flatMap((section) => section.items)

		expect(menu.className).toBe("mw-feature-menu")
		expect(menu.activeBasePath).toBe("/features")

		expect(items.map((item) => item.to)).toEqual(
			expect.arrayContaining([
				"/product#parse-an-address",
				"/product#find-coordinates",
				"/product/capabilities#reverse-lookup",
				"/product/capabilities#place-name-autocomplete",
				"/product/capabilities#postal-address-formatting",
				"/product/capabilities#coordinate-enrichment",
				"/features/form-address-parsing",
				"/features/batch-geocoding",
				"/features/security-and-sovereignty",
				"/features/telecom-fiber-mdu",
			])
		)

		expect(
			items.every(
				(item) => Boolean(item.description) && (item.to?.startsWith("/product") || item.to?.startsWith("/features"))
			)
		).toBe(true)
	})

	test("puts training data in Resources and the parser tutorial in Developers", () => {
		const targets = (id: string) => buildMenu(id, { label: id }).sections.flatMap((s) => s.items.map((i) => i.to))
		expect(targets("resources")).toContain("/reference/address-shapes")
		expect(targets("developers")).not.toContain("/reference/address-shapes")
		expect(targets("developers")).toContain("/start")
	})
})
