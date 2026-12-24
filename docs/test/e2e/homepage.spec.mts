// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

import { TourStops } from "../../src/components/HeroMap/tour.ts"

for (const width of [1440, 997, 390]) {
	test(`hero demo renders parsed spans and coordinates without overflow at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 })
		await page.emulateMedia({ reducedMotion: "reduce" })
		await page.goto("/")
		await page.evaluate(() => document.fonts.ready)

		const address = page.locator('[class*="heroIn_"]')
		const ribbon = page.getByTestId("hero-address-ribbon")

		await expect(address).toHaveAttribute("title", TourStops[0].query)
		await expect(page.locator('[class*="heroLandmarkName_"]')).toHaveText(TourStops[0].landmark)
		await expect(page.locator('[class*="heroOut_"]')).toContainText("40.7484, -73.9857")
		await expect(page.locator('[class*="heroRecorded_"]')).toHaveCount(0)
		await expect(page.locator("#hero-query")).toHaveCount(0)

		for (const span of TourStops[0].spans) {
			await expect(ribbon).toContainText(span.tag)
		}

		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
	})
}

test("hero demo cycles through country, parsed spans, containing places, and coordinates on mobile without loading map tiles", async ({
	page,
}) => {
	const tileRequests: string[] = []

	page.on("request", (request) => {
		if (request.url().startsWith("https://tiles.mailwoman.post/")) {
			tileRequests.push(request.url())
		}
	})

	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto("/")
	await page.evaluate(() => document.fonts.ready)

	const demo = page.locator("figure[data-phase]")
	await expect(demo).toHaveAttribute("data-phase", /^(country|parsed)$/)
	await expect(demo).toHaveAttribute("data-phase", "parsed", { timeout: 6000 })
	await expect(page.getByTestId("hero-address-ribbon")).toContainText("house_number")
	await expect(demo).toHaveAttribute("data-phase", "place", { timeout: 6000 })
	await expect(demo).toContainText("New York")
	await expect(demo).toHaveAttribute("data-phase", "resolved", { timeout: 8000 })
	await expect(page.locator('[class*="heroOut_"]')).toContainText("40.7484, -73.9857")
	expect(tileRequests).toEqual([])
})

test("coverage section switches modes and region presets, omits the table, and handles offline tiles", async ({
	page,
}) => {
	const pageErrors: Error[] = []
	page.on("pageerror", (error) => pageErrors.push(error))
	await page.route("https://tiles.mailwoman.post/**", (route) => route.abort())
	await page.route("https://public.mailwoman.post/**", (route) => route.abort())

	await page.setViewportSize({ width: 1440, height: 900 })
	await page.emulateMedia({ reducedMotion: "reduce" })
	await page.goto("/")

	const heading = page.getByRole("heading", { name: "Will it work on your addresses?" })
	await heading.scrollIntoViewIfNeeded()
	await expect(heading).toBeVisible()

	const osmButton = page.getByRole("button", { name: "With OpenStreetMap" })
	const openDataButton = page.getByRole("button", { name: "Open data only" })
	const parsingButton = page.getByRole("button", { name: "Address parsing" })

	await expect(osmButton).toHaveAttribute("aria-pressed", "true")
	await openDataButton.click()
	await expect(openDataButton).toHaveAttribute("aria-pressed", "true")
	await parsingButton.click()
	await expect(parsingButton).toHaveAttribute("aria-pressed", "true")
	await osmButton.click()

	const europeButton = page.getByRole("button", { name: "Europe" })
	await europeButton.click()
	await expect(europeButton).toHaveAttribute("aria-pressed", "true")

	const coverageSection = page.locator("section", { has: heading })
	await expect(coverageSection.locator("table")).toHaveCount(0)
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
	expect(pageErrors).toEqual([])
})

test("how a lookup works compares a typical geocoder against Mailwoman and opens technical view", async ({ page }) => {
	const pageErrors: Error[] = []
	page.on("pageerror", (error) => pageErrors.push(error))
	await page.route("https://tiles.mailwoman.post/**", (route) => route.abort())
	await page.route("https://public.mailwoman.post/**", (route) => route.abort())

	await page.setViewportSize({ width: 1440, height: 900 })
	await page.emulateMedia({ reducedMotion: "reduce" })
	await page.goto("/")

	const heading = page.getByRole("heading", { name: "How a lookup works" })
	await heading.scrollIntoViewIfNeeded()
	await expect(heading).toBeVisible()

	const section = page.locator("section", { has: heading })
	const comparison = section.getByTestId("lookup-comparison")
	await expect(comparison.getByRole("heading", { name: "Word-by-word rules" })).toBeVisible()
	await expect(comparison.getByRole("heading", { name: "Whole-address lookup" })).toBeVisible()

	// Default preset displays the chosen reading and verified coordinates.
	await expect(comparison.getByText("Chosen", { exact: true })).toBeVisible()
	await expect(comparison.getByText("City + State", { exact: true })).toBeVisible()
	await expect(comparison.getByText("27.7676, -82.6403")).toBeVisible()

	// Switch to the comma-free German street preset and verify coordinate and vertical flow update.
	await comparison.getByRole("button", { name: "German street" }).click()
	await expect(comparison.getByText("52.5269, 13.5975")).toBeVisible()
	await expect(comparison.getByRole("img", { name: /Vertical decode flow for Straußstraße 27/ })).toBeVisible()

	// Expand the opt-in technical view and verify the DP transition table renders.
	await comparison.getByRole("button", { name: "Technical view" }).click()
	await expect(comparison.getByTestId("viterbi-trellis").locator("table")).toHaveCount(1)

	// Narrow mobile viewports hide the competitor column to keep focus on Mailwoman.
	await page.setViewportSize({ width: 390, height: 844 })
	await expect(comparison.getByRole("heading", { name: "Word-by-word rules" })).toBeHidden()
	await expect(comparison.getByRole("heading", { name: "Whole-address lookup" })).toBeVisible()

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
