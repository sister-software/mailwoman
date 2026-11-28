// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { repoRootPath } from "@mailwoman/core/paths"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

const HOOK = fileURLToPath(import.meta.resolve("#dev-mcp/hooks/antigravity/pre-tool-use"))
const REPO_ROOT = repoRootPath().replace(/\/$/u, "")

interface PreToolUseOutput {
	decision?: string
	reason?: string
}

function runPreToolUse(payload: unknown): PreToolUseOutput {
	const result = spawnProcessSync(process.execPath, [HOOK], {
		input: typeof payload === "string" ? payload : stringifyJSON(payload),
		encoding: "utf8",
	})

	expect(result.status).toBe(0)
	expect(result.stderr).toBe("")

	return parseJSONStrict<PreToolUseOutput>(result.stdout)
}

describe("Antigravity PreToolUse hook", () => {
	it("denies shell file writes via run_command", () => {
		const output = runPreToolUse({
			hookEventName: "PreToolUse",
			cwd: REPO_ROOT,
			toolCall: {
				id: "tool-1",
				name: "run_command",
				args: { CommandLine: "sed -i 's/a/b/' AGENTS.md" },
			},
		})

		expect(output.decision).toBe("deny")
		expect(output.reason).toContain("Edit tool")
	})

	it("allows admitted read-only shell commands", () => {
		const output = runPreToolUse({
			hookEventName: "PreToolUse",
			cwd: REPO_ROOT,
			toolCall: {
				id: "tool-2",
				name: "run_command",
				args: { CommandLine: "git status -s" },
			},
		})

		expect(output).toEqual({ decision: "allow" })
	})

	it.each([
		`${REPO_ROOT}/data/eval/golden/sample.jsonl`,
		`${REPO_ROOT}/data/coarse-placer/train.jsonl`,
		"data/eval/holdout.jsonl",
	])("denies direct read_file access to %s", (path) => {
		const output = runPreToolUse({
			hookEventName: "PreToolUse",
			cwd: REPO_ROOT,
			toolCall: {
				id: "tool-3",
				name: "read_file",
				args: { Path: path },
			},
		})

		expect(output.decision).toBe("deny")
		expect(output.reason).toContain("data/eval/")
	})

	it("allows reading ordinary repository files", () => {
		const output = runPreToolUse({
			hookEventName: "PreToolUse",
			cwd: REPO_ROOT,
			toolCall: {
				id: "tool-4",
				name: "read_file",
				args: { Path: `${REPO_ROOT}/AGENTS.md` },
			},
		})

		expect(output).toEqual({ decision: "allow" })
	})

	it("allows malformed payloads rather than halting the session", () => {
		expect(runPreToolUse("{not json")).toEqual({ decision: "allow" })
	})
})
