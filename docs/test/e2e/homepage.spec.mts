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
