// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies synchronized 11-language README sets and package manifest integrity.
 *
 * Each checked directory must provide `README.md` and 10 `README.<locale>.md` files.
 * Each file renders the static SVG language bar with its active locale highlighted.
 *
 * Published English package READMEs must link to canonical GitHub blob URLs.
 * Arabic READMEs must wrap body prose in `<div dir="rtl">`.
 *
 * Hugging Face cards must keep YAML frontmatter above the navigation bar.
 * Published package manifests must include both `"README.md"` and `"README.*.md"`.
 */

import { readLocalJSONFile, readLocalTextFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { dirname, relative, resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

interface READMELocaleSpec {
	readonly locale: string
	readonly file: string
	readonly alt: string
	readonly isDefault: boolean
	readonly isRTL: boolean
}

const GITHUB_BLOB_BASE = "https://github.com/sister-software/mailwoman/blob/main"
const LOCAL_BADGE_DIRECTORY = "docs/static/img/badges"
const HOSTED_BADGE_BASE = "https://mailwoman.post/img/badges"

const README_LOCALE_SPECS: readonly READMELocaleSpec[] = [
	{ locale: "en", file: "README.md", alt: "English", isDefault: true, isRTL: false },
	{ locale: "de", file: "README.de.md", alt: "Deutsch", isDefault: false, isRTL: false },
	{ locale: "es", file: "README.es.md", alt: "Español", isDefault: false, isRTL: false },
	{ locale: "fr", file: "README.fr.md", alt: "Français", isDefault: false, isRTL: false },
	{ locale: "it", file: "README.it.md", alt: "Italiano", isDefault: false, isRTL: false },
	{ locale: "pt-BR", file: "README.pt-BR.md", alt: "Português (Brasil)", isDefault: false, isRTL: false },
	{ locale: "ar", file: "README.ar.md", alt: "العربية", isDefault: false, isRTL: true },
	{ locale: "zh-Hans", file: "README.zh-Hans.md", alt: "简体中文", isDefault: false, isRTL: false },
	{ locale: "zh-Hant", file: "README.zh-Hant.md", alt: "繁體中文", isDefault: false, isRTL: false },
	{ locale: "ja", file: "README.ja.md", alt: "日本語", isDefault: false, isRTL: false },
	{ locale: "ko", file: "README.ko.md", alt: "한국어", isDefault: false, isRTL: false },
]

/**
 * Renders the canonical 11-language static SVG navigation bar for one README file.
 *
 * When `githubDirectory` is provided, every anchor uses a canonical GitHub blob URL
 * so package registries such as npmjs.com open localized siblings without broken links.
 * `badgeBase` selects either a repo-relative path or `https://mailwoman.post/img/badges`.
 *
 * @public
 */
export function renderLanguageBar(
	activeLocale: string,
	options: {
		githubDirectory?: string
		badgeBase?: string
	} = {}
): string {
	const badgeBase = options.badgeBase ?? LOCAL_BADGE_DIRECTORY

	const lines = README_LOCALE_SPECS.map((spec) => {
		const state = spec.locale === activeLocale ? "active" : "inactive"

		const href = options.githubDirectory
			? `${GITHUB_BLOB_BASE}/${options.githubDirectory}/${spec.file}`
			: `./${spec.file}`

		return `  <a href="${href}"><img src="${badgeBase}/lang-${spec.locale}-${state}.svg" alt="${spec.alt}"></a>`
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

async function checkStaticBadgeAssets(repoRoot: string): Promise<Diagnostic[]> {
	const diagnostics: Diagnostic[] = []

	for (const spec of README_LOCALE_SPECS) {
		for (const state of ["active", "inactive"] as const) {
			const relativeFile = `${LOCAL_BADGE_DIRECTORY}/lang-${spec.locale}-${state}.svg`

			if (!(await pathExists(resolvePath(repoRoot, relativeFile)))) {
				diagnostics.push(error(relativeFile, `Missing static language badge asset ${relativeFile}.`))
			}
		}
	}

	return diagnostics
}

async function checkREADMESet(
	repoRoot: string,
	relativeDirectory: string,
	options: {
		useGitHubBlobOnEnglish: boolean
		requireFrontmatter: boolean
		defaultBadgeBase: string
		siblingBadgeBase: string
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
		const badgeBase = spec.isDefault ? options.defaultBadgeBase : options.siblingBadgeBase
		const expectedBar = renderLanguageBar(spec.locale, { githubDirectory, badgeBase })
		const barIndex = content.indexOf(expectedBar)

		if (barIndex === -1) {
			diagnostics.push(
				error(
					relativeFile,
					`${relativeFile} does not include the canonical 11-language static SVG navigation bar for locale "${spec.locale}".`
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
 * Checks the repository root, every published workspace in `.release-it.json`,
 * and every Hugging Face card directory under `hf-publish/` unconditionally.
 */
export const readmeI18nCheck: RepoCheck = {
	id: "readme-i18n",
	description:
		"Localized README sets include all 11 languages, canonical static SVG navigation bars, and valid manifests.",
	async run(context) {
		const diagnostics: Diagnostic[] = []
		const repoRoot = context.repoRoot

		diagnostics.push(...(await checkStaticBadgeAssets(repoRoot)))

		diagnostics.push(
			...(await checkREADMESet(repoRoot, ".", {
				useGitHubBlobOnEnglish: false,
				requireFrontmatter: false,
				defaultBadgeBase: LOCAL_BADGE_DIRECTORY,
				siblingBadgeBase: LOCAL_BADGE_DIRECTORY,
			}))
		)

		const releaseConfigPath = resolvePath(repoRoot, ".release-it.json")

		if (await pathExists(releaseConfigPath)) {
			const releaseConfig = await readLocalJSONFile<ReleaseConfig>(releaseConfigPath)
			const publishedWorkspaces = releaseConfig.plugins?.["@release-it-plugins/workspaces"]?.workspaces ?? []

			for (const workspaceDirectory of publishedWorkspaces) {
				const relativeDepth = workspaceDirectory
					.split("/")
					.filter((segment) => segment.length > 0)
					.map(() => "..")
					.join("/")

				diagnostics.push(
					...(await checkREADMESet(repoRoot, workspaceDirectory, {
						useGitHubBlobOnEnglish: true,
						requireFrontmatter: false,
						defaultBadgeBase: HOSTED_BADGE_BASE,
						siblingBadgeBase: `${relativeDepth}/${LOCAL_BADGE_DIRECTORY}`,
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

				diagnostics.push(
					...(await checkREADMESet(repoRoot, cardDirectory, {
						useGitHubBlobOnEnglish: false,
						requireFrontmatter: true,
						defaultBadgeBase: HOSTED_BADGE_BASE,
						siblingBadgeBase: HOSTED_BADGE_BASE,
					}))
				)
			}
		}

		return diagnostics
	},
}
