// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mwdev_pull_request`'s `merge` over a stubbed `gh`.
 *
 * By default it requires an open, conflict-free pull request whose checks passed.
 * Pass `auto: true` to queue GitHub auto-merge while checks are pending or blocked.
 *
 * Pass `skip_checks: true` as an explicit override to bypass the local refusal.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import type { RunGitHub } from "#dev-mcp/github"
import { JobRegistry } from "#dev-mcp/process/jobs"
import { stubEngineRegistry } from "#dev-mcp/test/stub-registry"
import { githubTools } from "#dev-mcp/tools"

const HEAD = "aac46b327a5ce15e23e53290946526f7aa77792e"

const OPEN_CLEAN = {
	number: 3182,
	title: "Add pull request tools",
	url: "https://github.com/sister-software/mailwoman/pull/3182",
	state: "OPEN",
	headRefOid: HEAD,
	headRefName: "dev-tools-3182",
	baseRefName: "main",
	mergeable: "MERGEABLE",
	mergeStateStatus: "CLEAN",
}

const CHECK = {
	bucket: "pass",
	completedAt: "2026-11-20T21:33:46Z",
	link: "https://github.com/sister-software/mailwoman/actions/runs/1/job/2",
	name: "test",
	startedAt: "2026-11-20T21:22:47Z",
	state: "SUCCESS",
	workflow: "Test",
}

interface Scenario {
	view?: Partial<typeof OPEN_CLEAN>
	checks?: object[]
	checksError?: Error
	afterMerge?: {
		state: string
		mergeCommit: { oid: string } | null
		issueState?: string
	}
	args?: {
		auto?: boolean
		skip_checks?: boolean
	}
}

function mergeWith(scenario: Scenario): { result: Promise<unknown>; calls: string[][] } {
	const calls: string[][] = []

	const run: RunGitHub = async (args) => {
		calls.push(args)

		if (args[0] === "pr" && args[1] === "view" && args.includes("state,mergeCommit,closingIssuesReferences")) {
			return stringifyJSON({
				state: scenario.afterMerge?.state ?? "MERGED",
				mergeCommit: scenario.afterMerge ? scenario.afterMerge.mergeCommit : { oid: "merge-oid" },
				closingIssuesReferences: [{ number: 3182 }],
			})
		}

		if (args[0] === "pr" && args[1] === "view") return stringifyJSON({ ...OPEN_CLEAN, ...scenario.view })

		if (args[0] === "pr" && args[1] === "checks") {
			if (scenario.checksError) throw scenario.checksError

			return stringifyJSON(scenario.checks ?? [CHECK])
		}

		if (args[0] === "issue") return stringifyJSON({ state: scenario.afterMerge?.issueState ?? "CLOSED" })

		return ""
	}

	const [, tool] = githubTools(
		{ registry: stubEngineRegistry({ repoRoot: process.cwd() }), jobs: new JobRegistry(), startedAt: Date.now() },
		{ run }
	)

	return {
		result: tool.handler({
			action: "merge",
			pull_request_number: 3182,
			...scenario.args,
		}),
		calls,
	}
}

const mergeCalls = (calls: string[][]) => calls.filter((args) => args[1] === "merge")

