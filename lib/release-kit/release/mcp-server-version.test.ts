// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Verifies that bumping `packages/mcp/server.json` updates only the two version lines and catches drift.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { beforeAll, describe, expect, it } from "vitest"

import { bumpMCPServerVersion } from "#release-kit/release/mcp-server-version"

describe("packages/mcp/server.json under the prepare bump", () => {
	const path = resolvePath(repoRootPath(), "packages/mcp/server.json")
	let original: string
	let currentVersion: string

	beforeAll(async () => {
		original = await readLocalTextFile(path)
		currentVersion = parseJSONStrict<{ version: string }>(original).version
	})

	it("updates exactly the server and package version lines while keeping the rest byte-equivalent", () => {
		const bumped = bumpMCPServerVersion(original, currentVersion, "999.0.0")
		// oxlint-disable-next-line mailwoman/prefer-spliterator -- Bounded manifest file compared line-by-line once.
		const originalLines = original.split("\n")
		// oxlint-disable-next-line mailwoman/prefer-spliterator -- Bounded bumped manifest file.
		const bumpedLines = bumped.split("\n")
		const changedLines = bumpedLines.filter((line, index) => line !== originalLines[index])

		expect(changedLines).toEqual(['\t"version": "999.0.0",', '\t\t\t"version": "999.0.0",'])

		const parsed = parseJSONStrict<{ version: string; packages: Array<{ version: string }> }>(bumped)

		expect(parsed.version).toBe("999.0.0")
		expect(parsed.packages[0]!.version).toBe("999.0.0")
	})

	it("refuses a version the manifest does not carry", () => {
		expect(() => bumpMCPServerVersion(original, "0.0.1", "999.0.0")).toThrow(/version drift/u)
	})

	it("matches the root and @mailwoman/mcp package manifests", async () => {
		const root = await readPackageJSON(resolvePath(repoRootPath(), "package.json"))

		const mcpManifest = (await readPackageJSON(resolvePath(repoRootPath(), "packages/mcp/package.json"))) as {
			name?: string
			version?: string
			mcpName?: string
		}

		const parsed = parseJSONStrict<{
			name: string
			version: string
			packages: Array<{ identifier: string; version: string }>
		}>(original)

		expect(parsed.version).toBe(root.version)
		expect(parsed.version).toBe(mcpManifest.version)
		expect(parsed.name).toBe(mcpManifest.mcpName)
		expect(parsed.packages[0]!.identifier).toBe(mcpManifest.name)
		expect(parsed.packages[0]!.version).toBe(mcpManifest.version)
	})
})
