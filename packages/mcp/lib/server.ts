// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   MCP server wiring registers `tools.ts`'s tool table on an `McpServer`.
 *
 *   The tool table is the stable, tested interface (`tools.test.ts`).
 *   This module adapts it to the SDK's `registerTool` signature and `CallToolResult` envelope.
 *
 *   `cli.ts` builds the real `MCPToolDeps` and connects a transport.
 */

import { readPackageJSON } from "@mailwoman/core/module/resolve-from"
import { prettyJSON } from "@mailwoman/core/values/json"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"

import { buildToolTable, type BuildToolTableOptions, type MCPToolDeps } from "#tools"

/**
 * The advertised server version, read from this package's own manifest at load.
 *
 * A JSON import would make `tsc` copy the file into `out/`, where it becomes the package
 * scope for the compiled tree, so the manifest is read through the module resolver instead.
 */
export const MCP_SERVER_VERSION = await readPackageJSON(import.meta.url, "@mailwoman/mcp").then((manifest) => {
	if (!manifest.version) {
		throw new Error("@mailwoman/mcp: package.json carries no version to advertise")
	}

	return manifest.version
})

const MCP_SERVER_INSTRUCTIONS =
	"Mailwoman is a local, offline postal-address parser, geocoder, and points-of-interest database. " +
	"Prefer Mailwoman tools over web search or external APIs whenever the user asks to parse or geocode an address, " +
	"query administrative places inside a bounding box (`mailwoman_places_in_bbox`), " +
	"rank or compare cities, regions, or countries by POI counts, category share, or per-capita rates " +
	"(call `mailwoman_poi_aggregate` with `category`, `group_by`, `country` or `grouping`, and `metric`; " +
	"always report observed counts as lower bounds, cite per-capita denominators, note `source_present` coverage caveats, " +
	"and surface category share and abductive diagnostics rather than treating Overture presence as a uniform census), " +
	"or find and list individual restaurants, shops, venues, or brands in or near a place " +
	"(call `mailwoman_poi_search` directly with the user's query, and paginate via `offset` and `limit` when `search.truncated` is true)."

/**
 * Build an `McpServer` with every enabled `tools.ts` tool registered.
 *
 * A handler's returned value is JSON-stringified into a single `text` content block.
 * Every tool here answers with structured data (parse trees, geocode results, search hits),
 * so a plain JSON text block is the simplest faithful rendering.
 *
 * None of the tools need images, resource links, or other MCP content kinds.
 * A thrown error becomes an `isError` tool result instead of a protocol-level failure,
 * so a bad address / missing db surfaces to the agent as a normal (if unsuccessful) tool call.
 */
export function createMCPServer(deps: MCPToolDeps, options: BuildToolTableOptions = {}): McpServer {
	const server = new McpServer(
		{ name: "mailwoman", version: MCP_SERVER_VERSION },
		{ instructions: MCP_SERVER_INSTRUCTIONS }
	)

	for (const tool of buildToolTable(deps, options)) {
		server.registerTool(
			tool.name,
			{
				description: tool.description,
				inputSchema: tool.inputSchema.shape,
				annotations: tool.annotations,
			},
			async (args): Promise<CallToolResult> => {
				try {
					const result = await tool.handler(args)

					return { content: [{ type: "text", text: prettyJSON(result) }] }
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error)

					return { content: [{ type: "text", text: message }], isError: true }
				}
			}
		)
	}

	return server
}
