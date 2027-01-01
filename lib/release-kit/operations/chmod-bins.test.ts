// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	changeMode,
	makeDirectories,
	writeLocalJSONFile,
	writeLocalTextFile,
} from "@mailwoman/platform-node/fs/writers"
import { describe, expect, test } from "vitest"

import { findOperation } from "#release-kit"

const chmodBinsOperation = findOperation("release.chmod-bins")

if (!chmodBinsOperation) throw new Error("release.chmod-bins is not registered")

async function fixture() {
	const scratch = await temporaryDirectory("mw-chmod-bins-")

	await writeLocalJSONFile({ workspaces: ["packages/*"] }, scratch.path("package.json"))

	await makeDirectories(
		scratch.path("packages/cli-a/out/cli"),
		scratch.path("packages/cli-b/out"),
		scratch.path("packages/unbuilt")
	)

	await writeLocalJSONFile(
		{ name: "cli-a", bin: { a: "./out/cli/main.js", alias: "./out/cli/main.js" } },
		scratch.path("packages/cli-a/package.json")
	)

	await writeLocalJSONFile(
		{ name: "@mailwoman/cli-b", bin: "./out/cli.js" },
		scratch.path("packages/cli-b/package.json")
	)

	await writeLocalJSONFile(
		{ name: "@mailwoman/unbuilt", bin: "./out/cli/main.js" },
		scratch.path("packages/unbuilt/package.json")
	)

	const binA = scratch.path("packages/cli-a/out/cli/main.js")
	const binB = scratch.path("packages/cli-b/out/cli.js")

	await writeLocalTextFile("#!/usr/bin/env node\n", binA)
	await writeLocalTextFile("#!/usr/bin/env node\n", binB)

	if (process.platform !== "win32") {
		await changeMode(binA, 0o644)
		await changeMode(binB, 0o755)
	}

	return { scratch, binA, binB }
}

describe("release.chmod-bins", () => {
	test.skipIf(process.platform === "win32")(
		"marks non-executable bin targets 0o755, deduplicates aliases, and skips unbuilt targets",
		async () => {
			const { scratch, binA, binB } = await fixture()

			await using _dir = scratch

			const dry = await chmodBinsOperation.run({}, { repoRoot: scratch.path.toString(), dryRun: true, log: () => {} })

			expect(dry).toEqual({
				dryRun: true,
				updated: ["packages/cli-a/out/cli/main.js"],
				alreadyExecutable: ["packages/cli-b/out/cli.js"],
				skipped: ["packages/unbuilt/out/cli/main.js"],
			})

			expect(((await tryStat(binA))?.mode ?? 0) & 0o777).toBe(0o644)

			const applied = await chmodBinsOperation.run(
				{},
				{ repoRoot: scratch.path.toString(), dryRun: false, log: () => {} }
			)

			expect(applied).toEqual({
				dryRun: false,
				updated: ["packages/cli-a/out/cli/main.js"],
				alreadyExecutable: ["packages/cli-b/out/cli.js"],
				skipped: ["packages/unbuilt/out/cli/main.js"],
			})

			expect(((await tryStat(binA))?.mode ?? 0) & 0o777).toBe(0o755)
			expect(((await tryStat(binB))?.mode ?? 0) & 0o777).toBe(0o755)
		}
	)

	test.skipIf(process.platform === "win32")("scopes to a single workspace when --workspace is given", async () => {
		const { scratch, binA } = await fixture()

		await using _dir = scratch

		const result = await chmodBinsOperation.run(
			{ workspace: "@mailwoman/cli-b" },
			{ repoRoot: scratch.path.toString(), dryRun: false, log: () => {} }
		)

		expect(result).toEqual({
			dryRun: false,
			updated: [],
			alreadyExecutable: ["packages/cli-b/out/cli.js"],
			skipped: [],
		})

		expect(((await tryStat(binA))?.mode ?? 0) & 0o777).toBe(0o644)
	})
})
