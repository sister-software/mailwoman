// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 *   These tests run mwops in checkouts with missing workspace links.
 *
 *   A nested worktree can inherit another checkout's install through a parent directory.
 *   A separate fixture has its own dependencies but lacks links to newly added workspaces.
 *
 *   Both fixtures copy the working files to exercise uncommitted changes.
 */

import { pathExists, realPath } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	copyFileTo,
	copyPath,
	createSymbolicLink,
	removePath,
	writeLocalTextFile,
} from "@mailwoman/platform-node/fs/writers"
import { resolvePackageDirectory } from "@mailwoman/platform-node/module/resolvers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { gitSync } from "@mailwoman/platform-node/repo/git"
import { isProcessError, runFile } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { NodeModulesState, type CheckoutLocality } from "#module/checkout-locality"

const fixtures = new AsyncDisposableStack()

let checkout: string
let parent: string
let worktree: string

/**
 * Prints what a script in the worktree sees: the repository root its paths
 * and writes use, and the locality reading.
 */
const PROBE = `import { readCheckoutLocality } from "@mailwoman/platform-node/module/checkout-locality"
import { repoRootPath } from "@mailwoman/platform-node/paths"

console.log(JSON.stringify({ repoRoot: repoRootPath(), locality: await readCheckoutLocality(import.meta.dirname) }))
`

beforeAll(async () => {
	checkout = await realPath(repoRootPath())
	parent = resolvePath(await realPath(fixtures.use(await temporaryDirectory("checkout-locality-")).path), "parent")
	worktree = resolvePath(parent, "worktree")

	gitSync(["worktree", "add", "--detach", "--no-checkout", worktree, "HEAD"], { cwd: checkout })

	fixtures.defer(() => {
		gitSync(["worktree", "remove", "--force", worktree], { cwd: checkout })
	})

	for (const file of ["package.json", "lib/ops-cli/cli.ts"]) {
		await copyFileTo(resolvePath(checkout, file), resolvePath(worktree, file))
	}

	await writeLocalTextFile(PROBE, resolvePath(worktree, "probe.ts"))

	// The install above the worktree, standing in for the primary checkout's.
	await createSymbolicLink(resolvePath(checkout, "node_modules"), resolvePath(parent, "node_modules"))
}, 60_000)

afterAll(() => fixtures.disposeAsync())

/**
 * Run a script in the worktree with this process's Node, answering its exit status and output.
 */
async function runInWorktree(...args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
	try {
		const { stdout, stderr } = await runFile(process.execPath, args, { cwd: worktree })

		return { status: 0, stdout, stderr }
	} catch (error) {
		if (!isProcessError(error)) throw error

		return { status: Number(error.code), stdout: error.stdout, stderr: error.stderr }
	}
}

describe("a worktree without node_modules", () => {
	it("resolves platform-node from the parent checkout and uses its repository root", async () => {
		const { status, stdout, stderr } = await runInWorktree("probe.ts")

		expect(stderr).toBe("")
		expect(status).toBe(0)

		const { repoRoot, locality } = parseJSONStrict<{ repoRoot: string; locality: CheckoutLocality }>(stdout)

		expect(repoRoot).toBe(checkout)

		expect(locality).toEqual({
			entryTree: worktree,
			loadedTree: checkout,
			nodeModules: { state: NodeModulesState.Absent, target: null },
			local: false,
		})
	})

	it.each([["checkout"], ["release", "clean", "--dry-run"]])(
		"refuses mwops %s before any operation loads",
		async (...args) => {
			const { status, stdout, stderr } = await runInWorktree("lib/ops-cli/cli.ts", ...args)

			expect(status).toBe(1)
			expect(stdout).toBe("")
			expect(stderr).toContain(`This entry point is in ${worktree} but runs on the packages of ${checkout}.`)
			expect(stderr).toContain(`${worktree} has no node_modules`)
			expect(stderr).toContain(`Run \`yarn install\` in ${worktree}.`)
		}
	)

	it("is refused when its node_modules links to another checkout's install", async () => {
		const link = resolvePath(worktree, "node_modules")

		await createSymbolicLink(resolvePath(parent, "node_modules"), link)

		try {
			const { status, stderr } = await runInWorktree("lib/ops-cli/cli.ts", "checkout")

			expect(status).toBe(1)
			expect(stderr).toContain(`${link} is a link to ${resolvePath(checkout, "node_modules")}`)
			expect(stderr).toContain(`Remove the node_modules link and run \`yarn install\` in ${worktree}.`)
		} finally {
			// `rm` removes the link itself, never the install it points at.
			await removePath(link)
		}
	})
})

it("plans a local clean before Yarn links platform-node and sdk", async () => {
	await using scratch = await temporaryDirectory("unlinked-clean-")

	await writeLocalTextFile("gitdir: /nowhere/.git/worktrees/scratch\n", scratch.path(".git"))

	for (const path of [
		"package.json",
		"lib/ops-cli/cli.ts",
		"lib/ops-cli/run-operation.ts",
		"lib/release-kit/operation.ts",
		"lib/release-kit/operations/clean.ts",
		"lib/release-kit/operations/inputs.ts",
		"packages/platform-node/package.json",
		"packages/platform-node/lib",
		"packages/sdk/package.json",
		"packages/sdk/lib",
	]) {
		await copyPath(repoRootPath(path), scratch.path(path))
	}

	for (const name of ["path-ts", "spliterator", "zod"]) {
		await createSymbolicLink(resolvePackageDirectory(name), scratch.path("node_modules", name))
	}

	const stale = scratch.path("packages/sdk/out/stale.js")

	await writeLocalTextFile("stale", stale)

	const args = ["lib/ops-cli/cli.ts", "release", "clean", "--dry-run", "--json"]
	const { stdout } = await runFile(process.execPath, args, { cwd: scratch.path })

	expect(parseJSONStrict(stdout)).toEqual({ dryRun: true, directories: ["packages/sdk/out"], files: [] })
	await expect(pathExists(stale)).resolves.toBe(true)
})
