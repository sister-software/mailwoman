// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { repoRootPath } from "@mailwoman/core/paths"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { drainPendingEdits } from "#dev-mcp/hooks/antigravity/edit-queue"

const HOOK = fileURLToPath(import.meta.resolve("#dev-mcp/hooks/antigravity/post-tool-use"))
const REPO_ROOT = repoRootPath().replace(/\/$/u, "")

function runPostToolUse(payload: unknown): Record<string, unknown> {
	const result = spawnProcessSync(process.execPath, [HOOK], {
		input: stringifyJSON(payload),
		encoding: "utf8",
	})

	expect(result.status).toBe(0)
	expect(result.stderr).toBe("")

	return parseJSONStrict<Record<string, unknown>>(result.stdout)
}

describe("Antigravity PostToolUse hook", () => {
	it("queues write_file and edit_file payloads for PostInvocation and returns {}", async () => {
		const conversationID = `post-tool-test-${process.pid}-${Date.now()}`

		expect(
			runPostToolUse({
				hookEventName: "PostToolUse",
				conversationId: conversationID,
				cwd: REPO_ROOT,
				toolCall: {
					id: "t1",
					name: "write_file",
					args: { Path: `${REPO_ROOT}/packages/core/new.ts`, Content: "export function demo() {}\n" },
				},
			})
		).toEqual({})

		expect(
			runPostToolUse({
				hookEventName: "PostToolUse",
				conversationId: conversationID,
				cwd: REPO_ROOT,
				toolCall: {
					id: "t2",
					name: "edit_file",
					args: { Path: `${REPO_ROOT}/packages/core/existing.ts`, Replacement: "export const value = 1\n" },
				},
			})
		).toEqual({})

		const edits = await drainPendingEdits(conversationID)

		expect(edits).toEqual([
			{ filePath: `${REPO_ROOT}/packages/core/new.ts`, source: "export function demo() {}\n" },
			{ filePath: `${REPO_ROOT}/packages/core/existing.ts`, source: "export const value = 1\n" },
		])
	})

	it("skips queuing edits when the tool call errored", async () => {
		const conversationID = `post-tool-err-${process.pid}-${Date.now()}`

		expect(
			runPostToolUse({
				hookEventName: "PostToolUse",
				conversationId: conversationID,
				cwd: REPO_ROOT,
				error: "permission denied",
				toolCall: {
					id: "t3",
					name: "write_file",
					args: { Path: `${REPO_ROOT}/packages/core/new.ts`, Content: "export function demo() {}\n" },
				},
			})
		).toEqual({})

		expect(await drainPendingEdits(conversationID)).toEqual([])
	})
})
