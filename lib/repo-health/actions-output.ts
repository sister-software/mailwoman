// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Computes CI scope and writes GitHub Actions outputs without running tests.
 */

import { liveEnv } from "@mailwoman/platform-node/env"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { appendLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { git, trackedFiles } from "@mailwoman/platform-node/repo/git"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { z } from "zod"

import { inspectManifestDiffs, type ManifestDiffMap } from "#repo-health/ci/manifest-diff"
import { readRelatedCITests, selectRelatedCIScope } from "#repo-health/ci/related"
import { type CIScope, type CIWorkspace, readCIWorkspaces, selectCIScope } from "#repo-health/ci/scope"

const ciEnvironment = liveEnv(
	z.object({
		GITHUB_EVENT_NAME: z.string().optional(),
		CI_BASE_SHA: z.string().optional(),
		CI_HEAD_SHA: z.string().optional(),
		GITHUB_OUTPUT: z.string().optional(),
		GITHUB_STEP_SUMMARY: z.string().optional(),
	})
)

const isCommitSHA = (sha: string | undefined): sha is string => typeof sha === "string" && /^[a-f0-9]{40}$/u.test(sha)

/**
 * Whether a run selects its suites from the diff between `base` and `head`,
 * rather than running every suite.
 *
 * A pull request always does.
 * A push does when it passes the branch's previous head and the clone holds that commit.
 *
 * A new branch reports an all-zero previous head, and a force-push passes one the clone lacks.
 * A dispatched run runs every suite.
 *
 * @throws When a pull request doesn't name both commits.
 */
export async function scopesByDiff(
	event: string | undefined,
	base: string | undefined,
	head: string | undefined,
	hasCommit: (sha: string) => Promise<boolean>
): Promise<boolean> {
	if (event === "pull_request") {
		if (!isCommitSHA(base) || !isCommitSHA(head)) {
			throw new Error("A pull request requires valid CI_BASE_SHA and CI_HEAD_SHA commits")
		}

		return true
	}

	if (event !== "push" || !isCommitSHA(base) || !isCommitSHA(head) || /^0+$/u.test(base)) return false

	return hasCommit(base)
}

/**
 * The inputs one selection reads: the workspace graph and tracked files of the checkout,
 * the changed paths, the published workspace directories, whether the event requires
 * every suite, and the reader of Vitest's related tests.
 */
export interface CIScopeInputs {
	workspaces: readonly CIWorkspace[]
	files: readonly string[]
	changed: readonly string[]
	published: readonly string[]
	forceFull: boolean
	manifestDiffs?: ManifestDiffMap
	readRelated: (changed: readonly string[], config: string) => Promise<string[]>
}

/**
 * Selects the suites and test files a change requires.
 *
 * `writeCIScope` calls it once per run.
 * `mwops ci-replay` calls it once per recorded commit, with one Vitest reader
 * per suite reused across the calls.
 */
export async function computeCIScope(inputs: CIScopeInputs): Promise<CIScope> {
	const workspaceScope = selectCIScope(
		inputs.workspaces,
		inputs.files,
		inputs.changed,
		inputs.published,
		inputs.forceFull,
		inputs.manifestDiffs
	)

	return selectRelatedCIScope(workspaceScope, inputs.workspaces, inputs.changed, inputs.readRelated)
}

/**
 * The directories of the workspaces `.release-it.json` publishes.
 */
export async function readPublishedWorkspaces(root: string): Promise<string[]> {
	const release = await readLocalJSONFile<{
		plugins: { "@release-it-plugins/workspaces": { workspaces: string[] } }
	}>(resolvePath(root, ".release-it.json"))

	return release.plugins["@release-it-plugins/workspaces"].workspaces
}

/**
 * Local CI scope computed from a checkout's git diff against a base ref.
 */
export interface LocalCIScopeResult {
	base: string | null
	changed: string[]
	scope: CIScope
}

async function hasCommitRef(root: string, ref: string): Promise<boolean> {
	return git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], root).then(
		(sha) => sha.trim().length > 0,
		() => false
	)
}

async function resolveLocalBaseRef(root: string, explicitBase?: string): Promise<string | null> {
	if (explicitBase) {
		if (!(await hasCommitRef(root, explicitBase))) {
			throw new Error(`Base ref ${explicitBase} does not resolve to a commit in ${root}`)
		}

		return explicitBase
	}

	for (const candidate of ["@{upstream}", "origin/main"]) {
		if (await hasCommitRef(root, candidate)) return candidate
	}

	return null
}

function parseNullSeparatedPaths(output: string): string[] {
	return output.split("\0").filter((path) => path.length > 0)
}

/**
 * Computes CI scope for local changes relative to `baseRef` (defaulting to `@{upstream}` or `origin/main`).
 *
 * Combines committed branch changes, uncommitted tracked edits, and untracked non-ignored files
 * so preflight checks cover every file a push or commit will include.
 */
