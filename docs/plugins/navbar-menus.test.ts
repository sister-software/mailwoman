// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { describe, expect, test } from "vitest"

import { createSidebarMegaMenu } from "./navbar-menus.ts"

const DOCS_ROOT = resolvePackagePath("@mailwoman/docs").toString()

describe("createSidebarMegaMenu", () => {
	const buildMenu = createSidebarMegaMenu(DOCS_ROOT)

	test("links to capabilities and use cases from Features without repeating page descriptions", () => {
		const items = buildMenu("features", { label: "Features" }).sections.flatMap((section) => section.items)
		expect(items.map((item) => item.to)).toEqual(expect.arrayContaining(["/product", "/solutions/batch-geocoding"]))
		expect(items.find((item) => item.to === "/product")?.description).toBeUndefined()
	})

	test("puts training data in Resources and the parser tutorial in Developers", () => {
		const targets = (id: string) => buildMenu(id, { label: id }).sections.flatMap((s) => s.items.map((i) => i.to))
		expect(targets("resources")).toContain("/docs/reference/address-shapes")
		expect(targets("developers")).not.toContain("/docs/reference/address-shapes")
		expect(targets("developers")).toContain("/docs/start")
	})
})
