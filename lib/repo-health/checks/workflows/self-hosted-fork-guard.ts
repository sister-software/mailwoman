// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Checks that `pull_request` workflows guard `self-hosted` jobs against fork PRs.
 *
 * Persistent lab runners hold local caches, databases, and environment files.
 * Each `self-hosted` job must exclude `pull_request` runs or require a same-repo PR.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { relative } from "path-ts"
import { TextSpliterator } from "spliterator"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"
import { trackedSourcePaths } from "#repo-health/tracked-sources"

interface ParsedWorkflowJob {
	readonly name: string
	readonly line: number
	readonly runsOnSelfHosted: boolean
	readonly ifExpression: string | null
	readonly hasIssuesWrite: boolean
}

function stripInlineComment(line: string): string {
	let inSingle = false
	let inDouble = false

	for (let index = 0; index < line.length; index++) {
		const ch = line[index]

		if (ch === "'" && !inDouble) {
			inSingle = !inSingle
		} else if (ch === '"' && !inSingle) {
			inDouble = !inDouble
		} else if (ch === "#" && !inSingle && !inDouble && (index === 0 || /\s/u.test(line[index - 1] ?? ""))) {
			return line.slice(0, index).trimEnd()
		}
	}

	return line.trimEnd()
}

function leadingSpaces(line: string): number {
	const match = /^ */u.exec(line)

	return match ? match[0].length : 0
}

function triggersOnPullRequest(lines: readonly string[]): boolean {
	let inOnBlock = false
	let onIndent = 0

	for (const rawLine of lines) {
		const line = stripInlineComment(rawLine)
		const trimmed = line.trim()

		if (!trimmed) continue

		const indent = leadingSpaces(line)

		if (indent === 0) {
			if (/^on\s*:/u.test(trimmed)) {
				const value = trimmed.replace(/^on\s*:/u, "").trim()

				if (/\bpull_request(?:_target)?\b/u.test(value)) return true

				inOnBlock = !value.length
				onIndent = 0

				continue
			}

			inOnBlock = false

			continue
		}

		if (inOnBlock && indent > onIndent && /^(?:-\s*)?pull_request(?:_target)?\b\s*:?/u.test(trimmed)) {
			return true
		}
	}

	return false
}

function parseWorkflowJobs(lines: readonly string[]): ParsedWorkflowJob[] {
	const jobs: ParsedWorkflowJob[] = []
	let inJobs = false
	let jobIndent: number | null = null

	let current: {
		name: string
		line: number
		runsOnSelfHosted: boolean
		ifParts: string[]
		hasIssuesWrite: boolean
		section: "none" | "runs-on" | "permissions" | "if-multiline" | "other"
		sectionIndent: number
	} | null = null

	const flush = (): void => {
		if (!current) return

		jobs.push({
			name: current.name,
			line: current.line,
			runsOnSelfHosted: current.runsOnSelfHosted,
			ifExpression: current.ifParts.length ? current.ifParts.join(" ").trim() : null,
			hasIssuesWrite: current.hasIssuesWrite,
		})

		current = null
	}

	for (let index = 0; index < lines.length; index++) {
		const rawLine = lines[index] ?? ""
		const line = stripInlineComment(rawLine)
		const trimmed = line.trim()

		if (!trimmed) continue

		const indent = leadingSpaces(line)

		if (indent === 0) {
			flush()
			inJobs = /^jobs\s*:/u.test(trimmed)
			jobIndent = null

			continue
		}

		if (!inJobs) continue

		if (jobIndent == null) {
			jobIndent = indent
		}

		if (indent === jobIndent) {
			const match = /^([A-Za-z0-9_-]+)\s*:/u.exec(trimmed)

			if (match) {
				flush()

				current = {
					name: match[1]!,
					line: index + 1,
					runsOnSelfHosted: false,
					ifParts: [],
					hasIssuesWrite: false,
					section: "none",
					sectionIndent: indent,
				}
			}

			continue
		}

		if (!current) continue

		if (indent <= current.sectionIndent && current.section !== "none") {
			current.section = "none"
		}

		if (current.section === "runs-on") {
			if (/\bself-hosted\b/u.test(trimmed)) {
				current.runsOnSelfHosted = true
			}

			continue
		}

		if (current.section === "permissions") {
			if (/^issues\s*:\s*write\b/u.test(trimmed)) {
				current.hasIssuesWrite = true
			}

			continue
		}

		if (current.section === "if-multiline") {
			current.ifParts.push(trimmed)

			continue
		}

		if (current.section === "other") continue

		const propMatch = /^([A-Za-z0-9_-]+)\s*:(.*)$/u.exec(trimmed)

		if (!propMatch) continue

		const key = propMatch[1]!
		const rest = propMatch[2]!.trim()

		if (key === "runs-on") {
			if (/\bself-hosted\b/u.test(rest)) {
				current.runsOnSelfHosted = true
			} else if (!rest.length) {
				current.section = "runs-on"
				current.sectionIndent = indent
			}
		} else if (key === "if") {
			if (rest === ">" || rest === "|" || rest === ">-" || rest === "|-") {
				current.section = "if-multiline"
				current.sectionIndent = indent
			} else {
				current.ifParts.push(rest)
			}
		} else if (key === "permissions") {
			if (!rest.length) {
				current.section = "permissions"
				current.sectionIndent = indent
			}
		} else if (!rest.length) {
			current.section = "other"
			current.sectionIndent = indent
		}
	}

	flush()

	return jobs
}

