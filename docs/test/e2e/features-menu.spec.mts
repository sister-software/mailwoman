// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

for (const width of [1440, 1195, 997]) {
	test(`Features opens a horizontal-tab modal dialog with descriptions and showcase at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 900 })
		await page.goto("/guides/handle-po-boxes")
		await page.getByRole("button", { name: "Features", exact: true }).click()

		const menu = page.getByRole("dialog", { name: "Features", exact: true })
		await expect(menu).toBeVisible()
		const isModal = await menu.evaluate((element) => element instanceof HTMLDialogElement && element.matches(":modal"))
		expect(isModal).toBe(true)
		await expect(menu.getByRole("link", { name: "All features", exact: true })).toHaveCount(0)

		const tablist = menu.getByRole("tablist", { name: "Features sections", exact: true })
		const parsingTab = tablist.getByRole("tab", { name: "Parsing & geocoding", exact: true })
		const processingTab = tablist.getByRole("tab", { name: "Record processing", exact: true })
		const deploymentTab = tablist.getByRole("tab", { name: "Deployment & integration", exact: true })

		// Horizontal tab layout: every tab sits on the same row rather than a vertical rail.
		const parsingBox = await parsingTab.boundingBox()
		const processingBox = await processingTab.boundingBox()
		const deploymentBox = await deploymentTab.boundingBox()

		if (!parsingBox || !processingBox || !deploymentBox) {
			throw new Error("Expected visible bounds for all horizontal feature tabs")
		}

		expect(Math.abs(parsingBox.y - processingBox.y)).toBeLessThanOrEqual(2)
		expect(Math.abs(processingBox.y - deploymentBox.y)).toBeLessThanOrEqual(2)
		expect(processingBox.x).toBeGreaterThan(parsingBox.x)
		expect(deploymentBox.x).toBeGreaterThan(processingBox.x)

		// Pointer hover over an inactive tab doesn't switch sections.
		await processingTab.hover()
		await expect(parsingTab).toHaveAttribute("aria-selected", "true")
		await expect(processingTab).toHaveAttribute("aria-selected", "false")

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

		// Tab clicks and arrow keys switch panels without shifting tab widths or font weight.
		const initialFontWeight = await parsingTab.evaluate((element) => getComputedStyle(element).fontWeight)
		await processingTab.click()
		await expect(processingTab).toHaveAttribute("aria-selected", "true")
		await expect(menu.getByRole("link", { name: "Duplicate matching", exact: true })).toBeVisible()
		expect((await parsingTab.boundingBox())?.width).toBe(parsingBox.width)
		expect(await parsingTab.evaluate((element) => getComputedStyle(element).fontWeight)).toBe(initialFontWeight)

		await page.keyboard.press("ArrowRight")
		await expect(deploymentTab).toHaveAttribute("aria-selected", "true")
		await expect(menu.getByRole("link", { name: "Compatible HTTP APIs", exact: true })).toBeVisible()

		await page.keyboard.press("Home")
		await expect(parsingTab).toHaveAttribute("aria-selected", "true")
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

		await menu.getByRole("link", { name: "Postal address formatting", exact: true }).click()
		await expect(page.getByRole("heading", { name: /^Postal address formatting/ })).toBeVisible()
		await expect(menu).toHaveCount(0)
	})
}

test("scrolling inside an overflowing mega menu does not scroll the page, and scrolled pages align with no gap", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 600 })
	await page.goto("/guides/handle-po-boxes")

	// Scroll down past the collapsible top navbar row so only the sticky category row remains visible.
	await page.evaluate(() => window.scrollTo(0, 320))
	const scrollBefore = await page.evaluate(() => window.scrollY)
	expect(scrollBefore).toBeGreaterThanOrEqual(200)

	const navbarBottom = await page.locator(".navbar").evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
	await page.getByRole("button", { name: "Compare", exact: true }).click()

	const menu = page.getByRole("dialog", { name: "Compare", exact: true })
	await expect(menu).toBeVisible()

	// The modal dialog sits flush against the sticky navbar's current bottom edge with no gap.
	const dialogTop = await menu.evaluate((el) => Math.round(el.getBoundingClientRect().top))
	expect(Math.abs(dialogTop - navbarBottom)).toBeLessThanOrEqual(1)

	const body = menu.locator(".mw-megamenu-body")
	const bodyBox = await body.boundingBox()

	if (!bodyBox) {
		throw new Error("Expected visible bounds for the Compare mega-menu body")
	}

	// Wheel-scrolling inside the mega menu scrolls its body (when overflowing) and never moves window.scrollY.
	await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2)
	await page.mouse.wheel(0, 1200)
	await page.mouse.wheel(0, 1200)

	expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore)
	expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
	expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)

	// Close button dismisses the modal and restores focus to the trigger button.
	await menu.getByRole("button", { name: "Close Compare menu", exact: true }).click()
	await expect(menu).toHaveCount(0)
	await expect(page.getByRole("button", { name: "Compare", exact: true })).toBeFocused()
})

test("switching between navbar menus highlights only the open menu, groups Developers subsections, and Escape restores focus", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1195, height: 900 })
	await page.goto("/features/self-hosted-geocoding")

	const features = page.getByRole("button", { name: "Features", exact: true })
	const developers = page.getByRole("button", { name: "Developers", exact: true })
	const featuresWidth = (await features.boundingBox())?.width
	const developersBox = await developers.boundingBox()
	const borderColor = (element: HTMLElement | SVGElement) => getComputedStyle(element).borderBottomColor
	const transparent = "rgba(0, 0, 0, 0)"

	if (!developersBox) {
		throw new Error("Expected visible bounds for the Developers tab")
	}

	expect(await features.evaluate(borderColor)).not.toBe(transparent)
	await features.click()
	await expect(page.getByRole("dialog", { name: "Features", exact: true })).toBeVisible()

	// A click on another navbar tab while a modal menu is open switches directly to that menu.
	await page.mouse.click(developersBox.x + developersBox.width / 2, developersBox.y + developersBox.height / 2)
	const developersDialog = page.getByRole("dialog", { name: "Developers", exact: true })
	await expect(developersDialog).toBeVisible()

	expect(await features.evaluate(borderColor)).toBe(transparent)
	expect(await developers.evaluate(borderColor)).not.toBe(transparent)
	expect((await features.boundingBox())?.width).toBe(featuresWidth)
	expect((await developers.boundingBox())?.width).toBe(developersBox.width)

	// Developers groups nested How-to guides under a single horizontal tab with titled subsections.
	const howToTab = developersDialog.getByRole("tab", { name: "How-to guides", exact: true })
	await howToTab.click()
	await expect(howToTab).toHaveAttribute("aria-selected", "true")

	await expect(
		developersDialog.getByRole("heading", { name: "Plan and test an integration", exact: true })
	).toBeVisible()

	await expect(developersDialog.getByRole("heading", { name: "Connect and deploy", exact: true })).toBeVisible()

	await page.keyboard.press("Escape")
	await expect(developersDialog).toHaveCount(0)
	await expect(developers).toBeFocused()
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
