// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stamps SHA-256 inline script hashes into `docs/build/_headers`.
 *
 * Docusaurus emits small inline bootstrap scripts in built HTML pages.
 * Build-time SHA-256 hashes keep `script-src` free of `'unsafe-inline'`.
 */

import { sha256Buffer } from "@mailwoman/core/crypto/hash"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { isDirectory } from "@mailwoman/core/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { Parser } from "htmlparser2"
import { type PathBuilderLike, relative, resolvePath } from "path-ts"

/**
 * Placeholder token in `docs/static/_headers` replaced with hashes for the main site's inline scripts.
 */
export const SITE_HASH_PLACEHOLDER = "{{INLINE_SCRIPT_HASHES}}"

/**
 * Placeholder token in `docs/static/_headers` replaced with hashes for standalone `/maps/*.html` scripts.
 */
export const MAPS_HASH_PLACEHOLDER = "{{MAPS_INLINE_SCRIPT_HASHES}}"

/**
 * Maximum number of distinct inline script hashes admitted in one CSP rule.
 *
 * A sudden spike means a page began emitting dynamic per-page inline JavaScript.
 * Unbounded hashes would push `_headers` past Cloudflare's 2,000-character header line limit.
 */
export const MAX_INLINE_SCRIPT_HASHES = 16

/**
 * Cloudflare Workers Static Assets `_headers` maximum line length in characters.
 */
export const CLOUDFLARE_HEADER_LINE_LIMIT = 2000

/**
 * Cloudflare Workers Static Assets `_headers` maximum rule count.
 */
export const CLOUDFLARE_HEADER_RULE_LIMIT = 100

const EXECUTABLE_SCRIPT_TYPES = new Set(["", "text/javascript", "application/javascript", "module"])

/**
 * Computes the CSP `'sha256-...'` token for one inline script body.
 */
export function inlineScriptSHA256(scriptBody: string): string {
	return `'sha256-${sha256Buffer(scriptBody).toString("base64")}'`
}

/**
 * Extracts sorted unique CSP `'sha256-...'` tokens for executable inline scripts.
 *
 * External `<script src=...>` elements and `application/ld+json` blocks are skipped.
 */
export function extractInlineScriptHashes(html: string): string[] {
	const hashes = new Set<string>()
	let capture = false
	let chunks: string[] = []

	const parser = new Parser(
		{
			onopentag(name, attributes) {
				if (name.toLowerCase() !== "script") return

				const hasSrc = Object.keys(attributes).some((key) => key.toLowerCase() === "src")

				if (hasSrc) return

				const rawType = Object.entries(attributes).find(([key]) => key.toLowerCase() === "type")?.[1] ?? ""
				const normalizedType = rawType.trim().toLowerCase().split(";")[0]?.trim() ?? ""

				if (!EXECUTABLE_SCRIPT_TYPES.has(normalizedType)) return

				capture = true
				chunks = []
			},
			ontext(text) {
				if (capture) {
					chunks.push(text)
				}
			},
			onclosetag(name) {
				if (!capture || name.toLowerCase() !== "script") return

				const body = chunks.join("")

				capture = false
				chunks = []

				if (body.trim().length) {
					hashes.add(inlineScriptSHA256(body))
				}
			},
		},
		{ decodeEntities: false }
	)

	parser.write(html)
	parser.end()

	return [...hashes].toSorted()
}

export interface BuildScriptHashes {
	siteHashes: string[]
	mapsHashes: string[]
	localeHashes: Record<string, string[]>
}

/**
 * Lists non-default locale directory names under `i18nDir`.
 */
export async function listLocaleDirectories(i18nDir: PathBuilderLike): Promise<Set<string>> {
	const locales = new Set<string>()

	if (!(await isDirectory(i18nDir))) {
		return locales
	}

	for (const entry of await sortedGlob(i18nDir, "*", { onlyFiles: false })) {
		if (await isDirectory(entry)) {
			const name = relative(i18nDir, entry).replaceAll("\\", "/")

			if (name && name !== "en") {
				locales.add(name)
			}
		}
	}

	return locales
}

/**
 * Collects unique inline script SHA-256 tokens across all HTML files in a built site directory.
 *
 * Non-default locale subdirectories listed in `localeDirs` collect hashes separately from the default
 * English site because Docusaurus namespaces each locale's `localStorage` bootstrap key by `baseUrl`.
 */
export async function collectBuildScriptHashes(
	buildDir: PathBuilderLike,
	localeDirs?: ReadonlySet<string>
): Promise<BuildScriptHashes> {
	const htmlFiles = await sortedGlob(buildDir, "**/*.html")
	const siteHashes = new Set<string>()
	const mapsHashes = new Set<string>()
	const localeHashSets = new Map<string, Set<string>>()

	for (const file of htmlFiles) {
		const html = await readLocalTextFile(file)
		const relPath = relative(buildDir, file).replaceAll("\\", "/")
		const slashIndex = relPath.indexOf("/")
		const topDir = slashIndex === -1 ? "" : relPath.slice(0, slashIndex)

		let target: Set<string>

		if (topDir === "maps") {
			target = mapsHashes
		} else if (topDir && localeDirs?.has(topDir)) {
			let set = localeHashSets.get(topDir)

			if (!set) {
				set = new Set<string>()
				localeHashSets.set(topDir, set)
			}

			target = set
		} else {
			target = siteHashes
		}

		for (const hash of extractInlineScriptHashes(html)) {
			target.add(hash)
		}
	}

	const localeHashes: Record<string, string[]> = {}

	for (const locale of [...localeHashSets.keys()].toSorted()) {
		localeHashes[locale] = [...localeHashSets.get(locale)!].toSorted()
	}

	return {
		siteHashes: [...siteHashes].toSorted(),
		mapsHashes: [...mapsHashes].toSorted(),
		localeHashes,
	}
}

