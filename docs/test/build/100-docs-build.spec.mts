// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build-health check.
 *
 *   Runs the real production build (`docusaurus build`) and asserts it both succeeds
 *   and emits no warnings/errors.
 *   This includes Docusaurus's broken-anchor and broken-link warnings.
 *
 *   Those warnings surface during static-site generation rather than during typecheck or bundling.
 *
 *   This runs as the Playwright `build` project (see playwright.config.mts),
 *   building into a throwaway dir so it never clobbers the `build/` output the
 *   webServer produces and serves to the browser specs.
 *   Skipped automatically in remote-smoke mode (`MAILWOMAN_DEMO_URL` set).
 */

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { runFile } from "@mailwoman/core/scripting/process"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { expect, test } from "@playwright/test"
import { findAll, getAttributeValue, textContent } from "domutils"
import { parseDocument } from "htmlparser2"
import { resolvePath } from "path-ts"
import { TextSpliterator } from "spliterator"

/**
 * Docs/ workspace root — this file lives at docs/test/build/.
 */
const DOCS_ROOT = resolvePackagePath("@mailwoman/docs")

// Not `childEnv` from @mailwoman/core: importing workspace TypeScript pulls Playwright's loader into
// the module graph. It handles neither `.ts`-extension imports nor the project references behind
// them. The helper is a spread over process.env. Playwright loads this spec outside the repo's helpers.
// oxlint-disable-next-line sister-software/no-process-globals -- see above
const processEnv = process.env

/**
 * Build into a throwaway dir rather than the workspace `build/`.
 *
 * The Playwright webServer serves `build/` for the browser specs.
 * A health-check build there would clobber the served site.
 *
 * The directory sits inside the docs workspace because the server bundle requires
 * its externals, such as `isomorphic-dompurify`, at render time.
 * Node resolves them from a `node_modules` directory above the bundle.
 * A directory under the system temp root has none above it.
 */
const CHECK_OUT_DIR = resolvePath(DOCS_ROOT, "build-check")

/**
 * Lines Docusaurus prints for build problems, as opposed to informational output.
 *
 * We scan combined stdout+stderr for these markers rather than relying solely on exit code,
 * because broken-link warnings (the most common docs regression) are emitted as
 * `[warning]` without failing the build by default.
 */
const PROBLEM_MARKERS = [/\[ERROR\]/, /\[WARNING\]/, /Broken link/i, /Error: /]

