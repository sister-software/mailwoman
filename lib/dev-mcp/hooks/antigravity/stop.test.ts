// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { spawnProcessSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { afterEach, describe, expect, it } from "vitest"

const HOOK = fileURLToPath(import.meta.resolve("#dev-mcp/hooks/antigravity/stop"))

interface StopOutput {
	decision?: string
	reason?: string
}

let fixtures = new AsyncDisposableStack()

afterEach(async () => {
	await fixtures.disposeAsync()
	fixtures = new AsyncDisposableStack()
})

async function runStopWithReply(
	reply: string,
	options: { continuationActive?: boolean; terminationReason?: string; useFullFile?: boolean } = {}
): Promise<StopOutput> {
	const dir = fixtures.use(await temporaryDirectory("mw-agy-stop-")).path
	const compactPath = dir("transcript.jsonl")
	const fullPath = dir("transcript_full.jsonl")
	const line = `${stringifyJSON({ step_index: 1, type: "PLANNER_RESPONSE", content: reply })}\n`

	if (options.useFullFile) {
		await writeLocalTextFile(
			`${stringifyJSON({ step_index: 1, type: "PLANNER_RESPONSE", content: "truncated", truncated_fields: ["content"] })}\n`,
			compactPath
		)

		await writeLocalTextFile(line, fullPath)
	} else {
		await writeLocalTextFile(line, compactPath)
	}

	const result = spawnProcessSync(process.execPath, [HOOK], {
		input: stringifyJSON({
			hookEventName: "Stop",
			transcriptPath: compactPath.toString(),
			continuationActive: options.continuationActive ?? false,
			terminationReason: options.terminationReason ?? "NO_TOOL_CALL",
		}),
		encoding: "utf8",
	})

	expect(result.status).toBe(0)
	expect(result.stderr).toBe("")

	return parseJSONStrict<StopOutput>(result.stdout)
}

describe("Antigravity Vale Stop hook", () => {
	it("allows stop for a clean reply", async () => {
		expect(await runStopWithReply("The test passed.")).toEqual({})
	})

	it("returns continue with findings when error-severity rules match", async () => {
		const output = await runStopWithReply("The robust model returned a result.", { useFullFile: true })

		expect(output).toEqual({
			decision: "continue",
			reason: expect.stringContaining("Rewrite only the flagged sentences"),
		})
	})

	it("skips linting during a corrective pass when continuationActive is true", async () => {
		expect(await runStopWithReply("The robust model returned a result.", { continuationActive: true })).toEqual({})
	})

	it("skips linting when the turn stopped on USER_CANCELED", async () => {
		expect(
			await runStopWithReply("The robust model returned a result.", { terminationReason: "USER_CANCELED" })
		).toEqual({})
	})

	it("uses compact transcript.jsonl without opening transcript_full.jsonl when content is untruncated", async () => {
		const dir = fixtures.use(await temporaryDirectory("mw-agy-stop-compact-")).path
		const compactPath = dir("transcript.jsonl")
		const fullPath = dir("transcript_full.jsonl")

		await writeLocalTextFile(
			`${stringifyJSON({ step_index: 1, type: "PLANNER_RESPONSE", content: "The test passed.", truncated_fields: ["thinking"] })}\n`,
			compactPath
		)

		// Put a failing phrase in transcript_full.jsonl to prove the hook didn't fall back to it.
		await writeLocalTextFile(
			`${stringifyJSON({ step_index: 1, type: "PLANNER_RESPONSE", content: "The robust model returned a result." })}\n`,
			fullPath
		)

		const result = spawnProcessSync(process.execPath, [HOOK], {
			input: stringifyJSON({
				hookEventName: "Stop",
				transcriptPath: compactPath.toString(),
				continuationActive: false,
				terminationReason: "NO_TOOL_CALL",
			}),
			encoding: "utf8",
		})

		expect(result.status).toBe(0)
		expect(result.stderr).toBe("")
		expect(parseJSONStrict<StopOutput>(result.stdout)).toEqual({})
	})
})
