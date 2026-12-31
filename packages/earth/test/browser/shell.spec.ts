// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Smoke-test application routes, query prefill and fake-runtime results.
 *
 *   Also check static deployment assets.
 *   The tests do not load model data.
 */

import { expect, test } from "@playwright/test"

test.describe("Mailwoman Earth shell", () => {
	test("/ renders the geocoder and the fake runtime completes a query", async ({ page }) => {
		await page.goto("/?q=90210&runtime=fake")

		await expect(page.locator("main[data-route='geocoder']")).toBeVisible()
		await expect(page.locator("#mw-pipeline-input")).toHaveValue("90210")

		// The input submits on Enter.
		// The magnifier icon has no click handler.
		await page.locator("#mw-pipeline-input").press("Enter")

		await expect(page.getByText("New York").first()).toBeVisible()
	})

	test("the footer carries the docs link and the commit the build was made from", async ({ page }) => {
		// This test uses the real runtime because the fake runtime can hide a missing commit link.
		// It blocks data downloads because the footer must render without them.
		await page.route("https://public.mailwoman.post/**", (route) => route.abort())

		await page.goto("/")

		const footer = page.locator("footer, .mw-map-footer").first()

		await expect(footer.getByRole("link", { name: "Developer Documentation" })).toHaveAttribute(
			"href",
			"https://mailwoman.post/docs"
		)

		const commit = footer.locator("a[href*='/commit/']")

		await expect(commit).toBeVisible()

		await expect(commit).toHaveAttribute(
			"href",
			/^https:\/\/github\.com\/sister-software\/mailwoman\/commit\/[0-9a-f]{40}$/
		)
	})

	test("/debug and /trace serve the app", async ({ page }) => {
		await page.goto("/debug?runtime=fake")
		await expect(page.locator("main[data-route='debug']")).toBeVisible()

		await page.goto("/trace?runtime=fake")
		await expect(page.locator("main[data-route='trace']")).toBeVisible()
	})

	test("an unknown path is the not-found view, served by the SPA fallback", async ({ page }) => {
		const response = await page.goto("/demo")

		expect(response?.status()).toBe(200)
		await expect(page.getByTestId("not-found")).toBeVisible()
	})

	test("build.json, the manifest and the service worker are static assets", async ({ request }) => {
		const build = await request.get("/build.json")
		expect(build.status()).toBe(200)

		const info = (await build.json()) as { app: string; revision: string; commit: string; buildTime: string }
		expect(info.app).toBe("mailwoman-earth")
		expect(info.revision.length).toBeGreaterThanOrEqual(7)
		expect(info.buildTime.endsWith("Z")).toBe(true)

		// The commit contains the full hash.
		// The revision contains its abbreviation.
		expect(info.commit).toHaveLength(40)
		expect(info.commit.startsWith(info.revision)).toBe(true)

		const manifest = await request.get("/manifest.webmanifest")
		expect(manifest.status()).toBe(200)
		expect(((await manifest.json()) as { id: string }).id).toBe("https://earth.mailwoman.post/")

		const worker = await request.get("/service-worker.js")
		expect(worker.status()).toBe(200)

		const rangeWorker = await request.get("/sqlite/range-worker.js")
		expect(rangeWorker.status()).toBe(200)
		expect(rangeWorker.headers()["cross-origin-embedder-policy"]).toBe("require-corp")

		const helperWorker = await request.get("/sqlite/fetch-helper.js")
		expect(helperWorker.status()).toBe(200)
		expect(helperWorker.headers()["cross-origin-embedder-policy"]).toBe("require-corp")
	})

	test("Earth runs cross-origin isolated with SharedArrayBuffer enabled", async ({ page }) => {
		await page.goto("/?runtime=fake")

		const isolation = await page.evaluate(() => ({
			crossOriginIsolated: globalThis.crossOriginIsolated,
			hasSharedArrayBuffer: typeof SharedArrayBuffer === "function",
		}))

		expect(isolation.crossOriginIsolated).toBe(true)
		expect(isolation.hasSharedArrayBuffer).toBe(true)
	})

	test("Earth declares light dark color-scheme and adapts surface and glass tokens to system appearance", async ({
		page,
	}) => {
		for (const scheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: scheme })
			await page.goto("/?runtime=fake")

			await expect(page.locator("html")).not.toHaveAttribute("data-theme")
			await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute("content", "light dark")

			await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toHaveAttribute(
				"content",
				"#f6f7fb"
			)

			await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute(
				"content",
				"#131423"
			)

			const styles = await page.evaluate(() => ({
				bodyBg: getComputedStyle(document.body).backgroundColor,
				searchBg: getComputedStyle(document.querySelector(".mw-map-searchbar")!).backgroundColor,
			}))

			if (scheme === "dark") {
				expect(styles.bodyBg).toBe("rgb(19, 20, 35)")
				expect(styles.searchBg).toBe("rgba(27, 30, 32, 0.86)")
			} else {
				expect(styles.bodyBg).toBe("rgb(246, 247, 251)")
				expect(styles.searchBg).toBe("rgba(246, 242, 241, 0.78)")
			}
		}

		// Explicit data-theme attribute overrides still switch the scheme regardless of OS appearance.
		await page.emulateMedia({ colorScheme: "light" })
		await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"))
		expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(19, 20, 35)")
	})
})
