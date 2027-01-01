// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Vitest browser-mode config for `@mailwoman/react`.
 *
 *   Runs the component + hook tests in a real headless Chromium via the Playwright provider —
 *   DOM APIs (clipboard, timers, layout) are available there.
 *   These components run in the browser, so the tests run there.
 *
 *   Kept OUT of the repo-root `vitest.config.ts` sweep (that run excludes `react/**` test files),
 *   so this is the only entry that executes them.
 *
 *   WebGL via SwiftShader: `<MapCanvas>` (react-map-gl/maplibre) needs a WebGL context.
 *   Headless Chromium lacks by default.
 *
 *   The `--use-gl=angle --use-angle=swiftshader` flags (plus `--enable-unsafe-swiftshader`,
 *   required since Chromium began restricting software WebGL behind it) route GL through
 *   the bundled SwiftShader software rasterizer so the map mounts a real canvas offscreen.
 *   The MapCanvas test still guards the GL surface (asserts the component tree, canvas only if present)
 *   so it can't flake if a future Chromium drops software GL — see `map/canvas/MapCanvas.test.tsx`.
 */

import { isFile } from "@mailwoman/platform-node/fs/readers/stat"
import react from "@vitejs/plugin-react"
import { playwright } from "@vitest/browser-playwright"
import { resolvePath } from "path-ts"
import type { Plugin } from "vite"
import { configDefaults, defineConfig } from "vitest/config"

const here = import.meta.dirname
const packagePrefix = "@mailwoman/react/"

async function resolveSourceCandidate(base: string): Promise<string | null> {
	for (const candidate of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
		if (await isFile(candidate)) return candidate
	}

	return null
}

/**
 * Resolves `@mailwoman/react` exports and local `#*` imports to source files.
 *
 * Browser mode resolves package exports through `default` (`./out/*.js`).
 * V8 browser coverage then records 0% against `lib/`.
 *
 * This plugin restricts `#*` resolution to importers inside `packages/react`.
 */
function resolvePackageSource(): Plugin {
	const packageRoot = `${here}/`

	return {
		name: "mailwoman-react-source",
		enforce: "pre",
		async resolveId(source, importer) {
			if (source === "@mailwoman/react") {
				return resolvePath(here, "lib/index.ts")
			}

			if (source.startsWith(packagePrefix)) {
				const subpath = source.slice(packagePrefix.length)

				return resolveSourceCandidate(resolvePath(here, "lib", subpath))
			}

			if (source.startsWith("#") && importer?.startsWith(packageRoot)) {
				if (source.startsWith("#test/")) {
					return resolveSourceCandidate(resolvePath(here, "test", source.slice("#test/".length)))
				}

				return resolveSourceCandidate(resolvePath(here, "lib", source.slice(1)))
			}

			return null
		},
	}
}

export default defineConfig({
	plugins: [resolvePackageSource(), react()],
	test: {
		// On CI, emit a JUnit report so per-test durations and retries are uploadable as an artifact.
		reporters: process.env["CI"] ? ["default", ["junit", { outputFile: "test-results/junit.xml" }]] : ["default"], // oxlint-disable-line sister-software/no-process-globals -- Vitest loads this config outside the module graph
		include: ["**/*.test.ts", "**/*.test.tsx"],
		// Pure `*.node.test.ts` run under bare node via `vitest.node.config.ts`
		// (see `test:node`), not in the browser.
		// They prove the geometry/render-spec modules have no DOM/webgl/react-map-gl dependency.
		exclude: [...configDefaults.exclude, "**/*.node.test.ts"],
		setupFiles: ["./test/setup.ts"],
		browser: {
			enabled: true,
			provider: playwright({
				launchOptions: {
					args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
				},
			}),
			headless: true,
			instances: [{ browser: "chromium" }],
		},
	},
})
