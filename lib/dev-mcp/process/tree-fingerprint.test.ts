// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile, setTimestamps, makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { gitSync } from "@mailwoman/platform-node/repo/git"
import { join, type PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { computeTreeFingerprint, FINGERPRINTED_WORKSPACES, staleEngineMessage } from "#dev-mcp/process/tree-fingerprint"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

/**
 * A fake checkout carrying one source file in the first fingerprinted workspace —
 * enough to exercise the walk without touching the real tree.
 */
async function fakeCheckout(): Promise<PathBuilder> {
	const root = fixtures.use(await temporaryDirectory("mwdev-fingerprint-")).path

	const workspace = root(FINGERPRINTED_WORKSPACES[0])

	await makeDirectories(workspace)
	await writeLocalTextFile("export const x = 1\n", workspace("thing.ts"))

	return root
}

describe("computeTreeFingerprint", () => {
	it("is stable when nothing changes", async () => {
		const root = await fakeCheckout()

		expect((await computeTreeFingerprint(root)).digest).toBe((await computeTreeFingerprint(root)).digest)
	})

	it("moves when a source file is touched", async () => {
		const root = await fakeCheckout()
		const before = await computeTreeFingerprint(root)
		const file = root(FINGERPRINTED_WORKSPACES[0], "thing.ts")
		const future = new Date(Date.now() + 60_000)

		await setTimestamps(file, future, future)

		expect((await computeTreeFingerprint(root)).digest).not.toBe(before.digest)
	})

	it("ignores out/, so a recompile does not read as a source edit", async () => {
		const root = await fakeCheckout()
		const before = await computeTreeFingerprint(root)
		const compiled = root(FINGERPRINTED_WORKSPACES[0], "out")

		await makeDirectories(compiled)
		await writeLocalTextFile("export const x = 1\n", compiled("thing.js"))
		// A .ts inside out/ must be ignored too — declaration output lands there.
		await writeLocalTextFile("export declare const x: number\n", compiled("thing.d.ts"))

		expect((await computeTreeFingerprint(root)).digest).toBe(before.digest)
	})

	it("throws rather than fingerprinting nothing", async () => {
		// A walk that finds no files produces a digest that matches every other empty walk.
		// which would disable the staleness guard silently.
		// `corpus-stamp.ts` names the same shape: an empty loader on both sides agrees.
		await using emptyDirectory = await temporaryDirectory("mwdev-empty-")
		const empty = emptyDirectory.path

		await expect(computeTreeFingerprint(empty)).rejects.toThrow(/walked 0 source files/)
	})

	it("walks the real repository and finds source", async () => {
		const fingerprint = await computeTreeFingerprint(repoRootPath())

		expect(fingerprint.filesWalked).toBeGreaterThan(100)
		expect(fingerprint.digest).toMatch(/^[0-9a-f]{16}$/)
	})
})

describe("staleEngineMessage", () => {
	it("names both fingerprints and prescribes a restart, not a reload", async () => {
		const root = await fakeCheckout()
		const before = await computeTreeFingerprint(root)
		const file = root(FINGERPRINTED_WORKSPACES[0], "thing.ts")
		const future = new Date(Date.now() + 120_000)

		await setTimestamps(file, future, future)

		const after = await computeTreeFingerprint(root)
		const message = staleEngineMessage(before, after)

		expect(message).toContain(before.digest)
		expect(message).toContain(after.digest)
		expect(message.toLowerCase()).toContain("restart")
		expect(message).toContain("cannot evict an imported module")
		// The assertion this test's name always claimed and never made.
		// The message used to end `Restart the MCP server (or call mwdev_daemon with action "reload")`,
		// so it prescribed both actions.
		// The reload action rebuilds sessions around the same module graph
		// and reports a clean fingerprint over stale code.
		// A "not a reload" guard has to check for the absence.
		expect(message).not.toMatch(/action "reload"|call mwdev_daemon/)
		expect(message.toLowerCase()).toContain("separate process")
	})
})

describe("computeTreeFingerprint — dirty files", () => {
	it("reports a modified path whole, including the first one", async () => {
		// `git status --porcelain` writes an unstaged modification as " M path".
		// A whole-output trim before splitting removes column one of the first line only.
		// A fixed-width read then takes the path's leading character too.
		// The field reports a nonexistent file.
		// This affects only the first path.
		const root = await fakeCheckout()
		const relative = join(FINGERPRINTED_WORKSPACES[0]!, "thing.ts")

		gitSync(["init", "--quiet"], { cwd: root })
		gitSync(["add", "."], { cwd: root })
		gitSync(["-c", "user.email=t@e.st", "-c", "user.name=t", "commit", "--quiet", "-m", "seed"], { cwd: root })

		await writeLocalTextFile("export const x = 2\n", root(relative))

		expect((await computeTreeFingerprint(root)).dirtyFiles).toEqual([relative])
	})
})
