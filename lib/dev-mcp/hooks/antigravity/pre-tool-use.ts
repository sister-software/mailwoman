#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Antigravity PreToolUse hook: applies the shell write guard to `run_command` and denies
 * direct `read_file` access to held-out evaluation and coarse-placer JSONL files.
 *
 * The shell command rules live in `#dev-mcp/hooks/bash/write/rules`.
 * This adapter maps Antigravity's camelCase `toolCall` payload into those checks
 * and writes `{ decision }` on stdout.
 *
 * Unreadable payloads or internal errors admit the tool call rather than halting the session.
 */

import { readStandardInputJSON } from "@mailwoman/core/fs/readers"
import { repoRootPath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { relative, resolvePath } from "path-ts"

import { judgeCommand } from "#dev-mcp/hooks/bash/write/rules"

const DENIED_READ_PATTERN = /^data\/(?:coarse-placer|eval)\/.+\.jsonl$/u

function isDeniedReadPath(rawPath: string, repoRoot: string, cwd: string): boolean {
	const resolved = resolvePath(cwd, rawPath)
	const repoRelative = relative(repoRoot, resolved).replaceAll("\\", "/")

	return !repoRelative.startsWith("..") && DENIED_READ_PATTERN.test(repoRelative)
}

async function main(): Promise<void> {
	const payload = await readStandardInputJSON<Record<string, unknown>>().catch(() => null)
	const toolCall = payload?.toolCall

	if (typeof toolCall !== "object" || toolCall == null) {
		process.stdout.write(stringifyJSON({ decision: "allow" }))

		return
	}

	const { name, args } = toolCall as { name?: unknown; args?: unknown }
	const argRecord = typeof args === "object" && args != null ? (args as Record<string, unknown>) : null
	const repoRoot = repoRootPath().replace(/\/$/u, "")
	const cwd = typeof payload?.cwd === "string" && payload.cwd ? payload.cwd : repoRoot

	if (name === "run_command") {
		const command = argRecord?.CommandLine

		if (typeof command === "string" && command.trim()) {
			const refusal = judgeCommand(command, repoRoot, cwd)

			if (refusal) {
				process.stdout.write(
					stringifyJSON({
						decision: "deny",
						reason: `${refusal.reason} ${refusal.guidance}`,
					})
				)

				return
			}
		}
	}

	if (name === "read_file") {
		const filePath = argRecord?.Path

		if (typeof filePath === "string" && filePath && isDeniedReadPath(filePath, repoRoot, cwd)) {
			process.stdout.write(
				stringifyJSON({
					decision: "deny",
					reason:
						"Direct reads of JSONL files under data/eval/ or data/coarse-placer/ are disallowed to keep " +
						"held-out evaluation data uncontaminated.",
				})
			)

			return
		}
	}

	process.stdout.write(stringifyJSON({ decision: "allow" }))
}

try {
	await main()
} catch {
	process.stdout.write(stringifyJSON({ decision: "allow" }))
}
