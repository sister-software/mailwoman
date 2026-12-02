// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { repoRootPath } from "@mailwoman/core/paths"
import { describe, expect, it } from "vitest"

import { type CheckResult, runPreflight } from "#check-kit/check"
import type { CheckCommand } from "#check-kit/registry"
import type { LocalCIScopeResult } from "#repo-health/actions-output"

function okResult(check: CheckCommand): CheckResult {
	return {
		check: check.name,
		ran: true,
		host: null,
		run: null,
		exitCode: 0,
		summary: `${check.name}: exit 0; 0 error(s); 0 warning(s)`,
	}
}

function emptyScope(overrides: Partial<LocalCIScopeResult["scope"]> = {}): LocalCIScopeResult {
	return {
		base: "origin/main",
		changed: ["packages/core/lib/env.ts"],
		scope: {
			full: false,
			reasons: [],
			affected: ["packages/core"],
			manifestAffected: [],
			fastFiles: [],
			slowFiles: [],
			dataRootFiles: [],
			fast: false,
			slow: false,
			earth: false,
			react: false,
			planetary: false,
			opportunity: false,
			worker: false,
			smoke: false,
			lexicon: false,
			docs: false,
			rust: false,
			formal: false,
			...overrides,
		},
	}
}

describe("runPreflight", () => {
	it("scopes fast and slow suites to the local diff and runs prose checks concurrently", async () => {
		await using scratch = await temporaryDirectory("preflight-test-")
		const calls: Array<{ check: string; paths: readonly string[] }> = []
		let activeProse = 0
		let peakProse = 0

		const result = await runPreflight({
			checkout: repoRootPath(),
			maxWaitMs: 1000,
			noWait: true,
			host: {
				lockDir: scratch.path("host.lock").toString(),
				readCI: async () => ({ read: true, runs: [], excluded: [] }),
			},
			computeScope: async () =>
				emptyScope({
					fast: true,
					slow: true,
					fastFiles: ["packages/core/lib/env.test.ts"],
					slowFiles: ["packages/core/lib/env.integration.test.ts"],
				}),
			executeCheck: async (check, paths) => {
				calls.push({ check: check.name, paths })

				if (check.name === "prose-code" || check.name === "prose-vocab") {
					activeProse += 1
					peakProse = Math.max(peakProse, activeProse)

					await new Promise<void>((resolve) => {
						setTimeout(resolve, 20)
					})

					activeProse -= 1
				}

				return okResult(check)
			},
		})

		expect(result.passed).toBe(true)
		expect(result.omitted).toEqual([])
		expect(peakProse).toBe(2)

		expect(calls).toEqual([
			{ check: "fast-suite", paths: ["packages/core/lib/env.test.ts"] },
			{ check: "slow-suite", paths: ["packages/core/lib/env.integration.test.ts"] },
			{ check: "prose-code", paths: [] },
			{ check: "prose-vocab", paths: [] },
			{ check: "health", paths: [] },
			{ check: "health-tree", paths: [] },
		])
	})

	it("skips duplicate health-tree on a full fast-suite run", async () => {
		await using scratch = await temporaryDirectory("preflight-full-test-")
		const checks: string[] = []

		const result = await runPreflight({
			checkout: repoRootPath(),
			maxWaitMs: 1000,
			noWait: true,
			full: true,
			host: {
				lockDir: scratch.path("host.lock").toString(),
				readCI: async () => ({ read: true, runs: [], excluded: [] }),
			},
			executeCheck: async (check) => {
				checks.push(check.name)

				return okResult(check)
			},
		})

		expect(result.passed).toBe(true)
		expect(checks).toEqual(["fast-suite", "prose-code", "prose-vocab", "health"])
		expect(result.omitted).toHaveLength(1)
	})

	it("skips vitest suites when a docs-only diff affects zero test files", async () => {
		await using scratch = await temporaryDirectory("preflight-docs-test-")
		const checks: string[] = []

		const result = await runPreflight({
			checkout: repoRootPath(),
			maxWaitMs: 1000,
			noWait: true,
			host: {
				lockDir: scratch.path("host.lock").toString(),
				readCI: async () => ({ read: true, runs: [], excluded: [] }),
			},
			computeScope: async () => emptyScope({ affected: [], fastFiles: [], slowFiles: [] }),
			executeCheck: async (check) => {
				checks.push(check.name)

				return okResult(check)
			},
		})

		expect(result.passed).toBe(true)
		expect(checks).toEqual(["prose-code", "prose-vocab", "health", "health-tree"])
		expect(result.omitted).toEqual([])
	})
})
