// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Flags `PathBuilder.from(arg, …)` calls whose first argument is statically
 *   known to already produce a `PathBuilder` (such as `PathBuilder.from(…)`,
 *   `resolvePathBuilder(…)`, `dataRootPath(…)`, or `scratch.path(…)`).
 */

import type { AstNode } from "@sister.software/oxlint-config/plugin-types"

const PATH_BUILDER_FACTORIES = new Set([
	"configRootPath",
	"dataRootPath",
	"databaseRootPath",
	"repoRootPathBuilder",
	"resolvePathBuilder",
])

function knownPathBuilderSource(argument: AstNode | null | undefined): string | null {
	if (!argument || argument.type !== "CallExpression") return null

	const callee = argument.callee

	if (!callee) return null

	if (callee.type === "Identifier" && callee.name) {
		if (PATH_BUILDER_FACTORIES.has(callee.name) || callee.name.endsWith("DatabaseRoot")) {
			return `${callee.name}(…)`
		}

		return null
	}

	if (callee.type === "MemberExpression" || callee.type === "StaticMemberExpression") {
		if (
			callee.object?.type === "Identifier" &&
			callee.object.name === "PathBuilder" &&
			callee.property?.type === "Identifier" &&
			callee.property.name === "from"
		) {
			return "PathBuilder.from(…)"
		}

		if (callee.property?.type === "Identifier" && callee.property.name === "path") {
			return "….path(…)"
		}
	}

	return null
}

/**
 * Oxlint rule forbidding redundant `PathBuilder.from(…)` over known `PathBuilder` factories.
 */
export const noRedundantPathBuilderFromRule = {
	meta: {
		name: "no-redundant-path-builder-from",
		type: "suggestion",
		schema: [],
	},
	create(context: { report(descriptor: { node: unknown; message: string }): void }) {
		return {
			CallExpression(node: AstNode) {
				const callee = node.callee

				if (!callee) return

				if (callee.type !== "MemberExpression" && callee.type !== "StaticMemberExpression") return

				if (
					callee.object?.type !== "Identifier" ||
					callee.object.name !== "PathBuilder" ||
					callee.property?.type !== "Identifier" ||
					callee.property.name !== "from"
				) {
					return
				}

				const source = knownPathBuilderSource(node.arguments?.[0])

				if (!source) return

				context.report({
					node,
					message:
						`\`${source}\` already returns a \`PathBuilder\`. Call it directly (e.g. \`builder("sub")\`) ` +
						"instead of wrapping it in `PathBuilder.from(…)`.",
				})
			},
		}
	},
}
