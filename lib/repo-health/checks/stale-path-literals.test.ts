// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The stale-path finder over a planted repository with a real rename in its history.
 *
 *   The check turns on the difference between a path that moved and a path that never existed. That difference
 *   lives in git history — so the fixture is a real repository: commit two files, rename one, commit again. A
 *   planted directory with no history cannot exercise the test that makes the check usable.
 */

import { realPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { git } from "@mailwoman/platform-node/repo/git"
import { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import {
	findStalePathLiterals,
	isRepositoryPathLiteral,
	stalePathLiteralsCheck,
} from "#repo-health/checks/stale-path-literals"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const gitWithConfig = (repoRoot: string, args: string[]) =>
	git(["-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", ...args], repoRoot)

/**
 * A repository where `packages/thing/lib/old-name.ts` was renamed to `new-name.ts`,
 * plus whatever sources the caller plants afterwards.
 */
async function plant(sources: Record<string, string>) {
	// The real path, because the check compares it against the paths git reports.
	const repoRoot = await realPath(fixtures.use(await temporaryDirectory("stale-paths-")).path)
	const root = PathBuilder.from(repoRoot)

	await writeLocalTextFile("export const thing = 1\n", root("packages/thing/lib/old-name.ts"))
	await gitWithConfig(repoRoot, ["init", "--quiet"])
	await gitWithConfig(repoRoot, ["add", "-A"])
	await gitWithConfig(repoRoot, ["commit", "--quiet", "-m", "first"])
	await gitWithConfig(repoRoot, ["mv", "packages/thing/lib/old-name.ts", "packages/thing/lib/new-name.ts"])
	await gitWithConfig(repoRoot, ["commit", "--quiet", "-m", "rename"])

	for (const [file, text] of Object.entries(sources)) {
		await writeLocalTextFile(text, root(file))
	}

	return {
		repoRoot,
		trackedFiles: ["packages/thing/lib/new-name.ts", ...Object.keys(sources)],
	}
}

describe("isRepositoryPathLiteral", () => {
	it("admits a repository path with a file extension", () => {
		expect(isRepositoryPathLiteral("packages/core/lib/repo/git.ts")).toBe(true)
		expect(isRepositoryPathLiteral("docs/engineering/SCOPE.mdx")).toBe(true)
		expect(isRepositoryPathLiteral("data/gazetteer/anchor-lexicon-v1.json")).toBe(true)
	})

	it("refuses a package specifier, which is a subpath export and not a directory", () => {
		expect(isRepositoryPathLiteral("mailwoman/gazetteer-pipeline")).toBe(false)
		expect(isRepositoryPathLiteral("@mailwoman/platform-node/repo/git")).toBe(false)
	})

	it("refuses a directory, a glob, an interpolation and a URL", () => {
		expect(isRepositoryPathLiteral("packages/core/lib")).toBe(false)
		expect(isRepositoryPathLiteral("packages/*/lib/index.ts")).toBe(false)
		expect(isRepositoryPathLiteral("packages/${name}/lib/index.ts")).toBe(false)
		expect(isRepositoryPathLiteral("https://example.invalid/packages/a/lib/x.ts")).toBe(false)
	})

	it("refuses derived output and a dated record", () => {
		expect(isRepositoryPathLiteral("packages/core/out/repo/git.js")).toBe(false)
		expect(isRepositoryPathLiteral("packages/core/node_modules/x/index.ts")).toBe(false)
		expect(isRepositoryPathLiteral("packages/core/lib/x.tsbuildinfo")).toBe(false)
		expect(isRepositoryPathLiteral("docs/records/evals/2026-08-16-something.md")).toBe(false)
	})

	it("refuses prose that happens to name a directory", () => {
		expect(isRepositoryPathLiteral("see packages/core/lib/repo/git.ts for the reader")).toBe(false)
	})
})

describe("findStalePathLiterals", () => {
	it("reports a literal naming the file that moved", async () => {
		const context = await plant({
			"packages/thing/lib/reader.ts": [
				"/**",
				" * Reads packages/thing/lib/old-name.ts.",
				" */",
				'export const SOURCE = "packages/thing/lib/old-name.ts"',
				"",
			].join("\n"),
		})

		const stale = await findStalePathLiterals(context)

		expect(stale).toEqual([
			{ file: "packages/thing/lib/reader.ts", line: 4, literal: "packages/thing/lib/old-name.ts" },
		])

		const diagnostics = await stalePathLiteralsCheck.run(context)

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]!.message).toContain("was tracked once and is gone")
	})

	it("says nothing about a literal naming the file's new home", async () => {
		const context = await plant({
			"packages/thing/lib/reader.ts": 'export const SOURCE = "packages/thing/lib/new-name.ts"\n',
		})

		await expect(findStalePathLiterals(context)).resolves.toEqual([])
	})

	it("says nothing about a path that never existed, which is a write target or a fixture", async () => {
		const context = await plant({
			"packages/thing/lib/reader.ts": [
				// Written by this module when it runs, so it is absent until then.
				'export const OUTPUT = "data/eval/calibration/confidences.jsonl"',
				// Planted by a test elsewhere.
				// It identifies no real file and never did.
				'export const INVENTED = "packages/foo/new.ts"',
				"",
			].join("\n"),
		})

		await expect(findStalePathLiterals(context)).resolves.toEqual([])
	})

	it("leaves test sources alone, because a test plants trees", async () => {
		const context = await plant({
			"packages/thing/lib/reader.test.ts": 'const moved = "packages/thing/lib/old-name.ts"\n',
		})

		await expect(findStalePathLiterals(context)).resolves.toEqual([])
	})
})
