// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Verifies `packages/mcp/server.json` against `packages/mcp/package.json` and Official MCP Registry constraints.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import { MCP_SERVER_VERSION } from "#server"

const OFFICIAL_SCHEMA_URL = "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json"
const SERVER_NAME_PATTERN = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/u
const MAX_REGISTRY_RECORD_BYTES = 131_072
const MAX_REGISTRY_STRING_BYTES = 4096

interface MCPServerJSON {
	$schema: string
	name: string
	title?: string
	description: string
	websiteUrl?: string
	repository?: {
		url: string
		source: string
		id?: string
		subfolder?: string
	}
	version: string
	packages?: Array<{
		registryType: string
		registryBaseUrl?: string
		identifier: string
		version?: string
		runtimeHint?: string
		transport: {
			type: string
		}
		environmentVariables?: Array<{
			name: string
			description?: string
			format?: string
			isRequired?: boolean
			isSecret?: boolean
		}>
	}>
}

interface MCPPackageManifest {
	name?: string
	version?: string
	mcpName?: string
	files?: string[]
}

describe("MCP registry manifest", () => {
	const serverJSONPath = resolvePackagePath("@mailwoman/mcp", "server.json")

	it("matches package.json ownership, version, files, and official 2025-12-11 schema rules", async () => {
		const manifest = (await readPackageJSON(import.meta.url, "@mailwoman/mcp")) as MCPPackageManifest
		const rawServerJSON = await readLocalTextFile(serverJSONPath)
		const server = parseJSONStrict<MCPServerJSON>(rawServerJSON)

		expect(server.$schema).toBe(OFFICIAL_SCHEMA_URL)
		expect(manifest.mcpName).toBe("post.mailwoman/mailwoman")
		expect(server.name).toBe(manifest.mcpName)
		expect(server.name).toMatch(SERVER_NAME_PATTERN)
		expect(server.name.length).toBeGreaterThanOrEqual(3)
		expect(server.name.length).toBeLessThanOrEqual(200)

		expect(server.title).toBeDefined()
		expect(server.title!.length).toBeGreaterThanOrEqual(1)
		expect(server.title!.length).toBeLessThanOrEqual(100)

		expect(server.description.length).toBeGreaterThanOrEqual(1)
		expect(server.description.length).toBeLessThanOrEqual(100)

		expect(server.version).toBe(manifest.version)
		expect(server.version).toBe(MCP_SERVER_VERSION)
		expect(server.version).not.toBe("latest")

		expect(server.repository).toEqual({
			url: "https://github.com/sister-software/mailwoman",
			source: "github",
			id: "1509705756",
			subfolder: "packages/mcp",
		})

		expect(server.packages).toHaveLength(1)

		const npmPackage = server.packages![0]!

		expect(npmPackage.registryType).toBe("npm")
		expect(npmPackage.registryBaseUrl).toBe("https://registry.npmjs.org")
		expect(npmPackage.identifier).toBe(manifest.name)
		expect(npmPackage.version).toBe(manifest.version)
		expect(npmPackage.transport).toEqual({ type: "stdio" })

		expect(manifest.files).toContain("server.json")

		const compactBytes = Buffer.byteLength(stringifyJSON(server), "utf8")

		expect(compactBytes).toBeLessThanOrEqual(MAX_REGISTRY_RECORD_BYTES)

		for (const envVar of npmPackage.environmentVariables ?? []) {
			expect(Buffer.byteLength(envVar.name, "utf8")).toBeLessThanOrEqual(MAX_REGISTRY_STRING_BYTES)
			expect(Buffer.byteLength(envVar.description ?? "", "utf8")).toBeLessThanOrEqual(MAX_REGISTRY_STRING_BYTES)
		}
	})
})
