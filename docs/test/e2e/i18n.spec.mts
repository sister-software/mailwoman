// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

const EXPECTED_LOCALE_LINKS = [
	{ lang: "en", href: "/" },
	{ lang: "de", href: "/de/" },
	{ lang: "fr", href: "/fr/" },
	{ lang: "es", href: "/es/" },
	{ lang: "ja", href: "/ja/" },
] as const

async function hasBuiltLocale(
	page: import("@playwright/test").Page,
	path: string,
	expectedLang: string
): Promise<boolean> {
	const response = await page.request.get(path)

	if (!response.ok()) return false

	const html = await response.text()

	return new RegExp(`<html[^>]+lang=["']?${expectedLang}\\b`).test(html)
}

test("desktop language dropdown links to every configured locale base URL", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 })
	await page.goto("/")

	const dropdown = page.locator(".navbar .dropdown--right")
	await dropdown.hover()

	for (const { lang, href } of EXPECTED_LOCALE_LINKS) {
		const link = dropdown.locator(`a[lang="${lang}"]`)
		await expect(link).toHaveAttribute("href", href)
	}
})

test("mobile language switcher opens in the drawer and navigates across locales", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto("/")

	await page.locator(".navbar__toggle").click()
	const sidebar = page.locator(".navbar-sidebar")
	await expect(sidebar).toBeVisible()

	const languagesToggle = sidebar.getByRole("button", { name: "Languages", exact: true })
	await expect(languagesToggle).toBeVisible()
	await languagesToggle.click()

	for (const { lang, href } of EXPECTED_LOCALE_LINKS) {
		const link = sidebar.locator(`a[lang="${lang}"]`)
		await expect(link).toBeVisible()
		await expect(link).toHaveAttribute("href", href)
	}

	if (await hasBuiltLocale(page, "/ja/", "ja")) {
		await sidebar.locator('a[lang="ja"]').click()
		await expect(page).toHaveURL(/\/ja\/?$/)
		await expect(page.locator("html")).toHaveAttribute("lang", "ja")

		await page.locator(".navbar__toggle").click()
		await expect(sidebar).toBeVisible()
		await sidebar.getByRole("button", { name: "他の言語", exact: true }).click()
		const englishLink = sidebar.locator('a[lang="en"]')
		await expect(englishLink).toBeVisible()
		await expect(englishLink).toHaveAttribute("href", "/")
		await englishLink.click()
		await expect(page).toHaveURL(/\/$/)
		await expect(page.locator("html")).toHaveAttribute("lang", "en")
	}
})

test("Japanese pages keep monospace code font and render a compact single-line mobile locale banner", async ({
	browser,
}) => {
	const context = await browser.newContext({
		locale: "en-US",
		viewport: { width: 390, height: 844 },
	})

	const page = await context.newPage()
	const failedAssets: string[] = []

	page.on("response", (response) => {
		if (response.status() >= 400 && response.url().includes("/assets/")) {
			failedAssets.push(`${response.status()} ${response.url()}`)
		}
	})

	try {
		if (!(await hasBuiltLocale(page, "/ja/", "ja"))) {
			test.skip(true, "Japanese locale build is not present in docs/build")

			return
		}

		await page.goto("/ja/")
		await page.evaluate(() => document.fonts.ready)

		// The Japanese homepage starts on the Shibuya hero example rather than the English default.
		const heroAddress = page.locator('[class*="heroIn_"]')
		await expect(heroAddress).toHaveAttribute("title", "〒150-0043 東京都渋谷区道玄坂1丁目")
		await expect(page.locator('[class*="heroLandmarkName_"]')).toHaveText("Shibuya")

		// The locale suggestion banner keeps the switch link on the left and a single-line Dismiss button on the right.
		const banner = page.getByRole("region", { name: /This page is also available in English/i })
		await expect(banner).toBeVisible()
		await expect(banner).not.toContainText("This page is also available in")

		const switchLink = banner.getByRole("link", { name: "Switch to English" })
		const dismissButton = banner.getByRole("button", { name: "Dismiss" })
		await expect(switchLink).toHaveAttribute("href", "/")
		await expect(dismissButton).toBeVisible()

		const linkBox = await switchLink.boundingBox()
		const dismissBox = await dismissButton.boundingBox()

		if (!linkBox || !dismissBox) {
			throw new Error("Expected visible bounds for banner link and dismiss button")
		}

		expect(dismissBox.x).toBeGreaterThan(linkBox.x + linkBox.width)
		expect(dismissBox.height).toBeLessThan(38)

		expect(
			await dismissButton.evaluate((element) => {
				const style = getComputedStyle(element)

				return style.whiteSpace
			})
		).toBe("nowrap")

		await dismissButton.click()
		await expect(banner).toHaveCount(0)

		// Verify Japanese prose uses CJK sans stack while code blocks load and render Fira Code monospace.
		const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
		expect(bodyFont).toContain("Hiragino Sans")

		const codeBlock = page.locator("pre code").first()
		await codeBlock.scrollIntoViewIfNeeded()
		await expect(codeBlock).toBeVisible()

		const codeFont = await codeBlock.evaluate((element) => getComputedStyle(element).fontFamily)
		expect(codeFont).toContain("Fira Code")
		expect(codeFont).not.toContain("Hiragino Sans")

		const inlineCode = page.locator(":not(pre) > code").first()
		const inlineCodeFont = await inlineCode.evaluate((element) => getComputedStyle(element).fontFamily)
		expect(inlineCodeFont).toContain("Fira Code")
		expect(inlineCodeFont).not.toContain("Hiragino Sans")

		const declaredFiraFaces = await page.evaluate(() =>
			[...document.fonts].filter((face) => face.family.includes("Fira Code")).map((face) => face.family)
		)

		expect(declaredFiraFaces.length).toBeGreaterThan(0)
		expect(failedAssets).toEqual([])
	} finally {
		await context.close()
	}
})
