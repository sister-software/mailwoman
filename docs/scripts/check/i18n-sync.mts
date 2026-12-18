// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Validates `docs/i18n/<locale>/` catalogs and translated Markdown/MDX files.
 *
 * Hard failures (exit 1):
 * - Invalid JSON or missing `message` strings in `i18n/<locale>/*.json`.
 * - Placeholder mismatch (`{name}`) against the English source string in `code.json`.
 * - Translated files whose English source doesn't exist (orphans).
 * - Translated binding legal agreements (`license/terms/commercial-*.mdx`).
 * - Raw `<digit` or `{letter` prose angles outside code fences in translated MDX files.
 *
 * With `--staleness`, prints a soft report of translated pages older than their English source.
 */

// CI runs this script before `yarn install`, so imports must stay Node builtins.
/* oxlint-disable typescript/no-restricted-imports -- runs before `yarn install`; see above */
import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
/* oxlint-enable typescript/no-restricted-imports */

// oxlint-disable-next-line mailwoman/no-import-meta-dirname-walk -- runs before `yarn install` without workspace packages
const DOCS_DIR = path.resolve(import.meta.dirname, "..", "..")
const I18N_DIR = path.join(DOCS_DIR, "i18n")

const FORBIDDEN_TRANSLATION = /^license\/terms\/commercial-.*\.mdx$/
const RAW_ANGLE = /<[0-9]|\{[a-zA-Z]/
const INLINE_CODE = /(`+).*?\1/g

function walkFiles(dir: string): string[] {
	if (!existsSync(dir)) return []

	const results: string[] = []

	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name)

		if (entry.isDirectory()) {
			results.push(...walkFiles(full))
		} else {
			results.push(full)
		}
	}

	return results.toSorted()
}

function placeholders(text: string): string[] {
	return [...new Set([...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]!))].toSorted()
}

function parseCatalogJSON<T>(filePath: string): T {
	// oxlint-disable-next-line eslint/no-restricted-properties -- runs before `yarn install` without `@mailwoman/core`
	return JSON.parse(readFileSync(filePath, "utf8")) as T
}

function checkMDXAngles(filePath: string, errors: string[]): void {
	// oxlint-disable-next-line mailwoman/prefer-spliterator -- runs before `yarn install` on small authored MDX pages
	const lines = readFileSync(filePath, "utf8").split("\n")
	let inFence = false

	for (const [index, line] of lines.entries()) {
		if (/^\s*```/.test(line)) {
			inFence = !inFence

			continue
		}

		if (inFence) continue

		if (RAW_ANGLE.test(line.replaceAll(INLINE_CODE, ""))) {
			errors.push(`${path.relative(DOCS_DIR, filePath)}:${index + 1}: raw MDX angle or brace in prose: ${line.trim()}`)
		}
	}
}

function validateJSONFile(file: string, enCode: Record<string, { message: string }> | null, errors: string[]): void {
	let parsed: Record<string, { message?: unknown }>

	try {
		parsed = parseCatalogJSON<Record<string, { message?: unknown }>>(file)
	} catch (error) {
		errors.push(`${path.relative(DOCS_DIR, file)}: invalid JSON (${String(error)})`)

		return
	}

	const checkPlaceholders = path.basename(file) === "code.json" && enCode != null

	for (const [key, entry] of Object.entries(parsed)) {
		if (typeof entry?.message !== "string" || entry.message.trim() === "") {
			errors.push(`${path.relative(DOCS_DIR, file)}: key "${key}" has empty or non-string message`)

			continue
		}

		if (!checkPlaceholders || !enCode[key]) continue

		const expected = placeholders(enCode[key].message)
		const actual = placeholders(entry.message)

		if (expected.join(",") !== actual.join(",")) {
			errors.push(
				`${path.relative(DOCS_DIR, file)}: key "${key}" placeholder mismatch (expected [${expected.join(", ")}], got [${actual.join(", ")}])`
			)
		}
	}
}

function validateCrossLocalePlaceholders(
	file: string,
	locale: string,
	referencePlaceholders: Map<string, { locale: string; names: string }>,
	errors: string[]
): void {
	if (path.basename(file) !== "code.json") return

	let parsed: Record<string, { message?: unknown }>

	try {
		parsed = parseCatalogJSON<Record<string, { message?: unknown }>>(file)
	} catch {
		// Invalid JSON already reported by validateJSONFile.
		return
	}

	for (const [key, entry] of Object.entries(parsed)) {
		if (typeof entry?.message !== "string") continue

		const currentNames = placeholders(entry.message).join(",")
		const baseline = referencePlaceholders.get(key)

		if (!baseline) {
			referencePlaceholders.set(key, { locale, names: currentNames })
		} else if (baseline.names !== currentNames) {
			errors.push(
				`${path.relative(DOCS_DIR, file)}: key "${key}" placeholder mismatch vs ${baseline.locale} (expected [${baseline.names}], got [${currentNames}])`
			)
		}
	}
}

