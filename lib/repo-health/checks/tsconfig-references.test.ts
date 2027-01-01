// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests for the `tsconfig-references` repository check: missing references, transitive coverage,
 *   sub-root projects, reference cycles, and the live checkout.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, test } from "vitest"

import type { RepoContext } from "#repo-health/check"
import { tsconfigReferencesCheck } from "#repo-health/checks/tsconfig-references"
import { collectRepoContext } from "#repo-health/index"

async function writeFixtureFiles(root: string, files: Record<string, unknown>): Promise<RepoContext> {
	const trackedFiles: string[] = []

	for (const [relativePath, content] of Object.entries(files)) {
		trackedFiles.push(relativePath)

		const fullPath = `${root}/${relativePath}`

		await (typeof content === "string" ? writeLocalTextFile(content, fullPath) : writeLocalJSONFile(content, fullPath))
	}

	return { repoRoot: root, trackedFiles }
}

describe("tsconfig-references", () => {
	test("reports a missing project reference for both value and type-only workspace imports", async () => {
		await using scratch = await temporaryDirectory("tsconfig-refs-missing-")

		const context = await writeFixtureFiles(scratch.path().toString(), {
			"package.json": { name: "@fixture/root", workspaces: ["packages/*"] },
			"tsconfig.json": {
				include: [],
				references: [{ path: "./packages/a" }, { path: "./packages/b" }],
			},
			"packages/a/package.json": { name: "@fixture/a" },
			"packages/a/tsconfig.json": { include: ["./lib/**/*"], references: [] },
			"packages/a/lib/index.ts": "export interface Alpha { id: string }\n",
			"packages/b/package.json": { name: "@fixture/b" },
			"packages/b/tsconfig.json": { include: ["./lib/**/*"], references: [] },
			"packages/b/lib/index.ts": 'import type { Alpha } from "@fixture/a"\nexport type Beta = Alpha\n',
		})

		const diagnostics = await tsconfigReferencesCheck.run(context)

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]?.file).toBe("packages/b/tsconfig.json")
		expect(diagnostics[0]?.message).toContain("packages/a/tsconfig.json")
		expect(diagnostics[0]?.details).toEqual(["packages/b/lib/index.ts: @fixture/a"])
	})

	test("accepts transitive references and resolves sub-root projects separately", async () => {
		await using scratch = await temporaryDirectory("tsconfig-refs-transitive-")

		const context = await writeFixtureFiles(scratch.path().toString(), {
			"package.json": { name: "@fixture/root", workspaces: ["packages/*"] },
			"tsconfig.json": {
				include: [],
				references: [
					{ path: "./packages/a" },
					{ path: "./packages/a/tools" },
					{ path: "./packages/b" },
					{ path: "./packages/c" },
				],
			},
			"packages/a/package.json": { name: "@fixture/a" },
			"packages/a/tsconfig.json": { include: ["./lib/**/*"], references: [] },
			"packages/a/lib/index.ts": "export const a = 1\n",
			"packages/a/tools/tsconfig.json": { include: ["./**/*"], references: [{ path: ".." }] },
			"packages/a/tools/helper.ts": "export const toolValue = 2\n",
			"packages/b/package.json": { name: "@fixture/b" },
			"packages/b/tsconfig.json": { include: ["./lib/**/*"], references: [{ path: "../a" }] },
			"packages/b/lib/index.ts": 'import { a } from "@fixture/a"\nexport const b = a\n',
			"packages/c/package.json": { name: "@fixture/c" },
			"packages/c/tsconfig.json": { include: ["./lib/**/*"], references: [{ path: "../b" }] },
			// `@fixture/a` is covered transitively via `b -> a`, while `@fixture/a/tools/helper` isn't.
			"packages/c/lib/index.ts":
				'import { a } from "@fixture/a"\nimport { toolValue } from "@fixture/a/tools/helper"\nexport const c = a + toolValue\n',
		})

		const diagnostics = await tsconfigReferencesCheck.run(context)

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]?.file).toBe("packages/c/tsconfig.json")
		expect(diagnostics[0]?.message).toContain("packages/a/tools/tsconfig.json")
	})

	test("reports a project reference cycle", async () => {
		await using scratch = await temporaryDirectory("tsconfig-refs-cycle-")

		const context = await writeFixtureFiles(scratch.path().toString(), {
			"package.json": { name: "@fixture/root", workspaces: ["packages/*"] },
			"tsconfig.json": {
				include: [],
				references: [{ path: "./packages/a" }, { path: "./packages/b" }],
			},
			"packages/a/package.json": { name: "@fixture/a" },
			"packages/a/tsconfig.json": { include: ["./lib/**/*"], references: [{ path: "../b" }] },
			"packages/a/lib/index.ts": "export const a = 1\n",
			"packages/b/package.json": { name: "@fixture/b" },
			"packages/b/tsconfig.json": { include: ["./lib/**/*"], references: [{ path: "../a" }] },
			"packages/b/lib/index.ts": "export const b = 2\n",
		})

		const diagnostics = await tsconfigReferencesCheck.run(context)

		expect(diagnostics.some((diagnostic) => diagnostic.message.includes("Project reference cycle"))).toBe(true)
	})

	test("resolves root-package imports to lib/tsconfig.json while ignoring non-compiled root JSON", async () => {
		await using scratch = await temporaryDirectory("tsconfig-refs-root-")

		const context = await writeFixtureFiles(scratch.path().toString(), {
			"package.json": { name: "@fixture/root", workspaces: ["packages/*"] },
			"tsconfig.json": {
				include: [],
				references: [{ path: "./lib" }, { path: "./packages/app" }],
			},
			"lib/tsconfig.json": { include: ["./**/*"], references: [] },
			"lib/site-kit/helper.ts": "export const helper = 1\n",
			"packages/app/package.json": { name: "@fixture/app" },
			"packages/app/tsconfig.json": { include: ["./lib/**/*"], references: [] },
			"packages/app/lib/index.ts":
				'import pkg from "@fixture/root/package.json" with { type: "json" }\nimport { helper } from "@fixture/root/site-kit/helper"\nexport const out = { pkg, helper }\n',
		})

		const diagnostics = await tsconfigReferencesCheck.run(context)

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]?.file).toBe("packages/app/tsconfig.json")
		expect(diagnostics[0]?.message).toContain("lib/tsconfig.json")
		expect(diagnostics[0]?.details).toEqual(["packages/app/lib/index.ts: @fixture/root/site-kit/helper"])
	})

	test("passes on the current repository checkout", async () => {
		const context = await collectRepoContext()

		await expect(tsconfigReferencesCheck.run(context)).resolves.toEqual([])
	})
})