async function assertMachineReadablePublishing(): Promise<void> {
	for (const route of ["index", "start", "pricing", "addresses/gb"]) {
		const html = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, `${route}.html`))
		const document = parseDocument(html)

		const meta = (key: string) =>
			findAll(
				(element) =>
					element.name === "meta" &&
					(getAttributeValue(element, "property") === key || getAttributeValue(element, "name") === key),
				document.children
			).map((element) => getAttributeValue(element, "content"))

		const expectedURL = `https://mailwoman.post/${route === "index" ? "" : route}`

		expect(meta("og:image"), route).toEqual(["https://mailwoman.post/img/social-card.jpg"])
		expect(meta("og:url"), route).toEqual([expectedURL])
		expect(meta("twitter:card"), route).toEqual(["summary_large_image"])
		expect(meta("color-scheme"), route).toEqual(["light dark"])

		const themeColors = findAll(
			(element) => element.name === "meta" && getAttributeValue(element, "name") === "theme-color",
			document.children
		).map((element) => ({
			content: getAttributeValue(element, "content"),
			media: getAttributeValue(element, "media"),
		}))

		expect(themeColors, route).toEqual([
			{ content: "#fcfcfd", media: "(prefers-color-scheme: light)" },
			{ content: "#11131f", media: "(prefers-color-scheme: dark)" },
		])

		const inlineScripts = findAll(
			(element) =>
				element.name === "script" &&
				getAttributeValue(element, "src") == null &&
				getAttributeValue(element, "type") !== "application/ld+json",
			document.children
		).map((element) => textContent(element))

		expect(inlineScripts, route).toHaveLength(1)
		expect(inlineScripts[0], route).not.toContain("__docusaurus-base-url-issue-banner")
		expect(inlineScripts[0], route).not.toContain("localStorage")

		const canonical = findAll(
			(element) => element.name === "link" && getAttributeValue(element, "rel") === "canonical",
			document.children
		)

		expect(
			canonical.map((element) => getAttributeValue(element, "href")),
			route
		).toEqual([expectedURL])

		const types = findAll(
			(element) => element.name === "script" && getAttributeValue(element, "type") === "application/ld+json",
			document.children
		).flatMap((element) => {
			const node = parseJSONStrict<{ "@type"?: string; "@graph"?: { "@type"?: string }[] }>(textContent(element))

			return (node["@graph"] ?? [node]).map((entry) => entry["@type"])
		})

		expect(types, route).toEqual(
			expect.arrayContaining(["WebSite", "Organization", "SoftwareApplication", "SoftwareSourceCode"])
		)

		if (route === "start" || route === "addresses/gb") {
			expect(types, route).toContain("TechArticle")
		}

		if (route === "pricing") {
			expect(types, route).toContain("Offer")
		}
	}

	const robots = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "robots.txt"))
	const sitemap = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "sitemap-index.xml"))
	const index = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "llms.txt"))
	const fullText = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "llms-full.txt"))
	const start = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "start.md"))
	const country = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "addresses/gb.md"))
	const pricing = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "pricing.md"))

	expect(robots).toContain("Sitemap: https://mailwoman.post/sitemap-index.xml")
	expect(sitemap).toContain("https://mailwoman.post/sitemap.xml")
	expect(sitemap).toContain("https://mailwoman.post/de/sitemap.xml")
	expect(index).toContain("https://mailwoman.post/start.md")
	expect(index).toContain("https://mailwoman.post/addresses/gb.md")
	expect(fullText.startsWith(index)).toBe(true)
	expect(start).toContain('import { createParser, decodeAsOutline } from "mailwoman"')
	expect(start).toContain("```ts")
	expect(start).toContain("**npm**")
	expect(start).not.toContain("Copy code to clipboard")
	expect(start).not.toMatch(/^Copy$/m)
	expect(start).not.toContain("Direct link to")
	expect(start).not.toContain("The process of decomposing a free-text postal address string")
	expect(country).toContain("What Mailwoman can look up")
	expect(country).toContain("Further reading")
	expect(pricing).toContain("Open source")
	expect(pricing).toContain("Commercial")
	expect(fullText).toContain("What Mailwoman can look up")
	expect(isFileSync(resolvePath(CHECK_OUT_DIR, "license/issued.md"))).toBe(false)

	const germanIndex = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "de/llms.txt"))
	const germanFullText = await readLocalTextFile(resolvePath(CHECK_OUT_DIR, "de/llms-full.txt"))

	expect(germanIndex).toContain("https://mailwoman.post/de/start.md")
	expect(germanFullText.startsWith(germanIndex)).toBe(true)
	expect(isFileSync(resolvePath(CHECK_OUT_DIR, "de/start.md"))).toBe(true)
	expect(isFileSync(resolvePath(CHECK_OUT_DIR, "de/addresses/gb.md"))).toBe(false)
}

test.describe("docs build", () => {
	// A cold production build is minutes rather than seconds — the project-level
	// timeout (see config) covers it.
	// This is a belt-and-braces guard for the single test body.
	test.setTimeout(600_000)

	test("completes with no warnings or errors", async () => {
		let stdout: string
		let stderr: string
		let failed = false

		try {
			const result = await runFile("yarn", ["build", "--out-dir", CHECK_OUT_DIR], {
				cwd: DOCS_ROOT,
				maxBuffer: 64 * 1024 * 1024,
				env: { ...processEnv, CI: "true" },
			})

			stdout = result.stdout
			stderr = result.stderr
		} catch (error) {
			failed = true
			const e = error as { stdout?: string; stderr?: string; message?: string }
			stdout = e.stdout ?? ""
			stderr = e.stderr ?? e.message ?? ""
		}

		const combined = `${stdout}\n${stderr}`

		const offending = TextSpliterator.from(combined)
			.filter((line) => PROBLEM_MARKERS.some((re) => re.test(line)))
			.toArray()

		expect(failed, `docusaurus build exited non-zero:\n${stderr}`).toBe(false)
		expect(offending, `build emitted warnings/errors:\n${offending.join("\n")}`).toEqual([])
		await assertMachineReadablePublishing()
	})
})
