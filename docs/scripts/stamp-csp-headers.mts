// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stamps SHA-256 inline script hashes into `docs/build/_headers`.
 *
 * With `disableSwitch` and `baseUrlIssueBanner: false`, Docusaurus emits one static script.
 * Build-time SHA-256 hashes keep `script-src` free of `'unsafe-inline'`.
 */

import { sha256Buffer } from "@mailwoman/core/crypto/hash"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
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
 * A sudden spike means a page began emitting dynamic or per-locale inline JavaScript.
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
}

/**
 * Collects unique inline script SHA-256 tokens across all HTML files in a built site directory.
 */
export async function collectBuildScriptHashes(buildDir: PathBuilderLike): Promise<BuildScriptHashes> {
	const htmlFiles = await sortedGlob(buildDir, "**/*.html")
	const siteHashes = new Set<string>()
	const mapsHashes = new Set<string>()

	for (const file of htmlFiles) {
		const html = await readLocalTextFile(file)
		const relPath = relative(buildDir, file).replaceAll("\\", "/")
		const slashIndex = relPath.indexOf("/")
		const topDir = slashIndex === -1 ? "" : relPath.slice(0, slashIndex)
		const target = topDir === "maps" ? mapsHashes : siteHashes

		for (const hash of extractInlineScriptHashes(html)) {
			target.add(hash)
		}
	}

	return {
		siteHashes: [...siteHashes].toSorted(),
		mapsHashes: [...mapsHashes].toSorted(),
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

/**
 * Renders `_headers` with computed inline script hashes and validates Cloudflare limits.
 */
export function renderCSPHeaders(
	template: string,
	hashes: {
		siteHashes: readonly string[]
		mapsHashes: readonly string[]
	}
): string {
	let rendered = replacePlaceholder(template, SITE_HASH_PLACEHOLDER, hashes.siteHashes, "site")

	rendered = replacePlaceholder(rendered, MAPS_HASH_PLACEHOLDER, hashes.mapsHashes, "maps")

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
	templatePath?: PathBuilderLike
): Promise<BuildScriptHashes> {
	const headersPath = resolvePath(buildDir, "_headers")
	const template = await readLocalTextFile(templatePath ?? headersPath)
	const hashes = await collectBuildScriptHashes(buildDir)
	const rendered = renderCSPHeaders(template, hashes)

	await writeLocalTextFile(rendered, headersPath)

	return hashes
}

if (import.meta.main) {
	const { values } = parseArguments({
		options: {
			"build-dir": { type: "string" },
			template: { type: "string" },
		},
	})

	const buildDir = values["build-dir"] ? resolvePath(values["build-dir"]) : repoRootPath("docs", "build")
	const templatePath = values.template ? resolvePath(values.template) : undefined
	const { siteHashes, mapsHashes } = await stampCSPHeaders(buildDir, templatePath)

	console.log(
		`Stamped ${siteHashes.length} site and ${mapsHashes.length} map CSP hash(es) into ${resolvePath(buildDir, "_headers")}`
	)
}
