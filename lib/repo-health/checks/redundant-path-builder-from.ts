// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reports `PathBuilder.from(value, …)` calls whose first argument is already strictly
 *   typed as `PathBuilder<…>` rather than `string` or `PathBuilderLike`.
 *
 *   A `PathBuilder` is already callable (`builder("sub", "file")`), so wrapping it
 *   in `PathBuilder.from(…)` adds noise without changing behavior.
 *   Calls at `string | PathBuilderLike` boundaries remain permitted.
 */

import { isPresent } from "@mailwoman/core/values/objects"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { relative } from "path-ts"
import * as ts from "typescript/ast"
import {
	type Checker,
	isUnionType,
	JsxEmit,
	ModuleKind,
	ModuleResolutionKind,
	ScriptTarget,
	type Type,
} from "typescript/sync"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"
import { PACKAGE_SOURCE_GLOBS, trackedSourcePaths } from "#repo-health/tracked-sources"
import { sharedTypeScriptAPI } from "#repo-health/ts-ast"

function isStrictPathBuilderType(checker: Checker, type: Type): boolean {
	if (isUnionType(type)) {
		const members = type.getTypes()

		return members.length > 0 && members.every((member) => isStrictPathBuilderType(checker, member))
	}

	const rendered = checker.typeToString(type)

	return rendered === "PathBuilder" || rendered.startsWith("PathBuilder<")
}

function resolvePathTsDeclaration(): string {
	return resolveModulePath("path-ts").toString().replace(/\.js$/u, ".d.ts")
}

function findRedundantPathBuilderFrom(repoRoot: string, absoluteFiles: readonly string[]): Diagnostic[] {
	if (!absoluteFiles.length) return []

	using program = sharedTypeScriptAPI().createProgram(absoluteFiles, {
		target: ScriptTarget.ESNext,
		module: ModuleKind.NodeNext,
		moduleResolution: ModuleResolutionKind.NodeNext,
		allowImportingTsExtensions: true,
		rewriteRelativeImportExtensions: true,
		jsx: JsxEmit.ReactJSX,
		strict: true,
		skipLibCheck: true,
		noEmit: true,
		paths: {
			"path-ts": [resolvePathTsDeclaration()],
		},
	})

	const checker = program.getProject().checker
	const diagnostics: Diagnostic[] = []

	for (const absolutePath of absoluteFiles) {
		const sourceFile = program.getSourceFile(absolutePath)

		if (!sourceFile) continue

		const relativeFile = relative(repoRoot, absolutePath)

		const visit = (node: ts.Node): void => {
			if (
				ts.isCallExpression(node) &&
				ts.isPropertyAccessExpression(node.expression) &&
				ts.isIdentifier(node.expression.expression) &&
				node.expression.expression.text === "PathBuilder" &&
				node.expression.name.text === "from" &&
				node.arguments.length
			) {
				const firstArg = node.arguments[0]!
				const argType = checker.getTypeAtLocation(firstArg)

				if (isStrictPathBuilderType(checker, argType)) {
					const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
					const exprText = firstArg.getText(sourceFile)

					const suggestion =
						node.arguments.length === 1 ? `use \`${exprText}\` directly` : `call \`${exprText}(…)\` directly`

					diagnostics.push({
						severity: DiagnosticSeverity.Error,
						file: relativeFile,
						line: line + 1,
						message: `Redundant \`PathBuilder.from(…)\`: \`${exprText}\` is already a \`PathBuilder\` — ${suggestion}.`,
						details: null,
					})
				}
			}

			node.forEachChild(visit)
		}

		visit(sourceFile)
	}

	return diagnostics
}

/**
 * Repository-health check forbidding redundant `PathBuilder.from(x)` calls
 * when `x` is already a `PathBuilder`.
 */
export const redundantPathBuilderFromCheck: RepoCheck = {
	id: "redundant-path-builder-from",
	description: "No redundant `PathBuilder.from(x)` when `x` is already strictly typed as a `PathBuilder`.",
	async run(context) {
		const sourcePaths = await trackedSourcePaths(context, {
			globs: PACKAGE_SOURCE_GLOBS,
			existingOnly: true,
		})

		const matched = await Promise.all(
			sourcePaths.map(async (absolutePath) => {
				const text = await readLocalTextFile(absolutePath)

				return text.includes("PathBuilder.from(") ? absolutePath : null
			})
		)

		const candidates = matched.filter(isPresent)

		return findRedundantPathBuilderFrom(context.repoRoot, candidates)
	},
}
