// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import { readmeI18nCheck, renderLanguageBar } from "#repo-health/checks/readme-i18n"

const LOCALES = ["en", "de", "es", "fr", "it", "pt-BR", "ar", "zh-Hans", "zh-Hant", "ja", "ko"] as const

function fileNameFor(locale: string): string {
	return locale === "en" ? "README.md" : `README.${locale}.md`
}

async function writeStaticBadgeAssets(root: string): Promise<void> {
	const badgesDir = resolvePath(root, "docs/static/img/badges")

	await makeDirectories(badgesDir)

	for (const locale of LOCALES) {
		for (const state of ["active", "inactive"] as const) {
			await writeLocalTextFile("<svg/>", resolvePath(badgesDir, `lang-${locale}-${state}.svg`))
		}
	}
}

async function writeFullREADMESet(
	directory: string,
	options: {
		githubDirectory?: string
		frontmatter?: boolean
		defaultBadgeBase?: string
		siblingBadgeBase?: string
	}
): Promise<void> {
	await makeDirectories(directory)

	for (const locale of LOCALES) {
		const isDefault = locale === "en"

		const bar = renderLanguageBar(locale, {
			githubDirectory: isDefault ? options.githubDirectory : undefined,
			badgeBase: isDefault ? options.defaultBadgeBase : options.siblingBadgeBase,
		})

		const body = locale === "ar" ? `<div dir="rtl">\n\n# Mailwoman\n\n</div>\n` : `# Mailwoman\n`
		const content = options.frontmatter ? `---\ntitle: Mailwoman\n---\n\n${bar}\n\n${body}` : `${bar}\n\n${body}`

		await writeLocalTextFile(content, resolvePath(directory, fileNameFor(locale)))
	}
}

describe("readmeI18nCheck", () => {
	it("passes for a complete root, published workspace, and hf-publish card set", async () => {
		await using dir = await temporaryDirectory("readme-i18n-pass-")
		const root = dir.path.toString()

		await writeStaticBadgeAssets(root)
		await writeFullREADMESet(root, {})

		await writeLocalJSONFile(
			{
				plugins: {
					"@release-it-plugins/workspaces": {
						workspaces: ["packages/demo"],
					},
				},
			},
			resolvePath(root, ".release-it.json")
		)

		await writeFullREADMESet(resolvePath(root, "packages/demo"), {
			githubDirectory: "packages/demo",
			defaultBadgeBase: "https://mailwoman.post/img/badges",
			siblingBadgeBase: "../../docs/static/img/badges",
		})

		await writeLocalJSONFile(
			{
				name: "@mailwoman/demo",
				files: ["out", "README.md", "README.*.md"],
				repository: {
					type: "git",
					url: "https://github.com/sister-software/mailwoman.git",
					directory: "packages/demo",
				},
			},
			resolvePath(root, "packages/demo/package.json")
		)

		await writeFullREADMESet(resolvePath(root, "hf-publish/demo-card"), {
			frontmatter: true,
			defaultBadgeBase: "https://mailwoman.post/img/badges",
			siblingBadgeBase: "https://mailwoman.post/img/badges",
		})

		const diagnostics = await readmeI18nCheck.run({ repoRoot: root, trackedFiles: [] })

		expect(diagnostics).toEqual([])
	})

	it("reports missing locale files, wrong English npm link target, missing manifest entries, and missing RTL/frontmatter", async () => {
		await using dir = await temporaryDirectory("readme-i18n-fail-")
		const root = dir.path.toString()

		await writeFullREADMESet(root, {})
		await writeLocalTextFile(`${renderLanguageBar("ar")}\n\n# Mailwoman\n`, resolvePath(root, "README.ar.md"))

		await writeLocalJSONFile(
			{
				plugins: {
					"@release-it-plugins/workspaces": {
						workspaces: ["packages/demo"],
					},
				},
			},
			resolvePath(root, ".release-it.json")
		)

		await writeFullREADMESet(resolvePath(root, "packages/demo"), {})

		await writeLocalJSONFile(
			{
				name: "@mailwoman/demo",
				files: ["out"],
				repository: {
					type: "git",
					url: "https://github.com/sister-software/mailwoman.git",
					directory: "packages/wrong",
				},
			},
			resolvePath(root, "packages/demo/package.json")
		)

		await makeDirectories(resolvePath(root, "hf-publish/demo-card"))

		await writeLocalTextFile(
			`${renderLanguageBar("en")}\n\n---\ntitle: Wrong Order\n---\n`,
			resolvePath(root, "hf-publish/demo-card/README.md")
		)

		await writeLocalTextFile(
			`---\ntitle: Valid\n---\n\n${renderLanguageBar("de", { badgeBase: "https://mailwoman.post/img/badges" })}\n`,
			resolvePath(root, "hf-publish/demo-card/README.de.md")
		)

		const diagnostics = await readmeI18nCheck.run({ repoRoot: root, trackedFiles: [] })
		const messages = diagnostics.map((item) => item.message)

		expect(messages.some((message) => message.includes("Missing static language badge asset"))).toBe(true)
		expect(messages.some((message) => message.includes('<div dir="rtl">'))).toBe(true)
		expect(messages.some((message) => message.includes("packages/demo/README.md"))).toBe(true)
		expect(messages.some((message) => message.includes('"README.md"'))).toBe(true)
		expect(messages.some((message) => message.includes('"README.*.md"'))).toBe(true)
		expect(messages.some((message) => message.includes("repository.directory"))).toBe(true)
		expect(messages.some((message) => message.includes("YAML frontmatter"))).toBe(true)

		expect(
			messages.some((message) => message.includes("Missing localized README hf-publish/demo-card/README.es.md"))
		).toBe(true)
	})
})
