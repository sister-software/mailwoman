// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The bundle-graph check against the tree this test sits in, plus a row that must fail
 * because `@mailwoman/core/fs/readers` imports `node:fs/promises` statically by design.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, test } from "vitest"

import { bundleGraphCheck, evaluateBundleRow } from "#repo-health/checks/bundle-graph"
import { collectRepoContext } from "#repo-health/index"

describe("the bundle-graph check", () => {
	test("reports nothing on the current tree", async () => {
		const context = await collectRepoContext()

		await expect(bundleGraphCheck.run(context)).resolves.toEqual([])
	})

	test("reports a tree that was never compiled rather than grading its sources", async () => {
		const diagnostics = await bundleGraphCheck.run({ repoRoot: "/a/checkout/with/no/out", trackedFiles: [] })

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]!.message).toContain("packages/core/out/index.js is missing")
	})

	test("reports a static builtin edge, named by the file that makes it", async () => {
		const context = await collectRepoContext()

		const diagnostics = await evaluateBundleRow(
			{ entry: "@mailwoman/platform-node/fs/readers", platform: "browser", conditions: ["browser"] },
			context.repoRoot
		)

		expect(diagnostics.map((item) => item.message)).toContainEqual(
			expect.stringMatching(/platform-node\/out\/fs\/readers\.js → node:fs\/promises on a static chain$/u)
		)
	})

	test("reports a dynamic builtin import no row lists", async () => {
		await using dir = await temporaryDirectory("bundle-graph-dyn-")
		const entry = dir.path("dynamic-builtin.mjs")

		await writeLocalTextFile('export const load = () => import("node:fs/promises")\n', entry)

		const diagnostics = await evaluateBundleRow(
			{ entry: entry.toString(), platform: "browser", conditions: ["browser"] },
			dir.path.toString()
		)

		expect(diagnostics.map((item) => item.message)).toContainEqual(
			expect.stringMatching(/dynamic-builtin\.mjs dynamically imports node:fs\/promises, which no row lists$/u)
		)
	})
})
