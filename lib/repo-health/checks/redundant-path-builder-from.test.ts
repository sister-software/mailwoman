// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, test } from "vitest"

import { redundantPathBuilderFromCheck } from "#repo-health/checks/redundant-path-builder-from"

describe("redundant-path-builder-from check", () => {
	test("flags PathBuilder.from(builder) and permits string / PathBuilderLike boundaries", async () => {
		await using scratch = await temporaryDirectory("mw-path-builder-from-")
		const relativeFile = "packages/demo/lib/sample.ts"

		await writeLocalTextFile(
			[
				'import { PathBuilder, type PathBuilderLike } from "path-ts"',
				"",
				"export function sample(builder: PathBuilder, maybe: PathBuilderLike, text: string) {",
				"\tconst badOne = PathBuilder.from(builder)",
				'\tconst badTwo = PathBuilder.from(builder, "sub")',
				"\tconst okLike = PathBuilder.from(maybe)",
				'\tconst okString = PathBuilder.from(text, "sub")',
				"\treturn [badOne, badTwo, okLike, okString]",
				"}",
			].join("\n"),
			scratch.path(relativeFile)
		)

		const diagnostics = await redundantPathBuilderFromCheck.run({
			repoRoot: scratch.path.toString(),
			trackedFiles: [relativeFile],
		})

		expect(diagnostics).toHaveLength(2)
		expect(diagnostics.map((diagnostic) => diagnostic.line)).toEqual([4, 5])
		expect(diagnostics[0]!.message).toContain("use `builder` directly")
		expect(diagnostics[1]!.message).toContain("call `builder(…)` directly")
	})
})
