// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { computeCIScope, scopesByDiff } from "#repo-health/actions-output"
import type { CIWorkspace } from "#repo-health/ci/scope"

const BASE = "a".repeat(40)
const HEAD = "b".repeat(40)
const cloneHolds = async () => true
const cloneLacks = async () => false

describe("scopesByDiff", () => {
	it("scopes a pull request, and refuses one that does not name both commits", async () => {
		await expect(scopesByDiff("pull_request", BASE, HEAD, cloneLacks)).resolves.toBe(true)
		await expect(scopesByDiff("pull_request", "", HEAD, cloneHolds)).rejects.toThrow(/requires valid/u)
	})

	it("scopes a push by the commits it brought when the clone holds the previous head", async () => {
		await expect(scopesByDiff("push", BASE, HEAD, cloneHolds)).resolves.toBe(true)
	})

	it("runs every suite for a new branch, a force-push and a dispatch", async () => {
		await expect(scopesByDiff("push", "0".repeat(40), HEAD, cloneHolds)).resolves.toBe(false)
		await expect(scopesByDiff("push", BASE, HEAD, cloneLacks)).resolves.toBe(false)
		await expect(scopesByDiff("workflow_dispatch", undefined, undefined, cloneHolds)).resolves.toBe(false)
	})
})

describe("computeCIScope", () => {
	it("passes manifestDiffs through to selectCIScope and keeps manifest-affected workspace tests", async () => {
		const workspaces: CIWorkspace[] = [
			{ name: "@mailwoman/undersea", directory: "packages/undersea", dependencies: [] },
			{ name: "@mailwoman/core", directory: "packages/core", dependencies: [] },
		]

		const files = ["packages/undersea/tools/contours.test.ts", "packages/core/lib/path.test.ts"]
		const changed = ["packages/undersea/package.json", "yarn.lock"]

		const scope = await computeCIScope({
			workspaces,
			files,
			changed,
			published: [],
			forceFull: false,
			manifestDiffs: {
				"packages/undersea/package.json": { workspaces: ["@mailwoman/undersea"], fullReason: null },
				"yarn.lock": { workspaces: ["@mailwoman/undersea"], fullReason: null },
			},
			readRelated: async () => [],
		})

		expect(scope).toMatchObject({
			full: false,
			affected: ["packages/undersea"],
			manifestAffected: ["packages/undersea"],
			fastFiles: ["packages/undersea/tools/contours.test.ts"],
			rust: false,
			formal: false,
		})
	})
})
