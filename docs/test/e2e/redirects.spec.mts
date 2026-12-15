// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"

const REDIRECT_CASES: readonly [from: string, to: RegExp][] = [
	["/docs", /\/start$/],
	["/docs/start", /\/start$/],
	["/docs/guides", /\/guides$/],
	["/docs/guides/parse-in-browser", /\/guides\/parse-in-browser$/],
	["/docs/reference/data-and-locales", /\/reference\/data-and-locales$/],
	["/docs/tutorials/run-a-server", /\/tutorials\/run-a-server$/],
	["/docs/explanation/parsing", /\/explanation\/parsing$/],
]

for (const [from, to] of REDIRECT_CASES) {
	test(`redirects ${from} to its root doc path`, async ({ page }) => {
		await page.goto(from)
		await expect(page).toHaveURL(to)
		await expect(page.locator("article h1")).toBeVisible()
	})
}
