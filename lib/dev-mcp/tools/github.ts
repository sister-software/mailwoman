// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { currentBranch } from "@mailwoman/core/repo/git"
import { resolvePath } from "path-ts"
import { z } from "zod"

import {
	DEFAULT_PULL_REQUEST_WAIT_MINUTES,
	readPullRequestStatus,
	renderPullRequestStatus,
} from "#check-kit/pull-request/status"
import {
	assertValeClean,
	assertValeCleanDiff,
	fetchGitHubIssue,
	fetchGitHubPullRequest,
	linkIssue,
	replaceTaskBlock,
	resolveCheckout,
	runGitHub,
	type RunGitHub,
} from "#dev-mcp/github"
import { mergePullRequest } from "#dev-mcp/github/merge"
import type { JobSummary } from "#dev-mcp/process/jobs"
import type { DevTool, DevToolDeps } from "#dev-mcp/result/tool-kit"

const REPO = "sister-software/mailwoman"
const DEFAULT_WAIT_POLL_SECONDS = 20

const AREAS = [
	"evals",
	"training",
	"resolver",
	"geocoding",
	"corpus",
	"infrastructure",
	"postcode",
	"tokenizer",
	"street",
	"venue",
	"locality",
	"checks",
	"multilingual",
	"architecture",
	"neural",
	"record-matching",
	"documentation",
] as const

const TASK_SCHEMA = z.object({
	text: z.string().min(1),
	completed: z.boolean().default(false),
})

type Task = z.infer<typeof TASK_SCHEMA>

const CHECKOUT_FIELD = z
	.string()
	.min(1)
	.optional()
	.describe(
		"Absolute path of the caller's working tree when it differs from the server's checkout, such as a " +
			"`.claude/worktrees/<name>` worktree. The branch, the issue link and `gh` run from this tree."
	)

const CHECKOUT_SCHEMA = z.object({ checkout: CHECKOUT_FIELD })

function renderTasks(tasks: Task[]): string {
	return tasks.map((task) => `- [${task.completed ? "x" : " "}] ${task.text}`).join("\n")
}

function featureBody(args: Record<string, unknown>): string {
	return [
		"## What changes",
		"",
		args["change"],
		"",
		"## Evidence the change is needed",
		"",
		args["evidence"],
		"",
		"## Scope",
		"",
		args["scope"],
		"",
		"## Tradeoff",
		"",
		args["tradeoff"],
		"",
		"## Task list",
		"",
		"<!-- todo-sync:begin -->",
		renderTasks(args["tasks"] as Task[]),
		"<!-- todo-sync:end -->",
	].join("\n")
}

function pullRequestBody(
	issueNumber: number | undefined,
	summary: string,
	evidence: string,
	assertions: Task[] | undefined
): string {
	return [
		...(issueNumber ? [`Closes #${issueNumber}.`, ""] : []),
		"## Summary",
		"",
		summary,
		"",
		"## Evidence",
		"",
		evidence,
		...(assertions ? ["", "## Completion assertions", "", renderTasks(assertions)] : []),
	].join("\n")
}

const ISSUE_CREATE_SCHEMA = z.object({
	action: z.literal("create"),
	title: z.string().min(1).describe("A factual title without the `Feature:` prefix."),
	area: z.enum(AREAS),
	change: z.string().min(1),
	evidence: z.string().min(1),
	scope: z.string().min(1),
	tradeoff: z.string().min(1),
	tasks: z.array(TASK_SCHEMA).min(1),
})

const ISSUE_SCHEMA = z.discriminatedUnion("action", [
	ISSUE_CREATE_SCHEMA,
	z.object({ action: z.literal("view"), issue_number: z.number().int().positive() }),
	z.object({
		action: z.literal("edit"),
		issue_number: z.number().int().positive(),
		title: z.string().min(1).optional(),
		body: z.string().min(1).optional(),
	}),
	z.object({
		action: z.literal("update_tasks"),
		issue_number: z.number().int().positive(),
		tasks: z.array(TASK_SCHEMA).min(1),
	}),
	z.object({
		action: z.literal("append_comment"),
		issue_number: z.number().int().positive(),
		body: z.string().min(1),
	}),
])

const ISSUE_INPUT_SCHEMA = z.object({
	action: z.enum(["create", "view", "edit", "update_tasks", "append_comment"]),
	checkout: CHECKOUT_FIELD,
	issue_number: z.number().int().positive().optional(),
	title: z.string().min(1).optional(),
	area: z.enum(AREAS).optional(),
	change: z.string().min(1).optional(),
	evidence: z.string().min(1).optional(),
	scope: z.string().min(1).optional(),
	tradeoff: z.string().min(1).optional(),
	tasks: z.array(TASK_SCHEMA).min(1).optional(),
	body: z.string().min(1).optional(),
})

