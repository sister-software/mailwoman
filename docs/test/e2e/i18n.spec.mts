// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

const EXPECTED_LOCALE_LINKS = [
	{ lang: "en", href: "/" },
	{ lang: "de", href: "/de/" },
	{ lang: "es", href: "/es/" },
	{ lang: "fr", href: "/fr/" },
	{ lang: "it", href: "/it/" },
	{ lang: "pt-BR", href: "/pt-BR/" },
	{ lang: "ar", href: "/ar/" },
	{ lang: "zh-Hans", href: "/zh-Hans/" },
	{ lang: "zh-Hant", href: "/zh-Hant/" },
	{ lang: "ja", href: "/ja/" },
	{ lang: "ko", href: "/ko/" },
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

test("desktop language dropdown links to all 11 locales in reader-sorted localized format", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 })
	await page.goto("/")

	const dropdown = page.locator(".navbar .dropdown--right")
	await dropdown.hover()

	for (const { lang, href } of EXPECTED_LOCALE_LINKS) {
		const link = dropdown.locator(`a[lang="${lang}"]`)
		await expect(link).toHaveAttribute("href", href)
	}

	const orderedLangs = await dropdown
		.locator("a[lang]")
		.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("lang")))

	expect(orderedLangs[0]).toBe("en")
	expect(orderedLangs.slice(-4)).toEqual(["zh-Hans", "zh-Hant", "ja", "ko"])
	await expect(dropdown.locator('a[lang="ja"]')).toContainText("日本語 (Japanese)")
	await expect(dropdown.locator('a[lang="ko"]')).toContainText("한국어 (Korean)")
})

test("hydrates /start without React #418 even when browser Intl.DisplayNames uses Apple ICU phrasing", async ({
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

	// Font CDN omits CORS headers for ephemeral CI preview ports (localhost:<port>).
	await page.route("https://sister.mailwoman.post/**", (route) =>
		route.fulfill({
			status: 200,
			headers: { "access-control-allow-origin": "*" },
			contentType: "font/woff2",
			body: "",
		})
	)

	// Simulate Safari/JavaScriptCore Apple ICU display names that diverge from Node's V8 ICU.
	await page.addInitScript(() => {
		const originalOf = Intl.DisplayNames.prototype.of

		Intl.DisplayNames.prototype.of = function of(code: string) {
			const locale = this.resolvedOptions().locale

			if (locale.startsWith("en") && code === "zh-Hans") return "Chinese, Simplified"

			if (locale.startsWith("en") && code === "zh-Hant") return "Chinese, Traditional"

			if (locale.startsWith("es") && code === "es") return "Español"

			if (locale.startsWith("it") && code === "it") return "Italiano"

			if (locale.startsWith("pt") && code === "pt") return "Português"

			return originalOf.call(this, code)
		}
	})

	await page.goto("/start")
	await expect(page.locator("html")).toHaveAttribute("data-has-hydrated", "true")
	await expect(page.locator('link[rel="preconnect"][href="https://sister.mailwoman.post"]')).toHaveCount(1)
	await expect(page.locator('link[rel="preconnect"][href="https://public.sister.software"]')).toHaveCount(0)
	expect(consoleErrors).toEqual([])
	expect(pageErrors).toEqual([])
})

test("mobile language switcher opens in the drawer and navigates across locales", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto("/")
	await expect(page.locator("html")).toHaveAttribute("data-has-hydrated", "true")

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
		await expect(page.locator("html")).toHaveAttribute("data-has-hydrated", "true")

		await page.locator(".navbar__toggle").click()
		await expect(sidebar).toBeVisible()
		await sidebar.getByRole("button", { name: "他の言語", exact: true }).click()
		const englishLink = sidebar.locator('a[lang="en"]')
		await expect(englishLink).toBeVisible()
		await expect(englishLink).toHaveAttribute("href", "/")
		await expect(englishLink).toContainText("English (英語)")
		await englishLink.click()
		await expect(page).toHaveURL(/\/$/)
		await expect(page.locator("html")).toHaveAttribute("lang", "en")
	}
})

