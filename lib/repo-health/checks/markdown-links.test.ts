// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import { markdownLinksCheck } from "#repo-health/checks/markdown-links"
import { collectRepoContext } from "#repo-health/index"

describe("markdownLinksCheck", () => {
	it("passes on the current repository README files", async () => {
		const context = await collectRepoContext()

		await expect(markdownLinksCheck.run(context)).resolves.toEqual([])
	})

	it("reports broken relative links and ignores valid paths and external URLs", async () => {
		await using dir = await temporaryDirectory("markdown-links-")
		const root = dir.path.toString()

		await makeDirectories(resolvePath(root, "packages/codex"))
		await writeLocalTextFile("# Codex\n", resolvePath(root, "packages/codex/README.md"))

		await writeLocalTextFile(
			[
				"# Test",
				"",
				"Valid: [codex](./packages/codex) and [external](https://example.com/missing).",
				'Broken: [missing](./codex) and <a href="./nope">x</a>.',
				"",
				"```md",
				"[ignored inside code fence](./does-not-exist)",
				"```",
			].join("\n"),
			resolvePath(root, "README.md")
		)

		const diagnostics = await markdownLinksCheck.run({ repoRoot: root, trackedFiles: ["README.md"] })

		expect(diagnostics).toHaveLength(2)
		expect(diagnostics[0]?.file).toBe("README.md")
		expect(diagnostics[0]?.line).toBe(4)
		expect(diagnostics[0]?.message).toContain("./codex")
		expect(diagnostics[1]?.message).toContain("./nope")
	})
})
