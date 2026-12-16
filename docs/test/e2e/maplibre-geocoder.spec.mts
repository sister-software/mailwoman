// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

for (const theme of ["light", "dark"] as const) {
	test(`maplibre geocoder guide renders and supports ARIA combobox keyboard navigation in ${theme} mode`, async ({
		page,
	}) => {
		const consoleErrors: string[] = []
		const pageErrors: string[] = []

		page.on("console", (msg) => {
			if (msg.type() === "error") {
				consoleErrors.push(msg.text())
			}
		})

		page.on("pageerror", (error) => {
			pageErrors.push(error.message)
		})

		// Third-party font CDN omits CORS headers for ephemeral CI preview ports (localhost:<port>).
		await page.route("https://public.sister.software/**", (route) =>
			route.fulfill({
				status: 200,
				headers: { "access-control-allow-origin": "*" },
				contentType: "font/woff2",
				body: "",
			})
		)

		await page.setViewportSize({ width: 1280, height: 900 })
		await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })

		await page.addInitScript((mode) => {
			localStorage.setItem("theme", mode)
		}, theme)

		await page.goto("/guides/maplibre-geocoder")
		await expect(page.locator("html")).toHaveAttribute("data-theme", theme)

		const demo = page.getByTestId("maplibre-geocoder-demo")
		await expect(demo).toBeVisible()

		const combobox = demo.getByRole("combobox")
		await expect(combobox).toBeVisible()
		await expect(combobox).toHaveAttribute("aria-expanded", "false")

		// Verify theme CSS variables took effect in light vs dark mode.
		const inputWrapBg = await demo
			.locator(".mw-geocoder-input-wrap")
			.evaluate((el) => getComputedStyle(el).backgroundColor)

		if (theme === "dark") {
			expect(inputWrapBg).toContain("24, 24, 27")
		} else {
			expect(inputWrapBg).toContain("255, 255, 255")
		}

		// Type query and verify debounced suggestions listbox opens.
		await combobox.fill("Downing")
		await expect(combobox).toHaveAttribute("aria-expanded", "true")

		const listbox = demo.getByRole("listbox")
		await expect(listbox).toBeVisible()

		const firstOption = listbox.getByRole("option").first()
		await expect(firstOption).toContainText("10 Downing Street")

		// Navigate with ArrowDown and select with Enter.
		await combobox.press("ArrowDown")
		await expect(firstOption).toHaveAttribute("aria-selected", "true")
		await expect(combobox).toHaveAttribute("aria-activedescendant", (await firstOption.getAttribute("id"))!)

		await combobox.press("Enter")
		await expect(combobox).toHaveAttribute("aria-expanded", "false")
		await expect(demo).toContainText("10 Downing Street, London, SW1A 2AA, GB")
		await expect(demo).toContainText("source: os:open-uprn")

		// Escape clears the input once the dropdown is closed.
		await combobox.press("Escape")
		await expect(combobox).toHaveValue("")

		expect(consoleErrors).toEqual([])
		expect(pageErrors).toEqual([])
	})
}
