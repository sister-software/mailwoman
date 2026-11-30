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
import { isAbsolute, relative, resolvePath } from "path-ts"

import { ANTIGRAVITY_GUIDANCE_TOOLS, judgeCommand } from "#dev-mcp/hooks/bash/write/rules"

const DENIED_READ_REASON =
	"Direct reads of JSONL files under data/eval/ or data/coarse-placer/ are disallowed to keep " +
	"held-out evaluation data uncontaminated."

const DENIED_READ_PATTERN = /^data\/(?:coarse-placer|eval)\/.+\.jsonl$/u
const DENIED_GLOB_PATTERN = /^data\/(?:coarse-placer|eval)\/.*[*?[]/u
const DENIED_DIRECTORY_PATTERN = /^data\/(?:coarse-placer|eval)(?:\/|$)/u
const NON_JSONL_TEXT_EXTENSION = /\.(?:md|mdx|json|txt|ts|tsx|yaml|yml)$/u

const CONTENT_READERS = new Set([
	"awk",
	"cat",
	"column",
	"comm",
	"diff",
	"grep",
	"head",
	"jq",
	"paste",
	"rg",
	"sed",
	"sort",
	"tac",
	"tail",
	"tr",
	"uniq",
	"xxd",
])

const DIRECTORY_SEARCHERS = new Set(["grep", "rg"])
const PATTERN_FIRST_READERS = new Set(["awk", "grep", "jq", "rg", "sed"])

const CONTROL_FLOW_WORDS = new Set(["do", "done", "then", "elif", "else", "fi", "esac", "while", "until", "if", "case"])
const WRAPPERS = new Set(["command", "env", "nohup", "time", "timeout", "xargs"])
const WRAPPER_ARGUMENT = /^(?:-|\d)/u

const EXPLICIT_PATTERN_FLAGS = new Set(["-e", "--regexp", "--expression", "-f", "--file", "--from-file"])
const FILE_FLAGS = new Set(["-f", "--file", "--from-file"])

const SINGLE_VALUE_FLAGS = new Set([
	"-e",
	"--regexp",
	"--expression",
	"-f",
	"--file",
	"--from-file",
	"-m",
	"--max-count",
	"-A",
	"-B",
	"-C",
	"--after-context",
	"--before-context",
	"--context",
	"-g",
	"--glob",
	"--iglob",
	"-t",
	"--type",
	"-T",
	"--type-not",
	"-j",
	"--threads",
	"--include",
	"--exclude",
	"--exclude-dir",
	"--color",
	"--encoding",
	"-F",
	"--field-separator",
	"-v",
	"--assign",
	"--indent",
	"-L",
])

const DOUBLE_VALUE_FLAGS = new Set(["--arg", "--argjson"])
const NAMED_FILE_FLAGS = new Set(["--slurpfile", "--rawfile"])

function repoRelativeTarget(rawPath: string, repoRoot: string, cwd: string): string | null {
	if (!rawPath || rawPath.includes("$")) return null

	const resolved = resolvePath(cwd, rawPath)
	const repoRelative = relative(repoRoot, resolved).replaceAll("\\", "/")

	if (repoRelative.startsWith("..") || isAbsolute(repoRelative)) return null

	return repoRelative
}

function isDeniedReadPath(rawPath: string, repoRoot: string, cwd: string): boolean {
	const repoRelative = repoRelativeTarget(rawPath, repoRoot, cwd)

	return repoRelative != null && DENIED_READ_PATTERN.test(repoRelative)
}

function isDeniedShellFileTarget(rawPath: string, repoRoot: string, cwd: string): boolean {
	const repoRelative = repoRelativeTarget(rawPath, repoRoot, cwd)

	if (repoRelative == null) return false

	return DENIED_READ_PATTERN.test(repoRelative) || DENIED_GLOB_PATTERN.test(repoRelative)
}

function isDeniedSearchTarget(rawPath: string, repoRoot: string, cwd: string): boolean {
	const repoRelative = repoRelativeTarget(rawPath, repoRoot, cwd)

	if (repoRelative == null) return false

	if (DENIED_READ_PATTERN.test(repoRelative) || DENIED_GLOB_PATTERN.test(repoRelative)) return true

	return DENIED_DIRECTORY_PATTERN.test(repoRelative) && !NON_JSONL_TEXT_EXTENSION.test(repoRelative)
}

/**
 * Splits a shell command into unquoted word lists per command segment while preserving single `<` redirects.
 */
function splitShellSegments(command: string): string[][] {
	const withoutHeredocs = command.replaceAll(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[\s\S]*?^\t*\2$/gmu, " ")
	const segments: string[][] = []
	let words: string[] = []
	let current = ""
	let hasToken = false
	let quote: "'" | '"' | null = null

	const flushWord = (): void => {
		if (hasToken) {
			words.push(current)
			current = ""
			hasToken = false
		}
	}

	const flushSegment = (): void => {
		flushWord()

		if (words.length) {
			segments.push(words)
			words = []
		}
	}

	for (let index = 0; index < withoutHeredocs.length; index += 1) {
		const ch = withoutHeredocs[index]!
		const next = withoutHeredocs[index + 1]

		if (quote === "'") {
			if (ch === "'") {
				quote = null
			} else {
				current += ch
				hasToken = true
			}

			continue
		}

		if (quote === '"') {
			if (ch === "\\" && (next === '"' || next === "\\" || next === "$" || next === "`")) {
				current += next
				hasToken = true
				index += 1
			} else if (ch === '"') {
				quote = null
			} else {
				current += ch
				hasToken = true
			}

			continue
		}

		if (ch === "\\" && next != null) {
			current += next
			hasToken = true
			index += 1

			continue
		}

		if (ch === "'" || ch === '"') {
			quote = ch
			hasToken = true

			continue
		}

		if (ch === "\n" || ch === ";" || ch === "|" || ch === "&") {
			flushSegment()

			if ((ch === "|" || ch === "&") && next === ch) {
				index += 1
			}

			continue
		}

		if ((ch === "$" || ch === "<") && next === "(") {
			flushSegment()
			index += 1

			continue
		}

		if (ch === "(") {
			flushSegment()

			continue
		}

		if (ch === ")") {
			flushWord()

			continue
		}

		if (ch === "<") {
			if (next === "<") {
				flushWord()
				index += withoutHeredocs[index + 2] === "<" ? 2 : 1

				continue
			}

			if (next === "&") {
				flushWord()
				index += 1

				continue
			}

			flushWord()
			words.push("<")

			continue
		}

		if (/\s/u.test(ch)) {
			flushWord()

			continue
		}

		current += ch
		hasToken = true
	}

	flushSegment()

	return segments
}

function segmentReadsDeniedPath(words: string[], repoRoot: string, cwd: string): { denied: boolean; nextCwd?: string } {
	const commandWords: string[] = []

	for (let index = 0; index < words.length; index += 1) {
		const token = words[index]!

		if (token === "<") {
			const target = words[index + 1]

			if (target && isDeniedShellFileTarget(target, repoRoot, cwd)) {
				return { denied: true }
			}

			index += 1

			continue
		}

		commandWords.push(token)
	}

	let remaining = commandWords

	while (
		remaining.length &&
		(/^[A-Za-z_][A-Za-z0-9_]*=/u.test(remaining[0]!) || remaining[0] === "!" || CONTROL_FLOW_WORDS.has(remaining[0]!))
	) {
		remaining = remaining.slice(1)
	}

	while (remaining.length && WRAPPERS.has(remaining[0]!.replace(/^.*\//u, ""))) {
		remaining = remaining.slice(1)

		while (remaining.length && WRAPPER_ARGUMENT.test(remaining[0]!)) {
			remaining = remaining.slice(1)
		}
	}

	if (!remaining.length) return { denied: false }

	const head = remaining[0]!.replace(/^.*\//u, "")

	if (head === "cd") {
		const target = remaining[1]

		if (target && !target.includes("$")) {
			return { denied: false, nextCwd: isAbsolute(target) ? target : resolvePath(cwd, target) }
		}

		return { denied: false }
	}

	if (!CONTENT_READERS.has(head)) return { denied: false }

	const isPatternFirst = PATTERN_FIRST_READERS.has(head)
	const checkTarget = DIRECTORY_SEARCHERS.has(head) ? isDeniedSearchTarget : isDeniedShellFileTarget
	const args = remaining.slice(1)
	let afterDoubleDash = false
	let hasExplicitPattern = false
	let skippedPattern = false

	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index]!

		if (!afterDoubleDash && arg === "--") {
			afterDoubleDash = true

			continue
		}

		if (!afterDoubleDash && arg.startsWith("-") && arg.length > 1) {
			const equalsIndex = arg.indexOf("=")

			if (equalsIndex !== -1) {
				const flagName = arg.slice(0, equalsIndex)
				const flagValue = arg.slice(equalsIndex + 1)

				if (EXPLICIT_PATTERN_FLAGS.has(flagName)) {
					hasExplicitPattern = true
				}

				if (FILE_FLAGS.has(flagName) && isDeniedShellFileTarget(flagValue, repoRoot, cwd)) {
					return { denied: true }
				}

				continue
			}

			if (EXPLICIT_PATTERN_FLAGS.has(arg)) {
				hasExplicitPattern = true
			}

			if (FILE_FLAGS.has(arg)) {
				const target = args[index + 1]

				if (target && isDeniedShellFileTarget(target, repoRoot, cwd)) {
					return { denied: true }
				}

				index += 1

				continue
			}

			if (isPatternFirst && DOUBLE_VALUE_FLAGS.has(arg)) {
				index += 2

				continue
			}

			if (isPatternFirst && NAMED_FILE_FLAGS.has(arg)) {
				const target = args[index + 2]

				if (target && isDeniedShellFileTarget(target, repoRoot, cwd)) {
					return { denied: true }
				}

				index += 2

				continue
			}

			if (isPatternFirst && SINGLE_VALUE_FLAGS.has(arg)) {
				index += 1

				continue
			}

			continue
		}

		if (isPatternFirst && !hasExplicitPattern && !skippedPattern) {
			skippedPattern = true

			continue
		}

		if (checkTarget(arg, repoRoot, cwd)) {
			return { denied: true }
		}
	}

	return { denied: false }
}

function hasDeniedShellRead(command: string, repoRoot: string, sessionCwd: string): boolean {
	let cwd = sessionCwd

	for (const segment of splitShellSegments(command)) {
		const result = segmentReadsDeniedPath(segment, repoRoot, cwd)

		if (result.denied) return true

		if (result.nextCwd) {
			cwd = result.nextCwd
		}
	}

	return false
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
			const refusal = judgeCommand(command, repoRoot, cwd, { tools: ANTIGRAVITY_GUIDANCE_TOOLS })

			if (refusal) {
				process.stdout.write(
					stringifyJSON({
						decision: "deny",
						reason: `${refusal.reason} ${refusal.guidance}`,
					})
				)

				return
			}

			if (hasDeniedShellRead(command, repoRoot, cwd)) {
				process.stdout.write(
					stringifyJSON({
						decision: "deny",
						reason: DENIED_READ_REASON,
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
					reason: DENIED_READ_REASON,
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
