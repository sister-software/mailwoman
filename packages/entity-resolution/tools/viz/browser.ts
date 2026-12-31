// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * This module configures the shared browser for Plotly and MapLibre rendering.
 *
 * SwiftShader supplies WebGL without a hardware GPU.
 * Each caller owns navigation, readiness checks, and screenshots.
 */

import { chromium, type Page } from "playwright"

/**
 * Options for {@linkcode withChromiumPage}.
 */
export interface ChromiumPageOptions {
	viewport: { width: number; height: number }
}

/**
 * Launch headless Chromium (SwiftShader WebGL), open one page at `deviceScaleFactor: 2`,
 * collect console + page errors, run `fn`, and dispose the browser.
 *
 * The callback owns navigation, waits and the screenshot.
 */
export async function withChromiumPage<T>(
	options: ChromiumPageOptions,
	fn: (page: Page) => Promise<T>
): Promise<{ result: T; consoleErrors: string[] }> {
	const browser = await chromium.launch({
		headless: true,
		args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
	})

	try {
		const context = await browser.newContext({ viewport: options.viewport, deviceScaleFactor: 2 })
		const page = await context.newPage()
		const consoleErrors: string[] = []

		page.on("console", (msg) => {
			if (msg.type() === "error") {
				consoleErrors.push(msg.text())
			}
		})

		page.on("pageerror", (error) => {
			consoleErrors.push(error.message)
		})

		const result = await fn(page)

		return { result, consoleErrors }
	} finally {
		await browser.close()
	}
}
