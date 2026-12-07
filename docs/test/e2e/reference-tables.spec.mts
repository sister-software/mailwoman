// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

test("filtering a paged table searches all rows and returns to its first page", async ({ page }) => {
	await page.goto("/docs/reference/coverage")
	const filter = page.getByRole("searchbox", { name: "Filter rows" }).last()
	const controls = filter.locator("..")
	const table = controls.locator("..").getByRole("table")
	const firstCell = table.locator("tbody tr").first().locator("td").first()
	const firstCode = await firstCell.innerText()
	await controls.getByRole("button", { name: "Next", exact: true }).click()
	await expect(firstCell).not.toHaveText(firstCode)
	await filter.fill("United States")
	await expect(firstCell).toHaveText("US")
	await filter.fill("")
	await expect(controls.getByRole("button", { name: "Previous", exact: true })).toBeDisabled()
})
