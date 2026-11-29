#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Antigravity PostToolUse hook: mirrors `update_steps` into the linked GitHub issue and queues
 * `write_file` / `edit_file` edits for symbol-precheck and Vale prose checks in `PostInvocation`.
 *
 * Antigravity expects `{}` on stdout from the PostToolUse hook.
 * Every error path stays silent and prints `{}` so a hook failure never interrupts tool execution.
 */

import { readStandardInputJSON } from "@mailwoman/core/fs/readers"

import { recordPendingEdit } from "#dev-mcp/hooks/antigravity/edit-queue"
import { queueTodoSync, type TodoItem } from "#dev-mcp/hooks/todo-issue-sync"

interface AntigravityStep {
	title?: unknown
	status?: unknown
}

function mapStepsToTodos(rawSteps: unknown): TodoItem[] | null {
	if (!Array.isArray(rawSteps)) return null

	const todos: TodoItem[] = []

	for (const item of rawSteps) {
		if (typeof item !== "object" || item == null) continue

		const step = item as AntigravityStep

		if (typeof step.title !== "string" || !step.title) continue

		const status = typeof step.status === "string" ? step.status : "pending"

		todos.push({
			content: step.title,
			status: status === "done" ? "completed" : status,
		})
	}

	return todos
}

async function main(): Promise<void> {
	const payload = await readStandardInputJSON<Record<string, unknown>>().catch(() => null)

	if (!payload || (typeof payload.error === "string" && payload.error.length)) return

	const toolCall = payload.toolCall

	if (typeof toolCall !== "object" || toolCall == null) return

	const { name, args } = toolCall as { name?: unknown; args?: unknown }

	if (typeof args !== "object" || args == null) return

	const argRecord = args as Record<string, unknown>
	const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd()

	if (name === "update_steps") {
		const todos = mapStepsToTodos(argRecord.steps)

		if (todos) {
			await queueTodoSync(cwd, todos)
		}

		return
	}

	if (name === "write_file" || name === "edit_file") {
		const filePath = argRecord.Path
		const conversationID = typeof payload.conversationId === "string" ? payload.conversationId : ""

		if (typeof filePath !== "string" || !filePath || !conversationID) return

		const rawSource = name === "write_file" ? argRecord.Content : argRecord.Replacement
		const source = typeof rawSource === "string" ? rawSource : ""

		await recordPendingEdit(conversationID, { filePath, source })
	}
}

try {
	await main()
} catch {
	// Hook failures mustn't interrupt tool execution.
}

process.stdout.write("{}")
