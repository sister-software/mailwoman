// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies synchronized 11-language README sets and package manifest integrity.
 *
 * Each checked directory must provide `README.md` and 10 `README.<locale>.md` files.
 * Each file renders the shields.io bar with its active locale highlighted.
 *
 * Published English package READMEs must link to canonical GitHub blob URLs.
 * Arabic READMEs must wrap body prose in `<div dir="rtl">`.
 *
 * Hugging Face cards must keep YAML frontmatter above the navigation bar.
 * Published package manifests must include both `"README.md"` and `"README.*.md"`.
 */

import { readLocalJSONFile, readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/core/module/resolve-from"
import { dirname, relative, resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

interface READMELocaleSpec {
	readonly locale: string
	readonly file: string
	readonly badgeLabel: string
	readonly alt: string
	readonly isDefault: boolean
	readonly isRTL: boolean
}

const ACTIVE_BADGE_COLOR = "1d40bc"
const INACTIVE_BADGE_COLOR = "334155"
const GITHUB_BLOB_BASE = "https://github.com/sister-software/mailwoman/blob/main"

const README_LOCALE_SPECS: readonly READMELocaleSpec[] = [
	{ locale: "en", file: "README.md", badgeLabel: "English", alt: "English", isDefault: true, isRTL: false },
	{ locale: "de", file: "README.de.md", badgeLabel: "Deutsch", alt: "Deutsch", isDefault: false, isRTL: false },
	{ locale: "es", file: "README.es.md", badgeLabel: "Espa%C3%B1ol", alt: "Español", isDefault: false, isRTL: false },
	{ locale: "fr", file: "README.fr.md", badgeLabel: "Fran%C3%A7ais", alt: "Français", isDefault: false, isRTL: false },
	{ locale: "it", file: "README.it.md", badgeLabel: "Italiano", alt: "Italiano", isDefault: false, isRTL: false },
	{
		locale: "pt-BR",
		file: "README.pt-BR.md",
		badgeLabel: "Portugu%C3%AAs%20(BR)",
		alt: "Português (Brasil)",
		isDefault: false,
		isRTL: false,
	},
	{
		locale: "ar",
		file: "README.ar.md",
		badgeLabel: "%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9",
		alt: "العربية",
		isDefault: false,
		isRTL: true,
	},
	{
		locale: "zh-Hans",
		file: "README.zh-Hans.md",
		badgeLabel: "%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87",
		alt: "简体中文",
		isDefault: false,
		isRTL: false,
	},
	{
		locale: "zh-Hant",
		file: "README.zh-Hant.md",
		badgeLabel: "%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87",
		alt: "繁體中文",
		isDefault: false,
		isRTL: false,
	},
	{
		locale: "ja",
		file: "README.ja.md",
		badgeLabel: "%E6%97%A5%E6%9C%AC%E8%AA%9E",
		alt: "日本語",
		isDefault: false,
		isRTL: false,
	},
	{
		locale: "ko",
		file: "README.ko.md",
		badgeLabel: "%ED%95%9C%EA%B5%AD%EC%96%B4",
		alt: "한국어",
		isDefault: false,
		isRTL: false,
	},
]

/**
 * Renders the canonical 11-language shields.io navigation bar for one README file.
 *
 * When `githubDirectory` is provided, every anchor uses a canonical GitHub blob URL
 * so package registries such as npmjs.com open localized siblings without broken links.
 *
 * @public
 */
export function renderLanguageBar(activeLocale: string, githubDirectory?: string): string {
	const lines = README_LOCALE_SPECS.map((spec) => {
		const color = spec.locale === activeLocale ? ACTIVE_BADGE_COLOR : INACTIVE_BADGE_COLOR
		const href = githubDirectory ? `${GITHUB_BLOB_BASE}/${githubDirectory}/${spec.file}` : `./${spec.file}`

		return `  <a href="${href}"><img src="https://img.shields.io/badge/lang-${spec.badgeLabel}-${color}?style=flat-square" alt="${spec.alt}"></a>`
	})

	return `<p align="center">\n${lines.join("\n")}\n</p>`
}

interface ReleaseConfig {
	plugins?: {
		"@release-it-plugins/workspaces"?: {
			workspaces?: string[]
		}
	}
}

interface WorkspaceManifest {
	files?: unknown
	repository?: {
		directory?: unknown
	}
}

function error(file: string, message: string): Diagnostic {
	return {
		severity: DiagnosticSeverity.Error,
		message,
		file,
		line: null,
		details: null,
	}
}

function findFrontmatterEndOffset(text: string): number | null {
	if (!text.startsWith("---\n")) return null

	const closingIndex = text.indexOf("\n---\n", 4)

	if (closingIndex !== -1) return closingIndex + 5

	if (text.endsWith("\n---")) return text.length

	return null
}

async function hasAnyLocalizedREADME(directory: string): Promise<boolean> {
	for (const spec of README_LOCALE_SPECS) {
		if (spec.isDefault) continue

		if (await pathExists(resolvePath(directory, spec.file))) {
			return true
		}
	}

	return false
}

async function checkREADMESet(
	repoRoot: string,
	relativeDirectory: string,
	options: {
		useGitHubBlobOnEnglish: boolean
		requireFrontmatter: boolean
	}
): Promise<Diagnostic[]> {
	const diagnostics: Diagnostic[] = []
	const absoluteDirectory = relativeDirectory === "." ? repoRoot : resolvePath(repoRoot, relativeDirectory)

	for (const spec of README_LOCALE_SPECS) {
		const relativeFile = relativeDirectory === "." ? spec.file : `${relativeDirectory}/${spec.file}`
		const absoluteFile = resolvePath(absoluteDirectory, spec.file)

		if (!(await pathExists(absoluteFile))) {
			diagnostics.push(error(relativeFile, `Missing localized README ${relativeFile} for locale "${spec.locale}".`))

			continue
		}

		const content = await readLocalTextFile(absoluteFile)
		const githubDirectory = options.useGitHubBlobOnEnglish && spec.isDefault ? relativeDirectory : undefined
		const expectedBar = renderLanguageBar(spec.locale, githubDirectory)
		const barIndex = content.indexOf(expectedBar)

		if (barIndex === -1) {
			diagnostics.push(
				error(
					relativeFile,
					`${relativeFile} does not include the canonical 11-language shields.io navigation bar for locale "${spec.locale}".`
				)
			)
		}

		if (options.requireFrontmatter) {
			const frontmatterEnd = findFrontmatterEndOffset(content)

			if (frontmatterEnd == null) {
				diagnostics.push(
					error(relativeFile, `${relativeFile} must start with valid YAML frontmatter delimited by ---.`)
				)
			} else if (barIndex !== -1 && barIndex < frontmatterEnd) {
				diagnostics.push(
					error(
						relativeFile,
						`${relativeFile} must place the language navigation bar after closing YAML frontmatter ---.`
					)
				)
			}
		}

		if (spec.isRTL && !content.includes('<div dir="rtl">')) {
			diagnostics.push(error(relativeFile, `${relativeFile} must wrap RTL prose in <div dir="rtl">.`))
		}
	}

	return diagnostics
}

async function checkPublishedPackageManifest(repoRoot: string, workspaceDirectory: string): Promise<Diagnostic[]> {
	const diagnostics: Diagnostic[] = []
	const manifestRelativePath = `${workspaceDirectory}/package.json`
	const manifest = (await readPackageJSON(resolvePath(repoRoot, manifestRelativePath))) as WorkspaceManifest

	const files = Array.isArray(manifest.files)
		? manifest.files.filter((entry): entry is string => typeof entry === "string")
		: []

	if (!files.includes("README.md")) {
		diagnostics.push(
			error(
				manifestRelativePath,
				`${manifestRelativePath} must list literal "README.md" in "files" to satisfy tarball verification.`
			)
		)
	}

	if (!files.includes("README.*.md")) {
		diagnostics.push(
			error(
				manifestRelativePath,
				`${manifestRelativePath} must list "README.*.md" in "files" so published tarballs include localized READMEs.`
			)
		)
	}

	if (manifest.repository?.directory !== workspaceDirectory) {
		diagnostics.push(
			error(
				manifestRelativePath,
				`${manifestRelativePath} must set repository.directory to "${workspaceDirectory}" so canonical GitHub blob links match.`
			)
		)
	}

	return diagnostics
}

/**
 * The `readme-i18n` repository check.
 *
 * Checks the repository root unconditionally.
 * Checks each published workspace and Hugging Face card that ships localized READMEs.
 */
export const readmeI18nCheck: RepoCheck = {
	id: "readme-i18n",
	description:
		"Localized README sets include all 11 languages, canonical shields.io navigation bars, and valid manifests.",
	async run(context) {
		const diagnostics: Diagnostic[] = []
		const repoRoot = context.repoRoot

		diagnostics.push(
			...(await checkREADMESet(repoRoot, ".", {
				useGitHubBlobOnEnglish: false,
				requireFrontmatter: false,
			}))
		)

		const releaseConfigPath = resolvePath(repoRoot, ".release-it.json")

		if (await pathExists(releaseConfigPath)) {
			const releaseConfig = await readLocalJSONFile<ReleaseConfig>(releaseConfigPath)
			const publishedWorkspaces = releaseConfig.plugins?.["@release-it-plugins/workspaces"]?.workspaces ?? []

			for (const workspaceDirectory of publishedWorkspaces) {
				const absoluteDirectory = resolvePath(repoRoot, workspaceDirectory)

				if (!(await hasAnyLocalizedREADME(absoluteDirectory))) continue

				diagnostics.push(
					...(await checkREADMESet(repoRoot, workspaceDirectory, {
						useGitHubBlobOnEnglish: true,
						requireFrontmatter: false,
					}))
				)

				diagnostics.push(...(await checkPublishedPackageManifest(repoRoot, workspaceDirectory)))
			}
		}

		const hfRoot = resolvePath(repoRoot, "hf-publish")

		if (await pathExists(hfRoot)) {
			const hfREADMEs = await sortedGlob(repoRoot, "hf-publish/*/README.md")

			for (const absoluteREADME of hfREADMEs) {
				const cardDirectory = dirname(relative(repoRoot, absoluteREADME))
				const absoluteDirectory = resolvePath(repoRoot, cardDirectory)

				if (!(await hasAnyLocalizedREADME(absoluteDirectory))) continue

				diagnostics.push(
					...(await checkREADMESet(repoRoot, cardDirectory, {
						useGitHubBlobOnEnglish: false,
						requireFrontmatter: true,
					}))
				)
			}
		}

		return diagnostics
	},
}
