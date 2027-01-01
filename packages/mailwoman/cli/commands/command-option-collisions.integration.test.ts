// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Guard command-owned flags against root-owned --help/--version and -h/-v.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { relative, sep } from "path-ts"
import { Globerator } from "spliterator/node/fs"
import * as ts from "typescript/ast"
import { API } from "typescript/sync"
import { describe, expect, test } from "vitest"

const RESERVED_FLAGS = new Set(["version", "help"])
const RESERVED_ALIASES = new Set(["v", "h"])

const COMMAND_ROOTS = [
	workspacePath("mailwoman", "cli", "commands"),
	workspacePath("mailwoman", "cli", "native", "commands"),
]

async function listCommandModules(): Promise<string[]> {
	const files: string[] = []

	for (const root of COMMAND_ROOTS) {
		for await (const file of Globerator.files(["ts", "tsx"], { cwd: root, absolute: true })) {
			if (!file.endsWith(".test.ts")) {
				files.push(file)
			}
		}
	}

	return files.toSorted()
}

function unwrap(expression: ts.Expression): ts.Expression {
	let current = expression

	while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) {
		current = current.expression
	}

	return current
}

function propertyName(property: ts.ObjectLiteralElementLike): string | null {
	if (ts.isSpreadAssignment(property)) return null

	return property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
		? property.name.text
		: null
}

function commandSpec(source: ts.SourceFile): ts.ObjectLiteralExpression | null {
	for (const statement of source.statements) {
		if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
			continue

		for (const declaration of statement.declarationList.declarations) {
			if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "spec" || !declaration.initializer) continue
			const expression = unwrap(declaration.initializer)

			if (ts.isObjectLiteralExpression(expression)) return expression
		}
	}

	return null
}

describe("command option names never collide with root flags", () => {
	test("every command has an inspectable spec with no reserved flags", async () => {
		const collisions: string[] = []
		const missing: string[] = []
		using api = new API()

		for (const file of await listCommandModules()) {
			const text = await readLocalTextFile(file)

			if (!/export default |export async function run/u.test(text)) continue

			using retained = api.createSourceFile(file, text, {
				scriptKind: file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
			})

			const source = retained.sourceFile

			const spec = commandSpec(source)

			const commandPath = COMMAND_ROOTS.map((root) => relative(root, file))
				.find((path) => !path.startsWith(".."))!
				.replace(/\.(?:ts|tsx)$/u, "")
				.split(sep)
				.join(" ")

			if (!spec) {
				missing.push(commandPath)

				continue
			}

			const optionsProperty = spec.properties.find((property) => propertyName(property) === "options")

			if (!optionsProperty || !ts.isPropertyAssignment(optionsProperty)) continue
			const options = unwrap(optionsProperty.initializer)

			if (!ts.isObjectLiteralExpression(options)) {
				missing.push(`${commandPath}: options is not an object literal`)

				continue
			}

			for (const option of options.properties) {
				const name = propertyName(option)

				if (name && RESERVED_FLAGS.has(name)) {
					collisions.push(`${commandPath}: --${name}`)
				}

				if (!ts.isPropertyAssignment(option)) continue
				const descriptor = unwrap(option.initializer)

				if (!ts.isObjectLiteralExpression(descriptor)) continue
				const short = descriptor.properties.find((property) => propertyName(property) === "short")

				if (
					short &&
					ts.isPropertyAssignment(short) &&
					ts.isStringLiteral(short.initializer) &&
					RESERVED_ALIASES.has(short.initializer.text)
				) {
					collisions.push(`${commandPath}: -${short.initializer.text}`)
				}
			}
		}

		expect(missing).toEqual([])
		expect(collisions).toEqual([])
	})
})