function gitTimestamp(filePath: string): number {
	try {
		const out = execFileSync("git", ["log", "-1", "--format=%ct", "--", filePath], {
			cwd: path.resolve(DOCS_DIR, ".."),
			encoding: "utf8",
		}).trim()

		return out ? Number(out) : 0
	} catch {
		return 0
	}
}

function main(): void {
	const { values } = parseArgs({
		options: {
			staleness: { type: "boolean", default: false },
		},
	})

	if (!existsSync(I18N_DIR)) {
		console.log("i18n-sync: no docs/i18n directory present.")

		return
	}

	const locales = readdirSync(I18N_DIR)
		// country-branch: English is the default Docusaurus locale and lives outside translation validation
		.filter((name) => statSync(path.join(I18N_DIR, name)).isDirectory() && name !== "en")
		.toSorted()

	const errors: string[] = []
	const stale: Array<{ locale: string; translated: string; source: string }> = []
	let checkedJSON = 0
	let checkedPages = 0

	const enCodePath = path.join(I18N_DIR, "en", "code.json")

	const enCode = existsSync(enCodePath) ? parseCatalogJSON<Record<string, { message: string }>>(enCodePath) : null
	const referencePlaceholders = new Map<string, { locale: string; names: string }>()

	if (enCode) {
		for (const [key, entry] of Object.entries(enCode)) {
			if (typeof entry?.message === "string") {
				referencePlaceholders.set(key, { locale: "en", names: placeholders(entry.message).join(",") })
			}
		}
	}

	for (const locale of locales) {
		const localeDir = path.join(I18N_DIR, locale)
		const docsRoot = path.join(localeDir, "docusaurus-plugin-content-docs", "current")
		const pagesRoot = path.join(localeDir, "docusaurus-plugin-content-pages")

		for (const file of walkFiles(localeDir)) {
			if (file.endsWith(".json")) {
				checkedJSON++
				validateJSONFile(file, enCode, errors)
				validateCrossLocalePlaceholders(file, locale, referencePlaceholders, errors)

				continue
			}

			if (!/\.(?:md|mdx)$/.test(file)) continue

			checkedPages++
			checkMDXAngles(file, errors)

			let sourceFile: string | null = null
			let relPage = ""

			if (file.startsWith(docsRoot + path.sep)) {
				relPage = path.relative(docsRoot, file).replaceAll("\\", "/")
				sourceFile = path.join(DOCS_DIR, "articles", relPage)
			} else if (file.startsWith(pagesRoot + path.sep)) {
				relPage = path.relative(pagesRoot, file).replaceAll("\\", "/")
				sourceFile = path.join(DOCS_DIR, "src", "pages", relPage)
			}

			if (FORBIDDEN_TRANSLATION.test(relPage)) {
				errors.push(`${path.relative(DOCS_DIR, file)}: binding commercial legal terms must not be translated`)
			}

			if (sourceFile && !existsSync(sourceFile)) {
				errors.push(
					`${path.relative(DOCS_DIR, file)}: orphan translation (missing source ${path.relative(DOCS_DIR, sourceFile)})`
				)
			} else if (sourceFile && values.staleness) {
				const srcTime = gitTimestamp(sourceFile)
				const trTime = gitTimestamp(file)

				if (srcTime > 0 && trTime > 0 && srcTime > trTime) {
					stale.push({
						locale,
						translated: path.relative(DOCS_DIR, file),
						source: path.relative(DOCS_DIR, sourceFile),
					})
				}
			}
		}
	}

	if (errors.length) {
		console.error(`i18n-sync failed with ${errors.length} error(s):\n  - ${errors.join("\n  - ")}`)

		process.exit(1)
	}

	console.log(
		`i18n-sync OK — ${locales.length} locale(s), ${checkedJSON} JSON catalog(s), ${checkedPages} translated page(s).`
	)

	if (values.staleness) {
		if (!stale.length) {
			console.log("i18n-sync staleness: all translated pages are up to date with their English sources.")
		} else {
			console.log(`i18n-sync staleness: ${stale.length} translated page(s) behind their English source:`)

			for (const row of stale) {
				console.log(`- [${row.locale}] \`${row.translated}\` (source: \`${row.source}\`)`)
			}
		}
	}
}

main()
