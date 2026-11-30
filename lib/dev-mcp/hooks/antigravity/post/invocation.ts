#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Antigravity PostInvocation hook: drains file edits recorded by `post/tool-use.ts` during the
 * invocation, runs symbol-precheck and Vale prose checks, and injects findings via `injectSteps`.
 *
 * Error-severity Vale findings set `terminationBehavior: "force_continue"`
 * so the agent fixes the flagged lines right away.
 * Symbol-precheck findings are advisory and inject context without forcing an extra turn.
 */

import { readStandardInputJSON } from "@mailwoman/core/fs/readers"
import { repoRootPath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { isAbsolute, relative, resolvePath } from "path-ts"

import { drainPendingEdits } from "#dev-mcp/hooks/antigravity/edit-queue"

function isInsideRepository(filePath: string, repoRoot: string, cwd: string): boolean {
	const resolved = resolvePath(cwd, filePath)
	const repoRelative = relative(repoRoot, resolved).replaceAll("\\", "/")

	return repoRelative.length > 0 && !repoRelative.startsWith("..") && !isAbsolute(repoRelative)
}

async function main(): Promise<void> {
	const payload = await readStandardInputJSON<Record<string, unknown>>().catch(() => null)
	const conversationID = typeof payload?.conversationId === "string" ? payload.conversationId : ""

	if (!conversationID) {
		process.stdout.write("{}")

		return
	}

	const edits = await drainPendingEdits(conversationID)

	if (!edits.length) {
		process.stdout.write("{}")

		return
	}

	const repoRoot = repoRootPath().replace(/\/$/u, "")
	const cwd = typeof payload?.cwd === "string" && payload.cwd ? payload.cwd : repoRoot
	const repoEdits = edits.filter((edit) => isInsideRepository(edit.filePath, repoRoot, cwd))

	if (!repoEdits.length) {
		process.stdout.write("{}")

		return
	}

	const [{ lintEditedFile }, { extractDeclaredSymbols, findDeclarations, formatFindings, selectReportable }] =
		await Promise.all([import("#dev-mcp/hooks/vale/edit/check"), import("#dev-mcp/symbol")])

	const messages: string[] = []
	let hasValeErrors = false

	for (const edit of repoEdits) {
		const declared = extractDeclaredSymbols(edit.source)

		if (!declared.length) continue

		const findings = selectReportable(findDeclarations(declared, { cwd }), {
			writingFile: relative(cwd, resolvePath(cwd, edit.filePath)),
		})

		const note = formatFindings(findings, declared)

		if (note) {
			messages.push(note)
		}
	}

	const uniquePaths = [...new Set(repoEdits.map((edit) => resolvePath(cwd, edit.filePath)))]

	for (const filePath of uniquePaths) {
		const report = await lintEditedFile(filePath, cwd)

		if (report) {
			messages.push(report)
			hasValeErrors = true
		}
	}

	if (!messages.length) {
		process.stdout.write("{}")

		return
	}

	process.stdout.write(
		stringifyJSON({
			injectSteps: messages.map((systemMessage) => ({ systemMessage: { systemMessage } })),
			...(hasValeErrors ? { terminationBehavior: "force_continue" } : {}),
		})
	)
}

try {
	await main()
} catch {
	process.stdout.write("{}")
}