function normalizeExpression(expression: string): string {
	return expression
		.replace(/^\$\{\{\s*/u, "")
		.replace(/\s*\}\}$/u, "")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

const SAME_REPO_GUARD =
	/github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository|github\.repository\s*==\s*github\.event\.pull_request\.head\.repo\.full_name/u

const NON_FORK_GUARD =
	/github\.event\.pull_request\.head\.repo\.fork\s*==\s*false|false\s*==\s*github\.event\.pull_request\.head\.repo\.fork|!\s*github\.event\.pull_request\.head\.repo\.fork\b/u

function excludesPullRequest(expression: string): boolean {
	const normalized = normalizeExpression(expression)

	if (normalized === "false") return true

	if (/github\.event_name\s*!=\s*['"]pull_request['"]/u.test(normalized) && !/\|\|/u.test(normalized)) {
		return true
	}

	const allowedEvents = [...normalized.matchAll(/github\.event_name\s*==\s*['"]([^'"]+)['"]/gu)].map(
		(match) => match[1]!
	)

	if (
		allowedEvents.length &&
		!allowedEvents.includes("pull_request") &&
		!allowedEvents.includes("pull_request_target") &&
		!/github\.event_name\s*!=/u.test(normalized)
	) {
		return true
	}

	return false
}

function guardsPullRequestAgainstForks(expression: string | null): boolean {
	if (expression == null) return false

	const normalized = normalizeExpression(expression)

	if (excludesPullRequest(normalized)) return true

	return SAME_REPO_GUARD.test(normalized) || NON_FORK_GUARD.test(normalized)
}

function auditWorkflow(source: string, file: string): Diagnostic[] {
	const lines = [...TextSpliterator.from(source, { skipEmpty: false, trim: false })]

	if (!triggersOnPullRequest(lines)) return []

	const diagnostics: Diagnostic[] = []

	for (const job of parseWorkflowJobs(lines)) {
		if (!job.runsOnSelfHosted) continue

		if (!guardsPullRequestAgainstForks(job.ifExpression)) {
			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				file,
				line: job.line,
				message:
					`Self-hosted job \`${job.name}\` is reachable from \`pull_request\` without an explicit same-repo or non-fork guard. ` +
					"Add `github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository` or exclude `pull_request`.",
				details: null,
			})
		}

		if (job.hasIssuesWrite && (job.ifExpression == null || !excludesPullRequest(job.ifExpression))) {
			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				file,
				line: job.line,
				message:
					`Self-hosted job \`${job.name}\` grants \`issues: write\` on a \`pull_request\`-reachable job. ` +
					"Restrict `issues: write` to non-PR events (`push` or `schedule`).",
				details: null,
			})
		}
	}

	return diagnostics
}

/**
 * Checks that no `pull_request`-triggered workflow runs untrusted fork code on a `self-hosted` runner.
 */
export const workflowSelfHostedForkGuardCheck: RepoCheck = {
	id: "workflow-self-hosted-fork-guard",
	description:
		"Every self-hosted GitHub Actions job in a pull_request-triggered workflow guards against fork pull requests and keeps write permissions off PR runs.",
	async run(context) {
		const workflowPaths = await trackedSourcePaths(context, {
			globs: [".github/workflows/*.yml", ".github/workflows/*.yaml"],
			existingOnly: true,
		})

		const diagnostics: Diagnostic[] = []

		for (const filePath of workflowPaths) {
			const file = relative(context.repoRoot, filePath)
			const source = await readLocalTextFile(filePath)

			diagnostics.push(...auditWorkflow(source, file))
		}

		return diagnostics
	},
}