describe("mwdev_pull_request merge", () => {
	it.each([
		["a closed pull request", { view: { state: "CLOSED" } }, /#3182 is closed/],
		[
			"a closed pull request even with skip_checks",
			{ view: { state: "CLOSED" }, args: { skip_checks: true } },
			/#3182 is closed/,
		],
		[
			"a pull request that conflicts with its base",
			{ view: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } },
			/conflicts with its base/,
		],
		[
			"a conflicting pull request even with skip_checks",
			{ view: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }, args: { skip_checks: true } },
			/conflicts with its base/,
		],
		[
			"pending checks by default",
			{
				view: { mergeStateStatus: "BLOCKED" },
				checks: [{ ...CHECK, bucket: "pending", state: "IN_PROGRESS" }],
			},
			/1 check\(s\) are still pending/,
		],
		["zero checks by default", { checks: [] }, /zero checks|reports no check/i],
		[
			"failing checks by default",
			{ checks: [{ ...CHECK, bucket: "fail", name: "Docs / build", state: "FAILURE" }] },
			/Docs \/ build \(FAILURE\)/,
		],
		[
			"failing checks even with auto: true",
			{
				checks: [{ ...CHECK, bucket: "fail", name: "Docs / build", state: "FAILURE" }],
				args: { auto: true },
			},
			/Docs \/ build \(FAILURE\)/,
		],
		[
			"unread checks by default",
			{ checksError: new Error("rate limit exceeded") },
			/checks could not be read \(rate limit exceeded\)/,
		],
	] as const)("refuses %s and runs no merge", async (_label, scenario, message) => {
		const { result, calls } = mergeWith(scenario as Scenario)

		await expect(result).rejects.toThrow(message)
		expect(mergeCalls(calls)).toEqual([])
	})

	it("merges immediately by default when checks passed", async () => {
		const { result, calls } = mergeWith({})

		await expect(result).resolves.toMatchObject({
			action: "merge",
			head: HEAD,
			state: "MERGED",
			mergeCommit: "merge-oid",
			autoMergeQueued: false,
			checksSkipped: false,
			checksAtMerge: "0 pending, 0 failed and 0 cancelled",
			linkedIssues: [{ number: 3182, state: "CLOSED" }],
		})

		expect(mergeCalls(calls)).toEqual([
			["pr", "merge", "3182", "--repo", "sister-software/mailwoman", "--squash", "--match-head-commit", HEAD],
		])
	})

	it("queues GitHub auto-merge with --auto when checks are pending", async () => {
		const { result, calls } = mergeWith({
			view: { mergeStateStatus: "BLOCKED" },
			checks: [{ ...CHECK, bucket: "pending", state: "IN_PROGRESS" }],
			afterMerge: { state: "OPEN", mergeCommit: null, issueState: "OPEN" },
			args: { auto: true },
		})

		await expect(result).resolves.toMatchObject({
			action: "merge",
			head: HEAD,
			state: "OPEN",
			mergeCommit: null,
			autoMergeQueued: true,
			checksSkipped: false,
			checksAtMerge: "1 pending, 0 failed and 0 cancelled",
			linkedIssues: [{ number: 3182, state: "OPEN" }],
		})

		expect(mergeCalls(calls)).toEqual([
			["pr", "merge", "3182", "--repo", "sister-software/mailwoman", "--squash", "--auto", "--match-head-commit", HEAD],
		])
	})

	it("merges immediately without --auto when auto: true is passed on an already CLEAN pull request", async () => {
		const { result, calls } = mergeWith({ args: { auto: true } })

		await expect(result).resolves.toMatchObject({
			action: "merge",
			state: "MERGED",
			autoMergeQueued: false,
			checksSkipped: false,
		})

		expect(mergeCalls(calls)).toEqual([
			["pr", "merge", "3182", "--repo", "sister-software/mailwoman", "--squash", "--match-head-commit", HEAD],
		])
	})

	it("merges while a check is pending or failing when skip_checks: true overrides the refusal", async () => {
		const { result, calls } = mergeWith({
			view: { mergeStateStatus: "UNSTABLE" },
			checks: [{ ...CHECK, bucket: "fail", state: "FAILURE" }],
			args: { skip_checks: true },
		})

		await expect(result).resolves.toMatchObject({
			action: "merge",
			head: HEAD,
			state: "MERGED",
			mergeCommit: "merge-oid",
			autoMergeQueued: false,
			checksSkipped: true,
			checksAtMerge: "0 pending, 1 failed and 0 cancelled",
			linkedIssues: [{ number: 3182, state: "CLOSED" }],
		})

		expect(mergeCalls(calls)).toEqual([
			["pr", "merge", "3182", "--repo", "sister-software/mailwoman", "--squash", "--match-head-commit", HEAD],
		])
	})
})
