#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Mirror `TodoWrite` payloads into the marker-delimited task list of the linked GitHub
 *   issue, asynchronously: no write happens unless the checkout has a linked issue,
 *   the tool is `TodoWrite`, and the issue contains both markers.
 *
 *   A lock and a replaceable payload file serialize concurrent updates.
 */

import { readLocalTextFile, readStandardInputJSON } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	makeDirectories,
	makeDirectoryExclusive,
	movePath,
	removePath,
	writeLocalJSONFile,
} from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { runFileSync, spawnProcess } from "@mailwoman/core/scripting/process"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { PathBuilder, type PathBuilderLike, resolvePath as resolve } from "path-ts"

import { replaceTaskBlock } from "#dev-mcp/github"

const MAX_SYNC_PASSES = 5
const LOCK_RETRY_MS = 100
const MAX_LOCK_ATTEMPTS = 300

export interface TodoItem {
	content: string
	status: string
	activeForm?: string
}

function stateDir(cwd: PathBuilderLike): PathBuilder {
	return PathBuilder.from(cwd, ".claude", "state")
}

async function linkedIssue(cwd: PathBuilderLike): Promise<number | null> {
	const path = stateDir(cwd)("linked-issue")

	if (!(await pathExists(path))) return null

	const parsed = Number.parseInt((await readLocalTextFile(path)).trim(), 10)

	return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

export function renderTaskList(todos: TodoItem[]): string {
	const lines = todos.map((todo) => {
		if (todo.status === "completed") return `- [x] ${todo.content}`

		if (todo.status === "in_progress") return `- [ ] ${todo.content} — _in progress_`

		return `- [ ] ${todo.content}`
	})

	lines.push("", `_Mirrored from the session todo list. Last sync: ${new Date().toISOString()}_`)

	return lines.join("\n")
}

/**
 * Stashes a session todo list and hands off to a detached worker when the checkout has a linked issue.
 */
export async function queueTodoSync(cwd: PathBuilderLike, todos: TodoItem[]): Promise<void> {
	const issue = await linkedIssue(cwd)

	if (issue === null) return

	const dir = stateDir(cwd)("todo-sync")

	await makeDirectories(dir)
	const payloadPath = dir("payload.json")
	const pendingPath = dir(`payload.${process.pid}.json`)

	await writeLocalJSONFile({ issue, todos }, pendingPath)
	await movePath(pendingPath, payloadPath)

	const child = spawnProcess(process.execPath, [import.meta.filename, "--worker", "--cwd", cwd.toString()], {
		detached: true,
		stdio: "ignore",
	})

	child.unref()
}

/**
 * Hook mode: stash the payload and hand off to a detached worker, so the turn never waits on `gh`.
 */
async function hookMain(): Promise<void> {
	const payload = await readStandardInputJSON<Record<string, unknown>>().catch(() => null)

	if (payload?.tool_name !== "TodoWrite") return

	const cwd = typeof payload.cwd === "string" ? payload.cwd : process.cwd()
	const todos = (payload.tool_input as { todos?: TodoItem[] } | null)?.todos

	if (!Array.isArray(todos)) return

	await queueTodoSync(cwd, todos)
}

/**
 * Worker mode: lock, then sync the latest payload until it stops changing under us.
 */
type SyncIssue = (issue: number, todos: TodoItem[], dryRun: boolean) => void

type Delay = (milliseconds: number) => Promise<void>

const delay: Delay = (milliseconds) =>
	new Promise((done) => {
		setTimeout(done, milliseconds)
	})

async function acquireLock(lock: PathBuilder, wait: Delay): Promise<boolean> {
	for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
		try {
			await makeDirectoryExclusive(lock)

			return true
		} catch {
			await wait(LOCK_RETRY_MS)
		}
	}

	return false
}

export async function workerMain(
	cwd: PathBuilderLike,
	dryRun: boolean,
	sync: SyncIssue = syncIssue,
	wait: Delay = delay
): Promise<void> {
	const dir = stateDir(cwd)("todo-sync")
	const lock = dir("lock")

	// Wait for the lock so this worker's payload isn't left unsynced.
	if (!(await acquireLock(lock, wait))) return

	try {
		let previous = ""

		// Re-read after each sync to publish the latest update in a burst.
		for (let pass = 0; pass < MAX_SYNC_PASSES; pass++) {
			const raw = await readLocalTextFile(dir("payload.json"))

			if (raw === previous) break

			previous = raw

			const payload = tryParsingJSON<{ issue: number; todos: TodoItem[] }>(raw)

			if (!payload) return

			sync(payload.issue, payload.todos, dryRun)
		}
	} finally {
		await removePath(lock)
	}
}

function syncIssue(issue: number, todos: TodoItem[], dryRun: boolean): void {
	const body = runFileSync("gh", ["issue", "view", String(issue), "--json", "body", "-q", ".body"], {
		encoding: "utf8",
		timeout: 30_000,
	})

	let next: string

	try {
		next = replaceTaskBlock(body, renderTaskList(todos))
	} catch {
		// Leave issues without task-intake markers untouched.
		return
	}

	if (next === body) return

	if (dryRun) {
		process.stdout.write(next)

		return
	}

	runFileSync("gh", ["issue", "edit", String(issue), "--body-file", "-"], {
		input: next,
		timeout: 30_000,
	})
}

async function main(): Promise<void> {
	const { values } = parseArguments({
		options: {
			worker: { type: "boolean", default: false },
			cwd: { type: "string" },
			"dry-run": { type: "boolean", default: false },
		},
	})

	try {
		await (values.worker ? workerMain(values.cwd ?? process.cwd(), values["dry-run"] ?? false) : hookMain())
	} catch {
		// Hook failures mustn't interrupt the caller's turn.
	}
}

// oxlint-disable-next-line sister-software/no-process-globals -- executable-entry detection has no project helper.
const entryPath = process.argv[1]

if (entryPath && import.meta.filename === resolve(entryPath)) {
	await main()
}
