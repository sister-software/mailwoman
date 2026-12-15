// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

for (const width of [1440, 1195, 997]) {
	test(`diagonal travel through the rail gutter keeps the selected section at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 })
		await page.goto("/features/self-hosted-geocoding")
		await page.getByRole("button", { name: "Features", exact: true }).click()

		const menu = page.getByRole("region", { name: "Features", exact: true })
		const rail = menu.getByRole("navigation", { name: "Features sections", exact: true })
		const parsing = rail.getByRole("button", { name: "Parsing & geocoding", exact: true })
		const processing = rail.getByRole("button", { name: "Record processing", exact: true })
		const railBounds = await rail.boundingBox()
		const parsingBounds = await parsing.boundingBox()
		const processingBounds = await processing.boundingBox()

		if (!railBounds || !parsingBounds || !processingBounds) {
			throw new Error("The open feature rail must have visible bounds")
		}

		await parsing.hover({ position: { x: parsingBounds.width - 4, y: parsingBounds.height / 2 } })

		await page.mouse.move(railBounds.x + railBounds.width - 2, processingBounds.y + processingBounds.height / 2, {
			steps: 10,
		})

		await page.mouse.move(railBounds.x + railBounds.width + 20, processingBounds.y + processingBounds.height, {
			steps: 5,
		})

		await expect(parsing).toHaveAttribute("aria-pressed", "true")
		await expect(menu.getByRole("link", { name: "Postal address formatting", exact: true })).toBeVisible()

		await processing.hover()
		await expect(processing).toHaveAttribute("aria-pressed", "true")
		await expect(menu.getByRole("link", { name: "Duplicate matching", exact: true })).toBeVisible()
		expect(await processing.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)")
		expect(await processing.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("none")

		expect(await processing.locator("..").evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
			"rgba(0, 0, 0, 0)"
		)

		await parsing.focus()
		await expect(parsing).toHaveAttribute("aria-pressed", "true")
	})

	test(`Features presents capability descriptions and a working showcase at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 })
		await page.goto("/docs/guides/handle-po-boxes")
		await page.getByRole("button", { name: "Features", exact: true }).click()

		const menu = page.getByRole("region", { name: "Features", exact: true })
		await expect(menu.getByRole("link", { name: "All features", exact: true })).toHaveCount(0)
		const rail = menu.getByRole("navigation", { name: "Features sections", exact: true })
		const initialRailBounds = await rail.boundingBox()
		const firstCategory = rail.getByRole("button").first()
		const initialCategoryFont = await firstCategory.evaluate((element) => getComputedStyle(element).fontWeight)

		for (const name of [
			"Address parsing",
			"Address geocoding",
			"Reverse lookup",
			"Place-name autocomplete",
			"Postal address formatting",
			"Coordinate enrichment",
		]) {
			const link = menu.getByRole("link", { name, exact: true })
			await expect(link).toBeVisible()
			await expect(link.locator("..").locator("p")).not.toBeEmpty()
		}

		const showcase = menu.locator(".ss-megamenu-featured")
		await expect(showcase).toBeVisible()
		await expect(showcase.getByRole("link")).toHaveAttribute("href", "https://earth.mailwoman.post/")

		await menu.getByRole("button", { name: "Record processing", exact: true }).click()
		await expect(menu.getByRole("link", { name: "Duplicate matching", exact: true })).toBeVisible()
		expect((await rail.boundingBox())?.width).toBe(initialRailBounds?.width)
		expect(await firstCategory.evaluate((element) => getComputedStyle(element).fontWeight)).toBe(initialCategoryFont)
		await menu.getByRole("button", { name: "Deployment & integration", exact: true }).click()
		await expect(menu.getByRole("link", { name: "Compatible HTTP APIs", exact: true })).toBeVisible()
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

		const railBounds = await rail.boundingBox()
		const rowBounds = await firstCategory.locator("..").boundingBox()
		expect(rowBounds?.x).toBe(railBounds?.x)
		expect(rowBounds?.width).toBe(await rail.evaluate((element) => element.clientWidth))
		await firstCategory.click()
		await menu.getByRole("link", { name: "Postal address formatting", exact: true }).click()
		await expect(page.getByRole("heading", { name: /^Postal address formatting/ })).toBeVisible()
	})
}

test("only the open menu is highlighted, without changing tab or rail widths", async ({ page }) => {
	await page.setViewportSize({ width: 1195, height: 900 })
	await page.goto("/features/self-hosted-geocoding")
	const features = page.getByRole("button", { name: "Features", exact: true })
	const developers = page.getByRole("button", { name: "Developers", exact: true })
	const featuresWidth = (await features.boundingBox())?.width
	const developersWidth = (await developers.boundingBox())?.width
	const borderColor = (element: HTMLElement | SVGElement) => getComputedStyle(element).borderBottomColor
	const transparent = "rgba(0, 0, 0, 0)"

	expect(await features.evaluate(borderColor)).not.toBe(transparent)
	await features.click()
	const featuresRailWidth = (await page.locator(".ss-megamenu--open .ss-megamenu-rail").boundingBox())?.width
	await developers.click()
	await expect(page.getByRole("region", { name: "Developers", exact: true })).toBeVisible()
	expect(await features.evaluate(borderColor)).toBe(transparent)
	expect(await developers.evaluate(borderColor)).not.toBe(transparent)
	expect((await features.boundingBox())?.width).toBe(featuresWidth)
	expect((await developers.boundingBox())?.width).toBe(developersWidth)
	expect((await page.locator(".ss-megamenu--open .ss-megamenu-rail").boundingBox())?.width).toBe(featuresRailWidth)

	await page.keyboard.press("Escape")
	expect(await features.evaluate(borderColor)).not.toBe(transparent)
	expect(await developers.evaluate(borderColor)).toBe(transparent)
})

test("the mobile drawer keeps the full feature inventory accessible", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto("/")
	await page.getByRole("button", { name: "Toggle navigation bar" }).click()
	const drawer = page.locator(".navbar-sidebar")
	await drawer.getByRole("button", { name: "Features", exact: true }).click()
	await expect(drawer.getByRole("link", { name: "Postal address formatting", exact: true })).toBeVisible()
	await expect(drawer.getByRole("link", { name: "Duplicate matching", exact: true })).toBeVisible()
	await expect(drawer.getByRole("link", { name: "Compatible HTTP APIs", exact: true })).toBeVisible()
	await expect(drawer.getByRole("link", { name: "All features", exact: true })).toHaveCount(0)
	await expect(page.locator('a[href="/about"]')).toHaveCount(0)
})