function replacePlaceholder(template: string, placeholder: string, hashes: readonly string[], label: string): string {
	if (!template.includes(placeholder)) {
		throw new Error(`_headers template is missing placeholder ${placeholder}`)
	}

	if (hashes.length > MAX_INLINE_SCRIPT_HASHES) {
		throw new Error(
			`${label} produced ${hashes.length} distinct inline script hashes (cap ${MAX_INLINE_SCRIPT_HASHES})`
		)
	}

	const replacement = hashes.join(" ")

	return template
		.replaceAll(placeholder, replacement)
		.replaceAll(/ {2,}/gu, (match, offset: number, source: string) => {
			const lineStart = source.lastIndexOf("\n", offset) + 1
			const isIndentation = source.slice(lineStart, offset).trim().length === 0

			return isIndentation ? match : " "
		})
}

function sameHashes(left: readonly string[], right: readonly string[]): boolean {
	if (left.length !== right.length) return false

	return left.every((value, index) => value === right[index])
}

function findSiteCSPTemplateLine(template: string): string {
	for (const line of template.split(/\r?\n/u)) {
		if (line.includes(SITE_HASH_PLACEHOLDER)) {
			return line
		}
	}

	throw new Error(`_headers template is missing placeholder ${SITE_HASH_PLACEHOLDER}`)
}

/**
 * Renders `_headers` with computed inline script hashes and validates Cloudflare limits.
 */
export function renderCSPHeaders(
	template: string,
	hashes: {
		siteHashes: readonly string[]
		mapsHashes: readonly string[]
		localeHashes?: Readonly<Record<string, readonly string[]>>
	}
): string {
	const siteCSPTemplateLine = findSiteCSPTemplateLine(template)
	let rendered = replacePlaceholder(template, SITE_HASH_PLACEHOLDER, hashes.siteHashes, "site")

	rendered = replacePlaceholder(rendered, MAPS_HASH_PLACEHOLDER, hashes.mapsHashes, "maps")

	const localeBlocks: string[] = []

	for (const [locale, locHashes] of Object.entries(hashes.localeHashes ?? {}).toSorted(([a], [b]) =>
		a.localeCompare(b)
	)) {
		if (sameHashes(locHashes, hashes.siteHashes)) continue

		const localeCSPLine = replacePlaceholder(siteCSPTemplateLine, SITE_HASH_PLACEHOLDER, locHashes, `locale ${locale}`)

		// Emit both `/<loc>` and `/<loc>/*` so `html_handling = "drop-trailing-slash"` matches locale roots.
		localeBlocks.push(
			`/${locale}\n  ! Content-Security-Policy\n${localeCSPLine}`,
			`/${locale}/*\n  ! Content-Security-Policy\n${localeCSPLine}`
		)
	}

	if (localeBlocks.length) {
		rendered = `${rendered.trimEnd()}\n\n# Per-locale CSP overrides for localized Docusaurus bootstrap hashes.\n${localeBlocks.join("\n")}\n`
	}

	let lineNumber = 0
	let ruleCount = 0

	for (const line of rendered.split(/\r?\n/u)) {
		lineNumber += 1

		if (line.length > CLOUDFLARE_HEADER_LINE_LIMIT) {
			throw new Error(
				`_headers line ${lineNumber} is ${line.length} characters, exceeding Cloudflare's ${CLOUDFLARE_HEADER_LINE_LIMIT}-character limit`
			)
		}

		if (line.length && !line.startsWith("#") && !/^\s/.test(line)) {
			ruleCount += 1
		}
	}

	if (ruleCount > CLOUDFLARE_HEADER_RULE_LIMIT) {
		throw new Error(
			`_headers defines ${ruleCount} rules, exceeding Cloudflare's ${CLOUDFLARE_HEADER_RULE_LIMIT}-rule limit`
		)
	}

	return rendered
}

/**
 * Stamps SHA-256 inline script hashes from `<buildDir>` into `<buildDir>/_headers`.
 */
export async function stampCSPHeaders(
	buildDir: PathBuilderLike,
	templatePath?: PathBuilderLike,
	localeDirs?: ReadonlySet<string>
): Promise<BuildScriptHashes> {
	const headersPath = resolvePath(buildDir, "_headers")
	const template = await readLocalTextFile(templatePath ?? headersPath)
	const hashes = await collectBuildScriptHashes(buildDir, localeDirs)
	const rendered = renderCSPHeaders(template, hashes)

	await writeLocalTextFile(rendered, headersPath)

	return hashes
}

if (import.meta.main) {
	const { values } = parseArguments({
		options: {
			"build-dir": { type: "string" },
			template: { type: "string" },
			"i18n-dir": { type: "string" },
		},
	})

	const buildDir = values["build-dir"] ? resolvePath(values["build-dir"]) : repoRootPath("docs", "build")
	const templatePath = values.template ? resolvePath(values.template) : undefined
	const i18nDir = values["i18n-dir"] ? resolvePath(values["i18n-dir"]) : repoRootPath("docs", "i18n")
	const localeDirs = await listLocaleDirectories(i18nDir)
	const { siteHashes, mapsHashes, localeHashes } = await stampCSPHeaders(buildDir, templatePath, localeDirs)

	console.log(
		`Stamped ${siteHashes.length} site, ${mapsHashes.length} map, and ${Object.keys(localeHashes).length} locale CSP hash set(s) into ${resolvePath(buildDir, "_headers")}`
	)
}
