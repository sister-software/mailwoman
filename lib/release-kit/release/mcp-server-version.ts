// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Updates the version fields in `packages/mcp/server.json` via targeted textual replacement.
 *
 *   The manifest declares both a top-level server `version` and an npm package
 *   `version` for `@mailwoman/mcp`.
 *   Targeted replacement preserves the file's `oxfmt` layout and refuses to write
 *   when either field disagrees with `currentVersion` or cannot be located unambiguously.
 */

import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"

interface MCPServerPackageEntry {
	registryType?: string
	identifier?: string
	version?: string
}

interface MCPServerManifest {
	version?: string
	packages?: MCPServerPackageEntry[]
}

const MCP_PACKAGE_IDENTIFIER = "@mailwoman/mcp"

function replaceSingleOccurrence(text: string, line: string, replacement: string, label: string): string {
	const first = text.indexOf(line)

	if (first === -1) {
		throw new Error(
			`packages/mcp/server.json carries no ${label} line ${stringifyJSON(line)} — either its version drifted or its formatting changed.`
		)
	}

	if (text.indexOf(line, first + 1) !== -1) {
		throw new Error(`packages/mcp/server.json contains ${label} line ${stringifyJSON(line)} more than once.`)
	}

	return text.replace(line, replacement)
}

/**
 * Replaces the top-level server `version` and the `@mailwoman/mcp` npm package
 * `version` with `targetVersion`.
 *
 * @throws When either field disagrees with `currentVersion`, the `@mailwoman/mcp` npm entry
 * is missing, or either formatted version line appears zero times or more than once.
 */
export function bumpMCPServerVersion(text: string, currentVersion: string, targetVersion: string): string {
	const manifest = parseJSONStrict<MCPServerManifest>(text)

	if (manifest.version !== currentVersion) {
		throw new Error(
			`packages/mcp/server.json top-level version is ${String(manifest.version)} but the root is at ${currentVersion} — ` +
				`version drift; refusing to bump on top of drift.`
		)
	}

	const npmEntries = (manifest.packages ?? []).filter(
		(entry) => entry.registryType === "npm" && entry.identifier === MCP_PACKAGE_IDENTIFIER
	)

	if (npmEntries.length !== 1) {
		throw new Error(
			`packages/mcp/server.json must declare exactly one npm package entry for ${MCP_PACKAGE_IDENTIFIER} (found ${npmEntries.length}).`
		)
	}

	if (npmEntries[0]!.version !== currentVersion) {
		throw new Error(
			`packages/mcp/server.json package version for ${MCP_PACKAGE_IDENTIFIER} is ${String(npmEntries[0]!.version)} ` +
				`but the root is at ${currentVersion} — version drift; refusing to bump on top of drift.`
		)
	}

	const serverLine = `\n\t"version": ${stringifyJSON(currentVersion)},`
	const serverReplacement = `\n\t"version": ${stringifyJSON(targetVersion)},`
	const packageLine = `\n\t\t\t"version": ${stringifyJSON(currentVersion)},`
	const packageReplacement = `\n\t\t\t"version": ${stringifyJSON(targetVersion)},`

	const afterServer = replaceSingleOccurrence(text, serverLine, serverReplacement, "top-level version")

	return replaceSingleOccurrence(afterServer, packageLine, packageReplacement, "package version")
}
