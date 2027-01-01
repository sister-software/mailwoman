// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Enforce that each test sits beside the module it covers.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { readWorkspaceDirectories } from "@mailwoman/platform-node/repo/workspaces"
import { dirname, relative, resolvePath, sep } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"
import { trackedSourcePaths } from "#repo-health/tracked-sources"

const vitestTestPattern = /\.test\.(?:tsx?|mts)$/u
const playwrightSpecPattern = /\.spec\.(?:tsx?|mts)$/u
const moduleSourcePattern = /\.(?:ts|tsx|mts|js|mjs)$/u

/**
 * The Playwright config files a workspace may hold, one per extension.
 *
 * A workspace without `type: module`, such as docs, writes its config as `.mts`.
 */
const playwrightConfigNames = ["playwright.config.ts", "playwright.config.mts"]

/**
 * Playwright suites under `test/` in a workspace that has a Playwright config.
 *
 * `browser` holds page specs, `build` holds a build-health project and `e2e` holds shared fixtures.
 */
const playwrightSuites = new Set(["browser", "build", "e2e"])

/**
 * The `test-layout` check.
 *
 * A Vitest file (`<name>.test.ts`) sits beside the module it covers.
 * The `.integration.test.ts` and `.full.test.ts` suffixes select the slow and full suites.
 *
 * A Playwright spec (`<name>.spec.ts`) sits under `test/{browser,build,e2e}/`.
 * Only a workspace with a `playwright.config.ts` holds one.
 */
export const testLayoutCheck: RepoCheck = {
	id: "test-layout",
	description: "Each test sits beside the module it covers; Playwright specs sit under test/{browser,build,e2e}/.",
	async run(context) {
		const root = context.repoRoot
		const diagnostics: Diagnostic[] = []
		const sources = await trackedSourcePaths(context, { existingOnly: true })
		const moduleDirectories = new Set<string>()

		for (const filePath of sources) {
			if (!moduleSourcePattern.test(filePath) || vitestTestPattern.test(filePath)) continue

			if (playwrightSpecPattern.test(filePath) || filePath.endsWith(".d.ts")) continue

			moduleDirectories.add(dirname(filePath))
		}

		for (const workspace of await readWorkspaceDirectories(root)) {
			const workspaceRoot = resolvePath(root, workspace)

			const configPresence = await Promise.all(
				playwrightConfigNames.map((name) => pathExists(resolvePath(workspaceRoot, name)))
			)

			const runsPlaywright = configPresence.some(Boolean)

			for (const filePath of sources) {
				if (!filePath.startsWith(`${workspaceRoot}/`)) continue

				const file = relative(root, filePath)

				if (vitestTestPattern.test(filePath)) {
					if (!moduleDirectories.has(dirname(filePath))) {
						diagnostics.push({
							severity: DiagnosticSeverity.Error,
							message: "a test belongs beside the module it covers; this directory holds no module",
							file,
							line: null,
							details: null,
						})
					}

					continue
				}

				if (playwrightSpecPattern.test(filePath)) {
					const [top, suite] = relative(workspaceRoot, filePath).split(sep)

					if (!runsPlaywright || top !== "test" || !playwrightSuites.has(suite ?? "")) {
						diagnostics.push({
							severity: DiagnosticSeverity.Error,
							message: runsPlaywright
								? "a Playwright spec belongs under test/{browser,build,e2e}/"
								: "a .spec.ts file needs a playwright.config.ts in its workspace; a Vitest file is named .test.ts",
							file,
							line: null,
							details: null,
						})
					}
				}
			}
		}

		return diagnostics
	},
}
