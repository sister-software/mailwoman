// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { moduleSurfaceCheck } from "#repo-health/checks/module/surface"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function plant(path: string, text: string): Promise<{ repoRoot: string; trackedFiles: string[] }> {
	const root = fixtures.use(await temporaryDirectory("module-surface-"))
	await makeDirectories(root.path("packages", "fixture", "lib"))
	await writeLocalTextFile(text, resolvePath(root.path, path))

	return { repoRoot: root.path.toString(), trackedFiles: [path] }
}

describe("module-surface", () => {
	it("reports top-level declaration and divider thresholds, but ignores nested declarations and tests", async () => {
		const interfaces = Array.from({ length: 15 }, (_, i) => `interface Shape${i} { value: string }`).join("\n")
		const constants = Array.from({ length: 30 }, (_, i) => `const value${i} = ${i}`).join("\n")
		const functions = Array.from({ length: 20 }, (_, i) => `function step${i}(): void {}`).join("\n")
		const dividers = Array.from({ length: 6 }, (_, i) => `// ${"-".repeat(3)} section ${i} ${"-".repeat(3)}`).join("\n")

		const context = await plant(
			"packages/fixture/lib/large.ts",
			`${interfaces}\n${constants}\n${functions}\n${dividers}\nfunction wrapper() { interface Nested {} const local = 1; return local }\n`
		)

		const diagnostics = await moduleSurfaceCheck.run(context)

		expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
			expect.stringContaining("15 top-level interfaces"),
			expect.stringContaining("30 top-level const declarations"),
			expect.stringContaining("21 top-level functions"),
			expect.stringContaining("6 top-level section-divider comments"),
		])
	})

	it("counts box-drawing dividers and skips an unclosed one", async () => {
		const closed = Array.from({ length: 6 }, (_, i) => `// ${"─".repeat(2)} section ${i} ${"─".repeat(20)}`)
		const unclosed = "// ── a divider whose text runs onto the next line"

		const context = await plant(
			"packages/fixture/lib/box.ts",
			`${closed.join("\n")}\n${unclosed}\nexport const value = 1\n`
		)

		const diagnostics = await moduleSurfaceCheck.run(context)

		expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
			expect.stringContaining("6 top-level section-divider comments"),
		])
	})

	it("does not inspect co-located test files", async () => {
		const context = await plant("packages/fixture/lib/large.test.ts", "const onlyTest = true\n")

		await expect(moduleSurfaceCheck.run(context)).resolves.toEqual([])
	})
})