const PULL_REQUEST_SCHEMA = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("create"),
		issue_number: z.number().int().positive().optional(),
		title: z.string().min(1),
		summary: z.string().min(1),
		evidence: z.string().min(1),
		completion_assertions: z.array(TASK_SCHEMA).min(1).optional(),
		base: z.string().min(1).default("main"),
		watch_ci: z.boolean().default(true),
		poll_seconds: z.number().positive().optional(),
		max_minutes: z.number().positive().optional(),
	}),
	z.object({
		action: z.literal("view"),
		pull_request_number: z.number().int().positive(),
	}),
	z.object({
		action: z.literal("edit"),
		pull_request_number: z.number().int().positive(),
		title: z.string().min(1).optional(),
		body: z.string().min(1).optional(),
	}),
	z.object({
		action: z.literal("append_comment"),
		pull_request_number: z.number().int().positive(),
		body: z.string().min(1),
	}),
	z.object({
		action: z.literal("status"),
		pull_request_number: z.number().int().positive(),
	}),
	z.object({
		action: z.literal("wait"),
		pull_request_number: z.number().int().positive(),
		poll_seconds: z.number().positive().optional(),
		max_minutes: z.number().positive().optional(),
	}),
	z.object({
		action: z.literal("merge"),
		pull_request_number: z.number().int().positive(),
		auto: z.boolean().default(false),
		skip_checks: z.boolean().default(false),
	}),
])

const PULL_REQUEST_INPUT_SCHEMA = z.object({
	action: z.enum(["create", "view", "edit", "append_comment", "status", "wait", "merge"]),
	issue_number: z
		.number()
		.int()
		.positive()
		.optional()
		.describe("The issue this pull request closes, when there is one. Only `create` reads it."),
	checkout: CHECKOUT_FIELD,
	pull_request_number: z.number().int().positive().optional(),
	title: z.string().min(1).optional(),
	summary: z.string().min(1).optional(),
	evidence: z.string().min(1).optional(),
	completion_assertions: z.array(TASK_SCHEMA).min(1).optional(),
	base: z.string().min(1).optional(),
	body: z.string().min(1).optional(),
	watch_ci: z
		.boolean()
		.optional()
		.describe(
			"For `create`: start a background fail-fast `mwops pr wait --json` job for the created pull request. Defaults to true."
		),
	poll_seconds: z
		.number()
		.positive()
		.optional()
		.describe(`For \`wait\` or \`create\`: seconds between check reads. Defaults to ${DEFAULT_WAIT_POLL_SECONDS}.`),
	max_minutes: z
		.number()
		.positive()
		.optional()
		.describe(
			`For \`wait\` or \`create\`: maximum minutes to watch checks before expiring. Defaults to ${DEFAULT_PULL_REQUEST_WAIT_MINUTES}.`
		),
	auto: z
		.boolean()
		.optional()
		.describe(
			"For `merge`: queue GitHub native auto-merge (`--auto`) when checks are pending or branch policy blocks immediate merge, or merge immediately when already `CLEAN`."
		),
	skip_checks: z
		.boolean()
		.optional()
		.describe(
			"For `merge`: explicit override to bypass the local check-state refusal when checks are pending, unread, or failed. Closed and conflicting pull requests are still refused."
		),
})

export interface GitHubToolOverrides {
	run?: RunGitHub
	lint?: typeof assertValeClean
	/**
	 * Checks only the lines a replacement introduces, for the two actions that rewrite an existing body.
	 */
	lintDiff?: typeof assertValeCleanDiff
	branch?: (cwd: string) => Promise<string>
	/**
	 * Starts the background pull-request wait job, injected by a test.
	 */
	startWait?: (
		pullRequestNumber: number,
		options: { cwd: string; pollSeconds: number; maxMinutes: number }
	) => JobSummary
}

