// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { removePathIfPresent, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { repoRootPath, repoRootPathBuilder } from "@mailwoman/core/paths"
import { afterEach, describe, expect, it } from "vitest"

import { lintEditedFile } from "#dev-mcp/hooks/vale/edit/check"

const createdFiles: string[] = []

afterEach(async () => {
	while (createdFiles.length) {
		await removePathIfPresent(createdFiles.pop()!)
	}
})

describe("lintEditedFile", () => {
	it("returns findings when an edited file violates Vale prose rules", async () => {
		const scratchFile = repoRootPathBuilder("scratchpad", `vale-edit-check-${process.pid}-${Date.now()}.md`).toString()

		createdFiles.push(scratchFile)
		await writeLocalTextFile("# Test\n\nThe robust parser returned an answer.\n", scratchFile)

		const report = await lintEditedFile(scratchFile, repoRootPath())

		expect(report).not.toBeNull()
		expect(report).toContain("Prose check on scratchpad/")
		expect(report).toContain("robust")
	})

	it("returns null for a clean repository file", async () => {
		expect(await lintEditedFile("lib/dev-mcp/hooks/vale/edit/check.ts", repoRootPath())).toBeNull()
	})

	it("returns null for a file outside the repository", async () => {
		expect(await lintEditedFile("/tmp/outside-mailwoman-repo.md", repoRootPath())).toBeNull()
	})
})
