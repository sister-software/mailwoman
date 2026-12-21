// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Playwright configuration for the docs site's build-health check. The browser suite for the geocoder lives with
 *   the app in `packages/earth`; what remains here asserts that `docusaurus build` succeeds with no warnings or
 *   errors.
 * @see https://playwright.dev/docs/test-configuration
 */

import { findDisparatePort } from "@mailwoman/docs/scripts/find-free-port"
import { defineConfig } from "@playwright/test"

// Playwright loads this file with its own loader. The loader walks up from every import to find a tsconfig.
// An import of `$public` from @mailwoman/core adds core/tsconfig.json to that walk. Playwright
// handles neither of the things it relies on — a package-name `extends` resolved from hoisted
// node_modules, nor directory-style `references` ("../codex", which TypeScript reads as
// "../codex/tsconfig.json"). Node and tsc accept both forms. This loader chokes
// before it ever reads the `tsconfig` option below.
//
// So this file reads the one variable it needs directly, the same carve-out the run-docs skill driver
// takes for the same reason: an external runner loads it before the repo's helpers are reachable.
// oxlint-disable-next-line sister-software/no-process-globals -- see above. Playwright loads this outside the module graph
const env = process.env

const CI = !!env.CI

// oxlint-disable-next-line sister-software/no-process-globals -- the same carve-out: the selected projects are Playwright's argv
const argv = process.argv

const projectFlags = argv.flatMap((arg, index) =>
	arg === "--project" ? [argv[index + 1]] : arg.startsWith("--project=") ? [arg.slice("--project=".length)] : []
)

const SEARCH_ONLY = projectFlags.length > 0 && projectFlags.every((name) => name === "search")

/**
 * The environment variable that passes the search server's port from the main process to the test workers.
 *
 * Playwright evaluates this file again in every worker process.
 * A worker's argv holds no `--project` flag, so without the variable it would compute
 * port 7770 and test whatever else listens there, such as a dev server.
 *
 * A worker inherits the main process's environment, so the port chosen here reaches it.
 */
const SEARCH_PORT_VARIABLE = "MAILWOMAN_DOCS_SEARCH_PORT"

const SEARCH_PORT = env[SEARCH_PORT_VARIABLE]
	? Number(env[SEARCH_PORT_VARIABLE])
	: SEARCH_ONLY && CI
		? await findDisparatePort()
		: 7770

env[SEARCH_PORT_VARIABLE] = String(SEARCH_PORT)

const SEARCH_ORIGIN = `http://localhost:${SEARCH_PORT}`

export default defineConfig({
	testDir: "./test/build",
	forbidOnly: CI,
	retries: 0,
	workers: 1,
	// The production build can take a few minutes from a cold cache.
	timeout: 600_000,
	reporter: CI
		? [
				["github"],
				["html", { open: "never", outputFolder: "playwright-report" }],
				["json", { outputFile: "playwright-report/results.json" }],
			]
		: [
				["list", { printSteps: true }],
				["html", { open: "never" }],
			],
	projects: [
		{ name: "build" },
		// The search suite drives the production build in `docs/build`, served by the web server below.
		{
			name: "search",
			testDir: "./test/e2e",
			timeout: 30_000,
			use: { baseURL: SEARCH_ORIGIN },
		},
	],
	// Playwright's web server is configuration-wide, and the `build` project writes `docs/build`
	// rather than reading it, so the server starts only when the run selects only the `search` project.
	// A running `yarn workspace @mailwoman/docs serve` is reused.
	webServer: SEARCH_ONLY
		? {
				command: `yarn wrangler dev --local --ip 127.0.0.1 --port ${SEARCH_PORT} --infer-origin-from-routes=false`,
				url: SEARCH_ORIGIN,
				reuseExistingServer: !CI,
				timeout: 60_000,
			}
		: undefined,
})