export async function computeLocalCIScope(
	root: string,
	options: { baseRef?: string } = {}
): Promise<LocalCIScopeResult> {
	const base = await resolveLocalBaseRef(root, options.baseRef)

	const [committed, working, untracked, files, published] = await Promise.all([
		base
			? git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`, "--"], root, 64 * 1024 * 1024).then(
					parseNullSeparatedPaths
				)
			: Promise.resolve([]),
		git(["diff", "--name-only", "--no-renames", "-z", "HEAD", "--"], root, 64 * 1024 * 1024).then(
			parseNullSeparatedPaths
		),
		git(["ls-files", "--others", "--exclude-standard", "-z"], root, 64 * 1024 * 1024).then(parseNullSeparatedPaths),
		trackedFiles(root),
		readPublishedWorkspaces(root),
	])

	const changed = [...new Set([...committed, ...working, ...untracked])].toSorted()
	const allFiles = [...new Set([...files, ...untracked])]
	const workspaces = await readCIWorkspaces(root, allFiles)

	const manifestDiffs = base
		? await inspectManifestDiffs({ root, workspaces, changed, baseRef: base, headRef: null })
		: {}

	const scope = await computeCIScope({
		workspaces,
		files: allFiles,
		changed,
		published,
		forceFull: base == null,
		manifestDiffs,
		readRelated: (inputs, config) => readRelatedCITests(root, inputs, config),
	})

	return { base, changed, scope }
}

/**
 * Writes the selected suites to GitHub Actions outputs and returns the selection.
 */
export async function writeCIScope(root: string): Promise<CIScope> {
	const event = ciEnvironment.GITHUB_EVENT_NAME
	const base = ciEnvironment.CI_BASE_SHA
	const head = ciEnvironment.CI_HEAD_SHA

	const scoped = await scopesByDiff(event, base, head, (sha) =>
		git(["cat-file", "-t", sha], root).then(
			(type) => type.trim() === "commit",
			() => false
		)
	)

	// A diff without rename detection includes both paths of a move, so both workspaces are selected.
	const changed = scoped
		? (await git(["diff", "--name-only", "--no-renames", "-z", `${base}...${head}`, "--"], root, 64 * 1024 * 1024))
				.split("\0")
				.filter((path) => path.length > 0)
		: []

	const files = await trackedFiles(root)
	const workspaces = await readCIWorkspaces(root, files)

	const manifestDiffs = scoped
		? await inspectManifestDiffs({ root, workspaces, changed, baseRef: base!, headRef: head! })
		: {}

	const scope = await computeCIScope({
		workspaces,
		files,
		changed,
		published: await readPublishedWorkspaces(root),
		forceFull: !scoped,
		manifestDiffs,
		readRelated: (inputs, config) => readRelatedCITests(root, inputs, config),
	})

	// The slow suite runs as two jobs, so each receives its own files even when every suite is selected.
	const onDataRunner = new Set(scope.dataRootFiles)
	const slowDataFiles = scope.slowFiles.filter((file) => onDataRunner.has(file))
	const slowHostedFiles = scope.slowFiles.filter((file) => !onDataRunner.has(file))
	// `unit-fast` runs every fast file on a hosted runner, where these skip their data-root tests.
	// `unit-slow` runs them again on the data runner, so those tests run somewhere.
	const fastDataFiles = scope.fastFiles.filter((file) => onDataRunner.has(file))

	const outputs = {
		...Object.fromEntries(Object.entries(scope).filter(([, value]) => typeof value === "boolean")),
		slow: slowDataFiles.length > 0,
		slow_hosted: slowHostedFiles.length > 0,
		fast_data: fastDataFiles.length > 0,
		fast_data_files: stringifyJSON(fastDataFiles),
		fast_files: stringifyJSON(scope.full ? [] : scope.fastFiles),
		slow_files: stringifyJSON(slowDataFiles),
		slow_hosted_files: stringifyJSON(slowHostedFiles),
	}

	if (ciEnvironment.GITHUB_OUTPUT) {
		await appendLocalTextFile(
			Object.entries(outputs)
				.map(([key, value]) => `${key}=${value}`)
				.join("\n") + "\n",
			ciEnvironment.GITHUB_OUTPUT
		)
	}

	if (ciEnvironment.GITHUB_STEP_SUMMARY) {
		await appendLocalTextFile(
			[
				"## Selected CI suites",
				"",
				...scope.reasons,
				"",
				`Affected workspaces: ${scope.affected.length ? scope.affected.map((directory) => `\`${directory}\``).join(", ") : "none"}.`,
				"",
				"| Suite | Selected |",
				"| --- | --- |",
				...Object.entries(outputs)
					.filter(([, value]) => typeof value === "boolean")
					.map(([key, value]) => `| ${key} | ${value} |`),
				"",
				`Selected fast test files: ${scope.fastFiles.length}. Selected slow test files: ${scope.slowFiles.length}.`,
				`Slow test files for \`unit-slow\` on a \`mailwoman-data\` runner, which alone holds the data root: ${slowDataFiles.length}.`,
				`Slow test files for \`unit-slow-hosted\`: ${slowHostedFiles.length}.`,
				`Fast test files that \`unit-slow\` runs again on the data runner: ${fastDataFiles.length}.`,
				"Unselected suites did not run. Main and dispatched runs select every suite.",
				"",
			].join("\n"),
			ciEnvironment.GITHUB_STEP_SUMMARY
		)
	}

	return scope
}
