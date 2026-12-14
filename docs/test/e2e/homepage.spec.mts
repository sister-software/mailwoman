// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

import { TourStops } from "../../src/components/HeroMap/tour.ts"

for (const width of [1440, 997, 390]) {
	test(`hero addresses truncate without resizing the card at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 })
		await page.emulateMedia({ reducedMotion: "reduce" })
		await page.goto("/")
		await page.evaluate(() => document.fonts.ready)

		const card = page.locator('[class*="heroPanel_"]')
		const address = page.locator('[class*="heroIn_"]')
		await expect(address).toHaveAttribute("title", TourStops[0].query)
		await expect(page.locator('[class*="heroRecorded_"]')).toHaveCount(0)
		const initial = await card.boundingBox()
		expect(initial).not.toBeNull()

		// Exercise the layout independently of remote map tiles and the tour timer.
		for (const stop of TourStops) {
			await address.evaluate((element, query) => {
				element.textContent = query
			}, stop.query)

			const bounds = await card.boundingBox()
			expect(bounds?.width).toBe(initial?.width)
			expect(bounds?.height).toBe(initial?.height)

			expect(
				await address.evaluate((element) => {
					const style = getComputedStyle(element)

					return [style.whiteSpace, style.overflowX, style.textOverflow]
				})
			).toEqual(["nowrap", "hidden", "ellipsis"])
		}

		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
	})
}

test("coverage section switches modes, focuses countries, and handles offline tiles without errors", async ({
	page,
}) => {
	const pageErrors: Error[] = []
	page.on("pageerror", (error) => pageErrors.push(error))
	await page.route("https://tiles.mailwoman.post/**", (route) => route.abort())
	await page.route("https://public.mailwoman.post/**", (route) => route.abort())

	await page.setViewportSize({ width: 1440, height: 900 })
	await page.emulateMedia({ reducedMotion: "reduce" })
	await page.goto("/")

	const heading = page.getByRole("heading", { name: "Coverage by country" })
	await heading.scrollIntoViewIfNeeded()
	await expect(heading).toBeVisible()

	const supportButton = page.getByRole("button", { name: "Support targets" })
	const ceilingButton = page.getByRole("button", { name: "Geocoding ceiling" })
	const familiarityButton = page.getByRole("button", { name: "Parser familiarity" })

	await expect(supportButton).toHaveAttribute("aria-pressed", "true")
	await ceilingButton.click()
	await expect(ceilingButton).toHaveAttribute("aria-pressed", "true")
	await familiarityButton.click()
	await expect(familiarityButton).toHaveAttribute("aria-pressed", "true")
	await supportButton.click()

	const franceRow = page.getByRole("button", { name: /France/ })
	await franceRow.click()
	await expect(franceRow).toHaveAttribute("aria-pressed", "true")
	await expect(page.getByText(/Focused coverage map on France/)).toBeAttached()
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
	expect(pageErrors).toEqual([])
})

test("coverage section offers opt-in map loading on narrow mobile viewports", async ({ page }) => {
	await page.route("https://tiles.mailwoman.post/**", (route) => route.abort())
	await page.route("https://public.mailwoman.post/**", (route) => route.abort())

	await page.setViewportSize({ width: 390, height: 844 })
	await page.emulateMedia({ reducedMotion: "reduce" })
	await page.goto("/")

	const optIn = page.getByRole("button", { name: "Load interactive map" })
	await optIn.scrollIntoViewIfNeeded()
	await expect(optIn).toBeVisible()
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
