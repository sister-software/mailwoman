#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Antigravity Stop hook: runs the finished assistant reply through the Mailwoman chat Vale rules
 * and asks Antigravity to continue for one corrective pass when error-severity findings appear.
 *
 * The lint policy lives in `#dev-mcp/hooks/vale/check-core`, shared with the Claude Code and Codex adapters.
 * This module reads Antigravity's `continuationActive` guard and locates the last
 * `PLANNER_RESPONSE` reply in `transcript_full.jsonl` beside `transcriptPath`.
 */

import { readLocalTextFile, readStandardInputJSON } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { dirname, resolvePath } from "path-ts"
import { TextSpliterator } from "spliterator"

import { lintReply, renderVerdict } from "#dev-mcp/hooks/vale/check-core"

interface TranscriptEntry {
	type?: unknown
	content?: unknown
	tool_calls?: unknown
}

async function readLastReply(transcriptPath: string): Promise<string> {
	// Compact `transcript.jsonl` truncates long replies.
	// `transcript_full.jsonl` in the same directory stores the complete text when present.
	const fullPath = resolvePath(dirname(transcriptPath), "transcript_full.jsonl")
	const targetPath = (await pathExists(fullPath)) ? fullPath : transcriptPath

	if (!(await pathExists(targetPath))) return ""

	const candidates = TextSpliterator.from(await readLocalTextFile(targetPath))
		.filter((line) => line.includes('"PLANNER_RESPONSE"'))
		.toArray()

	for (let index = candidates.length - 1; index >= 0; index -= 1) {
		const entry = tryParsingJSON<TranscriptEntry>(candidates[index]!)

		if (entry?.type !== "PLANNER_RESPONSE") continue

		if (Array.isArray(entry.tool_calls) && entry.tool_calls.length) continue

		if (typeof entry.content === "string" && entry.content.trim()) return entry.content
	}

	return ""
}

async function main(): Promise<void> {
	const payload = await readStandardInputJSON<Record<string, unknown>>().catch(() => null)

	// One revision pass per stop: when Antigravity is already continuing from a Stop hook,
	// let the corrective reply pass unchecked rather than looping.
	if (payload?.continuationActive === true) {
		process.stdout.write("{}")

		return
	}

	const reason = payload?.terminationReason

	if (typeof reason === "string" && reason.length && reason !== "NO_TOOL_CALL") {
		process.stdout.write("{}")

		return
	}

	const transcriptPath = payload?.transcriptPath

	if (typeof transcriptPath !== "string" || !transcriptPath) {
		process.stdout.write("{}")

		return
	}

	const reply = await readLastReply(transcriptPath)

	if (!reply) {
		process.stdout.write("{}")

		return
	}

	const verdict = renderVerdict(await lintReply(reply))

	if (verdict?.kind === "block") {
		process.stdout.write(stringifyJSON({ decision: "continue", reason: verdict.text }))

		return
	}

	process.stdout.write("{}")
}

try {
	await main()
} catch {
	process.stdout.write("{}")
}
