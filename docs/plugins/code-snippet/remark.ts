// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Fills a fenced code block from the snippet file its info string points at.
 *
 *   A page writes an empty fence such as ` ```ts file=./start.snippet.mts `, and the build replaces its
 *   content with the file's text. The snippet file is the only copy of the example. oxlint lints it,
 *   `yarn compile` type-checks it against the workspace packages, and a release smoke test can run it.
 *
 *   A path resolves against the page's directory.
 *   The build fails if the file is missing or the fence contains text alongside its `file=` attribute.
 *
 *   The empty fence keeps a second copy of the example out of the page.
 */

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { dirname, resolvePath } from "path-ts"
import type { Node } from "unist"
import { visit } from "unist-util-visit"

interface CodeNode extends Node {
	type: "code"
	meta?: string | null
	value: string
}

/**
 * The `file=<path>` attribute of a fence's info string.
 */
const FILE_ATTRIBUTE = /(?:^|\s)file=(\S+)/

function isCodeNode(node: Node): node is CodeNode {
	return node.type === "code"
}

/**
 * Returns a fence's snippet path and its info string without the attribute,
 * or `null` for a fence without one.
 */
export function snippetReference(meta: string | null | undefined): { path: string; meta: string | null } | null {
	const match = FILE_ATTRIBUTE.exec(meta ?? "")

	if (!match) return null

	const rest = meta!.replace(FILE_ATTRIBUTE, "").trim()

	return { path: match[1]!, meta: rest || null }
}

/**
 * Maps a localized i18n page directory back to its English source directory so translated
 * MDX pages reuse the single typechecked `.snippet.mts` file rather than duplicating it.
 */
function fallbackEnglishSnippetPath(pagePath: string, snippetPath: string): string | null {
	const normalized = pagePath.replaceAll("\\", "/")
	const docsMatch = /^(.+\/docs)\/i18n\/[^/]+\/docusaurus-plugin-content-docs\/current\/(.+)$/.exec(normalized)

	if (docsMatch) {
		return resolvePath(dirname(`${docsMatch[1]}/articles/${docsMatch[2]}`), snippetPath)
	}

	const pagesMatch = /^(.+\/docs)\/i18n\/[^/]+\/docusaurus-plugin-content-pages\/(.+)$/.exec(normalized)

	if (pagesMatch) {
		return resolvePath(dirname(`${pagesMatch[1]}/src/pages/${pagesMatch[2]}`), snippetPath)
	}

	return null
}

/**
 * The remark plugin that fills each `file=` fence from its snippet file.
 */
export default function remarkCodeSnippet() {
	return async (tree: Node, file: { path?: string }) => {
		const fences: Array<{ node: CodeNode; path: string; meta: string | null }> = []

		visit(tree, isCodeNode, (node: CodeNode) => {
			const reference = snippetReference(node.meta)

			if (reference) {
				fences.push({ node, ...reference })
			}
		})

		for (const { node, path, meta } of fences) {
			if (!file.path) throw new Error(`a fence includes ${path}, and the page has no path to resolve it against`)

			if (node.value.trim()) {
				throw new Error(
					`${file.path}: the fence that includes ${path} holds text of its own; the file is the only copy`
				)
			}

			const localTarget = resolvePath(dirname(file.path), path)
			const fallbackTarget = !isFileSync(localTarget) ? fallbackEnglishSnippetPath(file.path, path) : null
			const resolved = fallbackTarget && isFileSync(fallbackTarget) ? fallbackTarget : localTarget
			const text = await readLocalTextFile(resolved)

			node.value = text.replace(/\n$/, "")
			node.meta = meta
		}
	}
}
