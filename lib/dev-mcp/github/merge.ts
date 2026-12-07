// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `mwdev_pull_request`'s squash merge.
 *
 * By default, a merge requires an open, conflict-free pull request whose checks passed.
 * Pass `auto: true` to queue GitHub's native auto-merge while checks are pending.
 *
 * Pass `skipChecks: true` to bypass the local check-state refusal while pinning the head.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"

import {
	CheckBucket,
	ChecksCondition,
	PULL_REQUEST_REPO,
	type PullRequestChecksReading,
	readPullRequestChecks,
} from "#check-kit/pull-request/checks"
import type { RunGitHub } from "#dev-mcp/github"

/**
 * Each merge condition that fails for this reading, as one sentence.
 */
function mergeRefusals(reading: PullRequestChecksReading, options: { auto: boolean; skipChecks: boolean }): string[] {
	const refusals: string[] = []
	const n = reading.number

	if (reading.state !== "OPEN") {
		refusals.push(`#${n} is ${reading.state.toLowerCase()}, and only an open pull request is merged.`)
	}

	if (reading.conflicting) {
		refusals.push(`#${n} conflicts with its base. Rebase or merge the base into the branch first.`)
	}

	if (options.skipChecks) return refusals

	if (reading.condition === ChecksCondition.Failed) {
		const failing = (reading.checks ?? [])
			.filter((check) => check.bucket === CheckBucket.Fail || check.bucket === CheckBucket.Cancel)
			.map((check) => `${check.name} (${check.state})`)

		const detail = failing.length ? `: ${failing.join(", ")}` : ""

		refusals.push(`#${n} has failing or cancelled checks${detail}. Fix them or pass \`skip_checks: true\` to override.`)
	} else if (reading.condition === ChecksCondition.Unread) {
		refusals.push(
			`#${n}'s checks could not be read (${reading.checksError ?? "unknown error"}). Retry or pass \`skip_checks: true\` to override.`
		)
	} else if (
		!options.auto &&
		(reading.condition === ChecksCondition.Pending || reading.condition === ChecksCondition.NoChecks)
	) {
		const summary =
			reading.condition === ChecksCondition.Pending
				? `${reading.counts?.pending ?? 0} check(s) are still pending`
				: (reading.noChecksReason ?? "GitHub reports zero checks yet")

		refusals.push(
			`#${n} is not ready to merge because ${summary}. Use \`action: "wait"\` (or \`yarn mwops pr wait ${n}\`), ` +
				`pass \`auto: true\` to queue GitHub auto-merge, or pass \`skip_checks: true\` to override.`
		)
	}

	return refusals
}

/**
 * One sentence stating the CI state on the merged head.
 */
function describeChecks(reading: PullRequestChecksReading): string {
	if (reading.condition === ChecksCondition.Unread) return `unread: ${reading.checksError}`

	if (reading.condition === ChecksCondition.NoChecks) return `zero checks: ${reading.noChecksReason}`

	if (!reading.counts) return reading.condition

	const { pending, fail, cancel } = reading.counts

	return `${pending} pending, ${fail} failed and ${cancel} cancelled`
}

/**
 * What a merge returned: the merge commit, whether GitHub auto-merge was queued,
 * whether the local check-state refusal was overridden, the CI state it merged under,
 * and the state of each issue the pull request closes.
 */
export interface PullRequestMerge {
	pullRequestNumber: number
	head: string
	state: string
	mergeCommit: string | null
	autoMergeQueued: boolean
	checksSkipped: boolean
	checksAtMerge: string
	linkedIssues: Array<{ number: number; state: string }>
}

interface RawMergedView {
	state: string
	mergeCommit: { oid: string } | null
	closingIssuesReferences: Array<{ number: number }>
}

/**
 * Squash-merge an open, conflict-free pull request at the head it read.
 * The branch is kept.
 *
 * @throws An error that lists every failed condition, before `gh pr merge` runs.
 */
export async function mergePullRequest(
	pullRequestNumber: number,
	options: { run: RunGitHub; cwd?: string; auto?: boolean; skipChecks?: boolean }
): Promise<PullRequestMerge> {
	const { run, cwd, auto = false, skipChecks = false } = options
	const reading = await readPullRequestChecks(pullRequestNumber, run)
	const refusals = mergeRefusals(reading, { auto, skipChecks })

	if (refusals.length) {
		throw new Error(`Merge of #${pullRequestNumber} refused:\n${refusals.map((line) => `- ${line}`).join("\n")}`)
	}

	// GitHub rejects `--auto` when the pull request is already in `CLEAN` merge state.
	// Pass `--auto` only when checks are pending, absent, or branch policy reports a non-`CLEAN` state.
	const useAuto = auto && (reading.condition !== ChecksCondition.Passed || reading.mergeState !== "CLEAN")

	await run(
		[
			"pr",
			"merge",
			String(pullRequestNumber),
			"--repo",
			PULL_REQUEST_REPO,
			"--squash",
			...(useAuto ? ["--auto"] : []),
			"--match-head-commit",
			reading.headCommit,
		],
		{ cwd }
	)

	const merged = parseJSONStrict<RawMergedView>(
		await run([
			"pr",
			"view",
			String(pullRequestNumber),
			"--repo",
			PULL_REQUEST_REPO,
			"--json",
			"state,mergeCommit,closingIssuesReferences",
		])
	)

	const linkedIssues: PullRequestMerge["linkedIssues"] = []

	for (const issue of merged.closingIssuesReferences ?? []) {
		const { state } = parseJSONStrict<{ state: string }>(
			await run(["issue", "view", String(issue.number), "--repo", PULL_REQUEST_REPO, "--json", "state"])
		)

		linkedIssues.push({ number: issue.number, state })
	}

	return {
		pullRequestNumber,
		head: reading.headCommit,
		state: merged.state,
		mergeCommit: merged.mergeCommit?.oid ?? null,
		autoMergeQueued: useAuto && merged.state !== "MERGED",
		checksSkipped: skipChecks,
		checksAtMerge: describeChecks(reading),
		linkedIssues,
	}
}
