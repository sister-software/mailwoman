// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, test } from "vitest"

import { findOperation } from "#release-kit"

const cleanOperation = findOperation("release.clean")

if (!cleanOperation) throw new Error("release.clean is not registered")

async function fixture() {
	const scratch = await temporaryDirectory("mw-clean-operation-")

	await writeLocalJSONFile({ workspaces: ["packages/*"] }, scratch.path("package.json"))
	await makeDirectories(scratch.path("packages/core/out"), scratch.path("docker/out"))
	await writeLocalJSONFile({ name: "@mailwoman/core" }, scratch.path("packages/core/package.json"))
	await writeLocalTextFile("stale", scratch.path("packages/core/out/stale.js"))
	await writeLocalTextFile("metadata", scratch.path("packages/core/tsconfig.tsbuildinfo"))
	await writeLocalTextFile("stale", scratch.path("docker/out/stale.js"))

	return scratch
}

describe("release.clean", () => {
	test("reports the complete plan without writing during a dry run", async () => {
		await using scratch = await fixture()
		const log: string[] = []

		const result = await cleanOperation.run(
			{},
			{ repoRoot: scratch.path.toString(), dryRun: true, log: (line) => void log.push(line) }
		)

		expect(result).toEqual({
			dryRun: true,
			directories: ["packages/core/out", "docker/out"],
			files: ["packages/core/tsconfig.tsbuildinfo"],
		})

		expect(log).toContain("Would clean packages/core/out")
		await expect(pathExists(scratch.path("packages/core/out/stale.js"))).resolves.toBe(true)
		await expect(pathExists(scratch.path("packages/core/tsconfig.tsbuildinfo"))).resolves.toBe(true)
	})

	test("removes stale outputs, recreates output directories, and removes build metadata", async () => {
		await using scratch = await fixture()
		const result = await cleanOperation.run({}, { repoRoot: scratch.path.toString(), dryRun: false, log: () => {} })

		expect(result).toMatchObject({ dryRun: false })
		await expect(pathExists(scratch.path("packages/core/out"))).resolves.toBe(true)
		await expect(pathExists(scratch.path("packages/core/out/stale.js"))).resolves.toBe(false)
		await expect(pathExists(scratch.path("packages/core/tsconfig.tsbuildinfo"))).resolves.toBe(false)
		await expect(pathExists(scratch.path("docker/out/stale.js"))).resolves.toBe(false)
	})
})
