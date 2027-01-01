// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Verifies that every relative Markdown or HTML link in the root `README.md`
 * and its localized `README.<locale>.md` siblings resolves to an existing path on disk.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { dirname, relative, resolvePath } from "path-ts"
import { TextSpliterator } from "spliterator"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"
import { trackedSourcePaths } from "#repo-health/tracked-sources"

const ROOT_README_PATTERN = /^README(?:\.[^/]+)?\.md$/u
const FENCE_DELIMITER = /^\s*(?:```|~~~)/u
const MARKDOWN_LINK = /!?\[[^\]]*\]\((?<target>[^)\s]+)(?:\s+["'][^"']*["'])?\)/gu
const HTML_LINK = /\b(?:href|src)=["'](?<target>[^"']+)["']/gu

function isRelativeFilesystemTarget(target: string): boolean {
	if (target.startsWith("#") || target.startsWith("mailto:") || /^[a-z][a-z0-9+.-]*:/iu.test(target)) {
		return false
	}

	return target.startsWith("./") || target.startsWith("../")
}

function stripFragmentAndQuery(target: string): string {
	return target.split("#")[0]!.split("?")[0]!
}

async function checkFileRelativeLinks(repoRoot: string, absoluteFile: string): Promise<Diagnostic[]> {
	const file = relative(repoRoot, absoluteFile)
	const baseDir = dirname(absoluteFile)
	const source = await readLocalTextFile(absoluteFile)
	const diagnostics: Diagnostic[] = []
	let inFence = false
	let lineNumber = 0

	for (const line of TextSpliterator.from(source, { skipEmpty: false })) {
		lineNumber++

		if (FENCE_DELIMITER.test(line)) {
			inFence = !inFence

			continue
		}

		if (inFence) continue

		const targets: string[] = []

		for (const match of line.matchAll(MARKDOWN_LINK)) {
			const target = match.groups?.["target"]

			if (target) {
				targets.push(target)
			}
		}

		for (const match of line.matchAll(HTML_LINK)) {
			const target = match.groups?.["target"]

			if (target) {
				targets.push(target)
			}
		}

		for (const rawTarget of targets) {
			if (!isRelativeFilesystemTarget(rawTarget)) continue

			const cleanTarget = stripFragmentAndQuery(rawTarget)

			if (!cleanTarget) continue

			const resolved = resolvePath(baseDir, cleanTarget)

			if (!(await pathExists(resolved))) {
				diagnostics.push({
					severity: DiagnosticSeverity.Error,
					file,
					line: lineNumber,
					message: `Relative link \`${rawTarget}\` does not exist on disk.`,
					details: null,
				})
			}
		}
	}

	return diagnostics
}

/**
 * Checks that every relative link in root `README.md` and `README.*.md` points to an existing path.
 */
export const markdownLinksCheck: RepoCheck = {
	id: "markdown-links",
	description: "Every relative Markdown or HTML link in root README.md and README.*.md resolves to an existing path.",
	async run(context) {
		const candidates = await trackedSourcePaths(context, {
			globs: ["README.md", "README.*.md"],
			existingOnly: true,
		})

		const rootFiles = candidates.filter((filePath) => ROOT_README_PATTERN.test(relative(context.repoRoot, filePath)))
		const diagnostics: Diagnostic[] = []

		for (const filePath of rootFiles) {
			diagnostics.push(...(await checkFileRelativeLinks(context.repoRoot, filePath)))
		}

		return diagnostics
	},
}
