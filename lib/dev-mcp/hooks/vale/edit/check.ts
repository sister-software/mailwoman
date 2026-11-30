#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Claude Code PostToolUse hook: run the file an Edit or Write changed through the Vale surface CI runs.
 *
 *   Return any findings immediately so the author can fix them before `yarn lint`.
 *
 *   The surface follows the extension and is the one `config/vale/lint-prose.ts` already owns.
 *   This hook passes the path and reads the verdict rather than carrying its own
 *   copy of the pathspecs, the exclusions or the config choice.
 *
 *   A path the surface excludes, or one git doesn't track, reports clean.
 *
 *   Every failure path is silence, the same interface as `symbol-precheck.ts`: a hook that
 *   throws on an unanticipated payload is a broken session rather than a missing hint.
 *
 *   Registered in `.claude/settings.json` under `hooks.PostToolUse` with matcher `Write|Edit`.
 */

import { readStandardInputJSON } from "@mailwoman/core/fs/readers"
import { repoRootPath, repoRootPathBuilder } from "@mailwoman/core/paths"
import { isProcessError, runFile } from "@mailwoman/core/scripting/process"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { relative, resolvePath } from "path-ts"

/**
 * `docs-vocab` is deliberately absent: it runs the same rules over a narrower set,
 * so `docs` already covers its files and a second pass would report each finding twice.
 */
const CODE_EXTENSIONS = [".ts", ".tsx", ".py", ".yaml", ".yml"]
const DOC_EXTENSIONS = [".md", ".mdx"]

function surfaceFor(filePath: string): "code" | "docs" | null {
	// A suffix test rather than `extname`: path-ts reads the extension out of the path's TYPE,
	// so a value widened to `string` answers `""` and every arm of a switch over it is unreachable.
	if (CODE_EXTENSIONS.some((extension) => filePath.endsWith(extension))) return "code"

	if (DOC_EXTENSIONS.some((extension) => filePath.endsWith(extension))) return "docs"

	return null
}

/**
 * Resolves `rawPath` against `cwd` and returns its repository-relative path,
 * or null when it sits outside the repository.
 */
function repoRelativePath(rawPath: string, cwd: string): string | null {
	const repoRelative = relative(repoRootPath(), resolvePath(cwd, rawPath))

	// A scratch file outside the checkout isn't a prose surface.
	// After resolution, `..` marks a path outside the checkout.
	return repoRelative.startsWith("..") ? null : repoRelative
}

/**
 * The edited path the payload names, repo-relative, or null when it names none
 * or identifies one outside the repository.
 */
function editedPath(payload: Record<string, unknown> | null): string | null {
	const input = payload?.tool_input

	if (typeof input !== "object" || !input) return null

	const filePath = (input as { file_path?: unknown }).file_path

	if (typeof filePath !== "string" || !filePath) return null

	const cwd = typeof payload?.cwd === "string" ? payload.cwd : repoRootPath()

	return repoRelativePath(filePath, cwd)
}

/**
 * Runs the repository's Vale prose check on one edited file and returns a formatted finding message
 * when error-severity alerts are present, or null when the file is clean or outside scope.
 */
export async function lintEditedFile(rawPath: string, cwd: string = repoRootPath()): Promise<string | null> {
	const filePath = repoRelativePath(rawPath, cwd)

	if (!filePath) return null

	const surface = surfaceFor(filePath)

	if (!surface) return null

	const linter = repoRootPathBuilder("config", "vale", "lint-prose.ts")

	// Vale exits non-zero when it has error-severity findings, so the report is on stdout
	// in both cases and the exit code provides no separate signal.
	const report = await runFile(process.execPath, [linter, "-s", surface, filePath], {
		cwd: repoRootPathBuilder(),
		maxBuffer: 8 * 1024 * 1024,
	}).catch((error: unknown) => (isProcessError(error) ? error : null))

	const output = (report?.stdout ?? "").trim()
	// Sum across every Vale summary line because `code` runs both `.vale-code.ini`
	// and `.vale-code-terms.ini`.
	// A clean run prints `✔ 0 errors, 0 warnings …`, and absent summaries sum to zero.
	let errorCount = 0

	for (const match of output.matchAll(/^[✔✖⚠]\s+(\d+)\s+error/gmu)) {
		errorCount += Number(match[1] ?? 0)
	}

	if (!errorCount) return null

	return (
		`Prose check on ${filePath}, the same rules \`yarn lint\` runs:\n\n${output}\n\n` +
		"Fix the flagged lines in this file now. Replace each flagged phrase with the concrete claim it hides " +
		"rather than deleting the word. A comment states the invariant, the constraint, or why an obvious " +
		"implementation is unsafe."
	)
}

async function main(): Promise<void> {
	const payload = await readStandardInputJSON<Record<string, unknown>>().catch(() => null)
	const filePath = editedPath(payload)

	if (!filePath) return

	const reason = await lintEditedFile(filePath, repoRootPath())

	if (!reason) return

	process.stdout.write(stringifyJSON({ decision: "block", reason }))
}

// oxlint-disable-next-line sister-software/no-process-globals -- executable-entry detection has no project helper.
const entryPath = process.argv[1]

if (entryPath && import.meta.filename === resolvePath(entryPath)) {
	await main().catch(() => void 0)
}
