// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { repoRootPath } from "@mailwoman/core/paths"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { recordPendingEdit } from "#dev-mcp/hooks/antigravity/edit-queue"

const HOOK = fileURLToPath(import.meta.resolve("#dev-mcp/hooks/antigravity/post/invocation"))
const REPO_ROOT = repoRootPath().replace(/\/$/u, "")

interface PostInvocationOutput {
	injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>
	terminationBehavior?: string
}

function runPostInvocation(payload: unknown): PostInvocationOutput {
	const result = spawnProcessSync(process.execPath, [HOOK], {
		input: stringifyJSON(payload),
		encoding: "utf8",
	})

	expect(result.status).toBe(0)
	expect(result.stderr).toBe("")

	return parseJSONStrict<PostInvocationOutput>(result.stdout)
}

describe("Antigravity PostInvocation hook", () => {
	it("returns {} when no pending edits were recorded", () => {
		const output = runPostInvocation({
			hookEventName: "PostInvocation",
			conversationId: `post-inv-empty-${process.pid}-${Date.now()}`,
			cwd: REPO_ROOT,
		})

		expect(output).toEqual({})
	})

	it("injects symbol-precheck findings for a duplicate exported function name", async () => {
		const conversationID = `post-inv-sym-${process.pid}-${Date.now()}`

		await recordPendingEdit(conversationID, {
			filePath: `${REPO_ROOT}/packages/mailwoman/brand-new-file.ts`,
			source: "export function percentile(xs: number[], p: number) {\n\treturn 0\n}\n",
		})

		const output = runPostInvocation({
			hookEventName: "PostInvocation",
			conversationId: conversationID,
			cwd: REPO_ROOT,
		})

		expect(output.injectSteps).toHaveLength(1)
		expect(output.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("packages/core/lib/math/stats.ts")
		expect(output.terminationBehavior).toBeUndefined()
	})

	it("skips symbol-precheck for edits outside the repository", async () => {
		const conversationID = `post-inv-outside-${process.pid}-${Date.now()}`

		await recordPendingEdit(conversationID, {
			filePath: "/tmp/antigravity-artifact-scratch.ts",
			source: "export function percentile(xs: number[], p: number) {\n\treturn 0\n}\n",
		})

		const output = runPostInvocation({
			hookEventName: "PostInvocation",
			conversationId: conversationID,
			cwd: REPO_ROOT,
		})

		expect(output).toEqual({})
	})
})