export function githubTools(deps: DevToolDeps, overrides: GitHubToolOverrides = {}): [DevTool, DevTool] {
	const run = overrides.run ?? runGitHub
	const lint = overrides.lint ?? assertValeClean
	const lintDiff = overrides.lintDiff ?? assertValeCleanDiff
	const branch = overrides.branch ?? currentBranch

	const startWait =
		overrides.startWait ??
		((pullRequestNumber: number, options: { cwd: string; pollSeconds: number; maxMinutes: number }): JobSummary => {
			const argv = [
				resolvePath(deps.registry.repoRoot, "lib", "ops-cli", "cli.ts"),
				"pr",
				"wait",
				String(pullRequestNumber),
				"--json",
				"--poll-seconds",
				String(options.pollSeconds),
				"--max-minutes",
				String(options.maxMinutes),
			]

			const job = deps.jobs.start(`pr-wait:#${pullRequestNumber}`, process.execPath, argv, options.cwd)

			deps.jobs.markJSON(job.jobID)

			return deps.jobs.summarize(job)
		})

	const issueTool: DevTool = {
		name: "mwdev_issue",
		description:
			"Create and maintain the feature issue that owns an implementation task. Creation enforces the repository " +
			"issue fields, Vale-checks the body, adds todo-sync markers, applies the area label, and links the checkout. " +
			"Edits and comments are also Vale-checked. `update_tasks` changes only the marker-owned block.",
		inputSchema: ISSUE_INPUT_SCHEMA,
		handler: async (raw) => {
			const cwd = await resolveCheckout(deps.registry.repoRoot, CHECKOUT_SCHEMA.parse(raw).checkout)
			const request = ISSUE_SCHEMA.parse(raw)

			if (request.action === "create") {
				const body = featureBody(request)

				await lint(body)

				const url = (
					await run(
						[
							"issue",
							"create",
							"--repo",
							REPO,
							"--title",
							`Feature: ${request.title}`,
							"--label",
							"enhancement",
							"--label",
							request.area,
							"--body",
							body,
						],
						{ cwd }
					)
				).trim()

				const issueNumber = Number.parseInt(url.split("/").at(-1) ?? "", 10)

				if (!Number.isInteger(issueNumber)) throw new TypeError(`GitHub returned an unrecognized issue URL: ${url}`)

				await linkIssue(cwd, issueNumber)

				return { action: request.action, issue: await fetchGitHubIssue(REPO, issueNumber, run), linked: true }
			}

			if (request.action === "view") {
				return { action: request.action, issue: await fetchGitHubIssue(REPO, request.issue_number, run) }
			}

			if (request.action === "update_tasks") {
				const issue = await fetchGitHubIssue(REPO, request.issue_number, run)
				const body = replaceTaskBlock(issue.body, renderTasks(request.tasks))

				await lintDiff(issue.body, body)
				await run(["issue", "edit", String(request.issue_number), "--repo", REPO, "--body", body], { cwd })

				return { action: request.action, issue: await fetchGitHubIssue(REPO, request.issue_number, run) }
			}

			if (request.action === "append_comment") {
				await lint(request.body)

				const url = (
					await run(["issue", "comment", String(request.issue_number), "--repo", REPO, "--body", request.body], { cwd })
				).trim()

				return { action: request.action, issue_number: request.issue_number, comment_url: url }
			}

			if (!request.title && !request.body) throw new Error("An issue edit requires `title` or `body`.")

			if (request.body) {
				// Only the lines this edit introduces are checked.
				// A rule that lands after the issue was written would otherwise refuse every edit
				// until the author's earlier prose is rewritten.
				const current = await fetchGitHubIssue(REPO, request.issue_number, run)

				await lintDiff(current.body, request.body)
			}

			await run(
				[
					"issue",
					"edit",
					String(request.issue_number),
					"--repo",
					REPO,
					...(request.title ? ["--title", request.title] : []),
					...(request.body ? ["--body", request.body] : []),
				],
				{ cwd }
			)

			return { action: request.action, issue: await fetchGitHubIssue(REPO, request.issue_number, run) }
		},
	}

	const pullRequestTool: DevTool = {
		name: "mwdev_pull_request",
		description:
			"Create and maintain a pull request. Creation Vale-checks the PR body, creates the PR from the current branch " +
			"of `checkout` (default: the server's checkout), and starts a cancellable fail-fast CI wait job " +
			"(`mwops pr wait --json`) unless `watch_ci` is `false`. `issue_number` is optional and adds a `Closes` line. " +
			"`status` returns each check, the head commit, the mergeable state and the failing tests of each failed job, " +
			"as `mwops pr status` does. `wait` starts a fail-fast `mwops pr wait --json` job readable or waitable via " +
			"`mwdev_job` (no Stop hook traps the session). `merge` squash-merges at the head it read and keeps the branch. " +
			"By default it refuses closed, conflicting, pending, no-checks, unread, or failed pull requests. Pass " +
			"`auto: true` to queue GitHub auto-merge while checks are pending or branch policy blocks immediate merge, or " +
			"`skip_checks: true` as an explicit override to bypass the local check-state refusal.",
		inputSchema: PULL_REQUEST_INPUT_SCHEMA,
		handler: async (raw) => {
			const cwd = await resolveCheckout(deps.registry.repoRoot, CHECKOUT_SCHEMA.parse(raw).checkout)
			const request = PULL_REQUEST_SCHEMA.parse(raw)

			if (request.action === "status") {
				const status = await readPullRequestStatus(request.pull_request_number, { run })

				return { action: request.action, ...status, rendered: renderPullRequestStatus(status) }
			}

			if (request.action === "wait") {
				const pollSeconds = request.poll_seconds ?? DEFAULT_WAIT_POLL_SECONDS
				const maxMinutes = request.max_minutes ?? DEFAULT_PULL_REQUEST_WAIT_MINUTES
				const monitor = startWait(request.pull_request_number, { cwd, pollSeconds, maxMinutes })

				return {
					action: request.action,
					pull_request_number: request.pull_request_number,
					ci_monitor: monitor,
					note:
						"Started fail-fast CI wait job. Use `mwdev_job` (`wait`, `status`, `result`, or `cancel`) with " +
						"`ci_monitor.job_id`, or run `yarn mwops pr wait " +
						`${request.pull_request_number} --poll-seconds ${pollSeconds}\` in a background command for shell wakeup.`,
				}
			}

			if (request.action === "merge") {
				return {
					action: request.action,
					...(await mergePullRequest(request.pull_request_number, {
						run,
						cwd,
						auto: request.auto,
						skipChecks: request.skip_checks,
					})),
				}
			}

			if (request.action === "create") {
				if (request.issue_number) {
					const issue = await fetchGitHubIssue(REPO, request.issue_number, run)

					if (issue.state !== "OPEN") throw new Error(`Issue #${request.issue_number} is ${issue.state.toLowerCase()}.`)
				}

				const head = await branch(cwd)

				if (!head || head === "HEAD" || head === request.base) {
					throw new Error(`Create the pull request from a branch other than ${request.base}.`)
				}

				const body = pullRequestBody(
					request.issue_number,
					request.summary,
					request.evidence,
					request.completion_assertions
				)

				await lint(body)

				const url = (
					await run(
						[
							"pr",
							"create",
							"--repo",
							REPO,
							"--base",
							request.base,
							"--head",
							head,
							"--title",
							request.title,
							"--body",
							body,
						],
						{ cwd }
					)
				).trim()

				const pullRequestNumber = Number.parseInt(url.split("/").at(-1) ?? "", 10)

				if (!Number.isInteger(pullRequestNumber)) {
					throw new TypeError(`GitHub returned an unrecognized pull-request URL: ${url}`)
				}

				const pullRequest = await fetchGitHubPullRequest(REPO, pullRequestNumber, run)

				if (!request.watch_ci) {
					return { action: request.action, pull_request: pullRequest }
				}

				const pollSeconds = request.poll_seconds ?? DEFAULT_WAIT_POLL_SECONDS
				const maxMinutes = request.max_minutes ?? DEFAULT_PULL_REQUEST_WAIT_MINUTES
				const monitor = startWait(pullRequestNumber, { cwd, pollSeconds, maxMinutes })

				return {
					action: request.action,
					pull_request: pullRequest,
					ci_monitor: monitor,
				}
			}

			if (request.action === "view") {
				return {
					action: request.action,
					pull_request: await fetchGitHubPullRequest(REPO, request.pull_request_number, run),
				}
			}

			if (request.action === "append_comment") {
				await lint(request.body)

				const url = (
					await run(["pr", "comment", String(request.pull_request_number), "--repo", REPO, "--body", request.body], {
						cwd,
					})
				).trim()

				return { action: request.action, pull_request_number: request.pull_request_number, comment_url: url }
			}

			if (!request.title && !request.body) throw new Error("A pull-request edit requires `title` or `body`.")

			if (request.body) {
				await lint(request.body)
			}

			await run(
				[
					"pr",
					"edit",
					String(request.pull_request_number),
					"--repo",
					REPO,
					...(request.title ? ["--title", request.title] : []),
					...(request.body ? ["--body", request.body] : []),
				],
				{ cwd }
			)

			return {
				action: request.action,
				pull_request: await fetchGitHubPullRequest(REPO, request.pull_request_number, run),
			}
		},
	}

	return [issueTool, pullRequestTool]
}