test("Japanese pages localize chrome, keep monospace code font, and render a compact single-line mobile banner", async ({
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
		await expect(page.locator("figure[data-landmark]")).toHaveAttribute("data-landmark", "Shibuya")

		// Interactive playground copy is localized rather than English fallback text.
		await expect(page.locator("#parser-playground")).not.toContainText("Test the address parser in your browser")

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

		// Verify Japanese prose uses CJK sans stack while code blocks preserve Fira Code monospace.
		const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
		expect(bodyFont).toContain("Hiragino Sans")

		const codeBlock = page.locator("pre code").first()
		await codeBlock.scrollIntoViewIfNeeded()
		await expect(codeBlock).toBeVisible()

		const codeFont = await codeBlock.evaluate((element) => getComputedStyle(element).fontFamily)
		expect(codeFont).toContain("Fira Code")
		expect(codeFont).not.toContain("Hiragino Sans")

		const declaredFiraFaces = await page.evaluate(() =>
			[...document.fonts].filter((face) => face.family.includes("Fira Code")).map((face) => face.family)
		)

		expect(declaredFiraFaces.length).toBeGreaterThan(0)

		await page.goto("/ja/start")
		await page.evaluate(() => document.fonts.ready)

		const inlineCode = page.locator(":not(pre) > code").first()
		await expect(inlineCode).toBeVisible()

		const inlineCodeFont = await inlineCode.evaluate((element) => getComputedStyle(element).fontFamily)
		expect(inlineCodeFont).toContain("Fira Code")
		expect(inlineCodeFont).not.toContain("Hiragino Sans")
		expect(failedAssets).toEqual([])
	} finally {
		await context.close()
	}
})

test("Arabic pages render RTL with zero negative letter-spacing, LTR code blocks, and no overflow", async ({
	page,
}) => {
	if (!(await hasBuiltLocale(page, "/ar/", "ar"))) {
		test.skip(true, "Arabic locale build is not present in docs/build")

		return
	}

	for (const viewport of [
		{ width: 1440, height: 900 },
		{ width: 390, height: 844 },
	]) {
		await page.setViewportSize(viewport)
		await page.goto("/ar/")
		await page.evaluate(() => document.fonts.ready)

		await expect(page.locator("html")).toHaveAttribute("lang", "ar")
		await expect(page.locator("html")).toHaveAttribute("dir", "rtl")
		await expect(page.locator("figure[data-landmark]")).toHaveAttribute("data-landmark", "مكتبة الإسكندرية")

		const headingLetterSpacing = await page
			.locator("h1")
			.first()
			.evaluate((el) => getComputedStyle(el).letterSpacing)

		expect(headingLetterSpacing === "0px" || headingLetterSpacing === "normal").toBe(true)

		const codeBlock = page.locator("pre code").first()
		await codeBlock.scrollIntoViewIfNeeded()

		const codeStyle = await codeBlock.evaluate((el) => {
			const style = getComputedStyle(el)

			return { fontFamily: style.fontFamily, direction: style.direction }
		})

		expect(codeStyle.fontFamily).toContain("Fira Code")
		expect(codeStyle.direction).toBe("ltr")
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
	}
})

test("Korean pages apply keep-all word breaking and start on the Korean hero stop", async ({ page }) => {
	if (!(await hasBuiltLocale(page, "/ko/", "ko"))) {
		test.skip(true, "Korean locale build is not present in docs/build")

		return
	}

	await page.setViewportSize({ width: 390, height: 844 })
	await page.goto("/ko/")
	await page.evaluate(() => document.fonts.ready)

	await expect(page.locator("html")).toHaveAttribute("lang", "ko")
	await expect(page.locator("figure[data-landmark]")).toHaveAttribute("data-landmark", "경복궁")

	const wordBreak = await page
		.locator("main p")
		.first()
		.evaluate((el) => getComputedStyle(el).wordBreak)

	expect(wordBreak).toBe("keep-all")

	const codeFont = await page
		.locator("pre code")
		.first()
		.evaluate((el) => getComputedStyle(el).fontFamily)

	expect(codeFont).toContain("Fira Code")
})
