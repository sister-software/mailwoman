// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

const route = "/docs/reference/address-shapes"

test("filters the table without changing the chart ranks or bar scale", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto(route)
	const chart = page.locator("article figure").first()

	const counts = page
		.locator("article table")
		.filter({ has: page.getByRole("button", { name: "Gap (pp)" }) })
		.first()

	const scale = await counts.locator("caption").innerText()
	const ranks = await chart.locator("tbody").textContent()
	await expect(chart.locator(".recharts-line-curve").first()).toBeVisible()
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
	await counts.getByRole("button", { name: "Gap (pp)" }).click()
	await expect(counts.getByRole("columnheader", { name: "Gap (pp)" })).toHaveAttribute("aria-sort", "descending")
	await page.getByRole("searchbox", { name: "Search ordered shapes" }).first().fill("no_such_shape")
	await expect(counts.getByText("No shapes match", { exact: false })).toBeVisible()
	await expect(counts.locator("caption")).toHaveText(scale)
	await expect(chart.locator("tbody")).toHaveText(ranks!)
	const selector = page.getByRole("combobox", { name: "Country", exact: true })
	const initial = await page.locator("article figure").nth(1).locator("figcaption").textContent()
	await selector.selectOption({ index: 1 })
	await expect(page.locator("article figure").nth(1).locator("figcaption")).not.toHaveText(initial!)
})

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false })

	test("provides both cumulative tables and the original denominators", async ({ page }) => {
		await page.goto(route)
		const chart = page.locator("article figure").first()
		await chart.getByText("Cumulative values by rank").click()
		await expect(chart.getByRole("table")).toBeVisible()
		await expect(page.getByRole("caption").filter({ hasText: "Bars share a scale" }).first()).toBeVisible()
	})
})
