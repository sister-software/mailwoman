// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

test("find a guide and edit its cited address", async ({ page }) => {
	await page.goto("/addresses")
	await page.getByRole("searchbox").fill("Japan")
	await page.getByRole("button", { name: "Different Latin layout" }).click()
	await page.getByRole("link", { name: /Japan.*JP/ }).click()
	await expect(page.getByRole("heading", { name: "Japan address format" })).toBeVisible()
	const region = page.getByLabel("State or region")
	await expect(region).toHaveValue("東京都")
	await region.fill("変更")
	await expect(page.locator("article pre")).toContainText("変更")
	await page.getByRole("button", { name: "Restore example" }).click()
	await expect(region).toHaveValue("東京都")
	await expect(page.getByRole("heading", { name: "Further reading" })).toBeVisible()
})

test("the same country has different lookup depths for different input scripts", async ({ page }) => {
	await page.goto("/docs/reference/support")
	const point = page.getByRole("heading", { name: "Address point", exact: true }).locator("..")
	const town = page.getByRole("heading", { name: "City or town", exact: true }).locator("..")
	await expect(point.getByRole("listitem").filter({ hasText: "en-Latn" })).toContainText("United States")
	await expect(town.getByRole("listitem").filter({ hasText: "ja-Jpan" })).toContainText("United States")
	await expect(point).not.toContainText("ja-Jpan")
})

test("searching for USA matches the United States guide", async ({ page }) => {
	await page.route("https://tiles.mailwoman.post/**", (route) => route.abort())
	await page.route("https://public.mailwoman.post/**", (route) => route.abort())

	await page.goto("/addresses")
	await page.getByRole("searchbox").fill("USA")
	const usLink = page.getByRole("link", { name: /United States.*US/ })
	await expect(usLink).toBeVisible()
	await expect(page.getByRole("link", { name: /Japan.*JP/ })).toHaveCount(0)
	await usLink.click()
	await expect(page.getByRole("heading", { name: "United States address format" })).toBeVisible()
})

test("the postcode filter identifies missing formats", async ({ page }) => {
	await page.goto("/addresses")
	await page.getByRole("button", { name: "No postcode format recorded" }).click()
	await expect(page.getByRole("link", { name: /Japan.*JP/ })).toHaveCount(0)
	await page.getByRole("link", { name: /United Arab Emirates.*AE/ }).click()
	await expect(page.getByLabel("Postal reference")).toContainText("No format recorded")
})
