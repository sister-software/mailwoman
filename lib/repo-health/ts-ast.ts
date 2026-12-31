// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The one TS-AST import-specifier walk the source-level guards share.
 */

import * as ts from "typescript/ast"
import { API, type ReadConfigFileResponse } from "typescript/sync"

let sharedAPI: API | null = null

/**
 * Returns the shared synchronous TypeScript 7 compiler API client for this process.
 *
 * The native server process is unreferenced and terminated automatically on process exit.
 */
export function sharedTypeScriptAPI(): API {
	sharedAPI ??= new API()

	return sharedAPI
}

/**
 * Parses `text` as a TypeScript syntax tree using the shared TypeScript 7 compiler API.
 *
 * The remote lease is released immediately after copying the AST into the JS process.
 */
export function parseTypeScriptSource(
	fileName: string,
	text: string,
	scriptKind: ts.ScriptKind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
): ts.SourceFile {
	using retained = sharedTypeScriptAPI().createSourceFile(fileName, text, { scriptKind })

	return retained.sourceFile
}

/**
 * Parses a JSON-with-comments `tsconfig.json` string using the shared TypeScript 7 compiler API.
 */
export function parseTypeScriptConfigText(fileName: string, text: string): ReadConfigFileResponse {
	return sharedTypeScriptAPI().parseConfigFileTextToJson(fileName, text)
}

export interface ModuleSpecifierOptions {
	/**
	 * Keep declaration-level type-only specifiers: `import type` / `export type`
	 * declarations and `import("x")` type positions.
	 *
	 * Node's type stripping erases those, so a guard about what runs leaves them out
	 * (`docs/sidebars.ts` relies on that — it takes a Docusaurus type with no install);
	 * a guard about the package interface keeps them.
	 * A specifier-level `{ type Foo }` still emits the declaration and is collected either way.
	 */
	includeTypeOnly?: boolean
}

/**
 * Every module specifier `source` imports, re-exports, or dynamically imports,
 * in document order, as the string literal that holds it.
 *
 * A rewriter needs the node rather than its text.
 * Two specifiers in one file can read alike. and the offsets are the only thing that tells them
 * apart. {@linkcode moduleSpecifiers} is the text-only reading of the same walk, so a guard
 * that counts specifiers and a fixer that edits them can never disagree about which ones exist.
 *
 * String-literal-like specifiers are collected.
 * A no-substitution template literal counts, since `` import(`./x.ts`) ``
 * resolves exactly as the quoted form does.
 */
export function moduleSpecifierLiterals(
	source: ts.SourceFile,
	options: ModuleSpecifierOptions = {}
): ts.StringLiteralLikeNode[] {
	const specifiers: ts.StringLiteralLikeNode[] = []

	const visit = (node: ts.Node): void => {
		let specifier: ts.Node | null = null

		if (ts.isImportDeclaration(node)) {
			// `phaseModifier` rather than the deprecated `isTypeOnly`: it also distinguishes `import defer`, which runs.
			if (options.includeTypeOnly || node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) {
				specifier = node.moduleSpecifier
			}
		} else if (ts.isExportDeclaration(node)) {
			if (options.includeTypeOnly || !node.isTypeOnly) {
				specifier = node.moduleSpecifier ?? null
			}
		} else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
			specifier = node.arguments[0] ?? null
		} else if (options.includeTypeOnly && ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
			specifier = node.argument.literal
		}

		if (specifier && ts.isStringLiteralLikeNode(specifier)) {
			specifiers.push(specifier)
		}

		node.forEachChild(visit)
	}

	visit(source)

	return specifiers
}

/**
 * The text of every module specifier {@linkcode moduleSpecifierLiterals} collects, in document order.
 */
export function moduleSpecifiers(source: ts.SourceFile, options: ModuleSpecifierOptions = {}): string[] {
	return moduleSpecifierLiterals(source, options).map((literal) => literal.text)
}
