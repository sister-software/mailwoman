// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { buildBDCDatabase } from "@mailwoman/bdc/sdk/build-bdc"
import { createLayerManifestTable, type layerschemadatabase } from "@mailwoman/core/layers"
import { createFilerFamilyTable, createFilerManifestTable, type FilerDatabase } from "@mailwoman/filer/schema"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { runFileSync } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { resolvePath } from "path-ts"
import { expect, it } from "vitest"

const MAIN_PATH = resolvePath(import.meta.dirname, "main.ts")

it("prints help and version without hanging on stdio", () => {
	const help = runFileSync(process.execPath, [MAIN_PATH, "--help"], { encoding: "utf8" })
	const version = runFileSync(process.execPath, [MAIN_PATH, "--version"], { encoding: "utf8" }).trim()

	expect(help).toContain("mailwoman-mcp")
	expect(help).toContain("--telecom")
	expect(version).toMatch(/^\d+\.\d+\.\d+/)
}, 30_000)

it("advertises seven default tools, reads layer manifests without coverage, and guards missing databases", async () => {
	await using directory = await temporaryDirectory("mcp-default-surface-")
	const manifestOnlyPath = directory.path("candidate-like.db")

	{
		using db = new DatabaseClient<layerschemadatabase>(manifestOnlyPath)

		await createLayerManifestTable(db)

		await db
			.insertInto("layer_manifest")
			.values({
				name: "candidate",
				version: "fixture",
				schema_version: 1,
				tier: "shipped",
				license: "CC0-1.0",
				attribution: "Fixture",
				source: "fixture",
				source_vintage: "2026-12",
				build_cmd: "test",
				build_sha: "fixture",
				freshness_policy: "sealed",
				spine_keys: '{"wofID":{"column":"spr_id"}}',
				created_at: "2026-12-09T00:00:00Z",
			})
			.execute()
	}

	await using resources = new AsyncDisposableStack()
	const client = new Client({ name: "default-surface-test", version: "1.0.0" })

	resources.defer(() => client.close())

	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [MAIN_PATH],
			env: {
				...getDefaultEnvironment(),
				MAILWOMAN_DATA_ROOT: directory.path.toString(),
				MAILWOMAN_CANDIDATE_DB: "",
				MAILWOMAN_WOF_DB: "",
			},
		})
	)

	expect(client.getInstructions()).toContain("mailwoman_poi_search")

	const { tools } = await client.listTools()

	expect(tools.map((t) => t.name)).toEqual([
		"mailwoman_parse",
		"mailwoman_geocode",
		"mailwoman_poi_search",
		"mailwoman_poi_aggregate",
		"mailwoman_overpass_export",
		"mailwoman_layer_manifest",
		"mailwoman_places_in_bbox",
	])

	for (const tool of tools) {
		expect(tool.annotations?.readOnlyHint).toBe(true)
	}

	// Layer manifest works on a database that contains layer_manifest without layer_coverage.
	const manifest = await client.callTool({
		name: "mailwoman_layer_manifest",
		arguments: { database_path: manifestOnlyPath.toString() },
	})

	expect(manifest.isError, stringifyJSON(manifest)).not.toBe(true)

	const manifestBody = parseJSONStrict<{ manifest: { name: string }; coverage: unknown }>(
		(manifest.content as Array<{ type: "text"; text: string }>)[0]!.text
	)

	expect(manifestBody.manifest.name).toBe("candidate")
	expect(manifestBody.coverage).toBeNull()

	// Absent paths return explicit tool errors rather than raw SQLite messages or silent nulls.
	const missingManifest = await client.callTool({
		name: "mailwoman_layer_manifest",
		arguments: { database_path: directory.path("missing.db").toString() },
	})

	expect(missingManifest.isError).toBe(true)
	expect((missingManifest.content as Array<{ type: "text"; text: string }>)[0]!.text).toContain("not found at")

	const missingPOI = await client.callTool({
		name: "mailwoman_poi_search",
		arguments: {
			query: "Chinese restaurants in London",
			poi_database_path: directory.path("missing-poi.db").toString(),
		},
	})

	expect(missingPOI.isError).toBe(true)
	expect((missingPOI.content as Array<{ type: "text"; text: string }>)[0]!.text).toContain("poi.db not found at")

	const missingRollups = await client.callTool({
		name: "mailwoman_poi_aggregate",
		arguments: {
			category: "chinese_restaurant",
			group_by: "country",
			rollups_database_path: directory.path("missing-rollups.db").toString(),
		},
	})

	expect(missingRollups.isError).toBe(true)

	expect((missingRollups.content as Array<{ type: "text"; text: string }>)[0]!.text).toContain(
		"poi-rollups.db not found at"
	)

	// Paths outside MAILWOMAN_DATA_ROOT are rejected before checking file existence.
	const outsidePath = await client.callTool({
		name: "mailwoman_poi_search",
		arguments: {
			query: "coffee near London",
			poi_database_path: "/etc/passwd",
		},
	})

	expect(outsidePath.isError).toBe(true)

	expect((outsidePath.content as Array<{ type: "text"; text: string }>)[0]!.text).toContain(
		"outside the allowed data root"
	)
})

it("completes BDC and filer queries before closing their connections when --telecom is enabled", async () => {
	await using directory = await temporaryDirectory("mcp-query-lifetime-")
	const bdcPath = directory.path("bdc.db")
	const filerPath = directory.path("filer.db")

	await buildBDCDatabase({
		rows: [],
		out: bdcPath,
		asOfDate: "2026-07-30",
		buildSHA: "fixture",
		blockCentroids: () => null,
	})

	{
		using db = new DatabaseClient<FilerDatabase>(filerPath)

		await createFilerManifestTable(db)
		await createFilerFamilyTable(db)

		await db
			.insertInto("filer_manifest")
			.values({
				name: "filer",
				version: "fixture",
				schema_version: 2,
				source: "fixture",
				source_vintage: "2026-Q1",
				build_cmd: "test",
				build_sha: "fixture",
				created_at: "2026-01-01T00:00:00Z",
			})
			.execute()
	}

	await using resources = new AsyncDisposableStack()
	const client = new Client({ name: "query-lifetime-test", version: "1.0.0" })

	resources.defer(() => client.close())

	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [MAIN_PATH, "--telecom"],
			env: {
				...getDefaultEnvironment(),
				MAILWOMAN_DATA_ROOT: directory.path.toString(),
			},
		})
	)

	const bdc = await client.callTool({
		name: "mailwoman_bdc_filing_landscape",
		arguments: { database_path: bdcPath.toString(), geoids: ["999999999999999"] },
	})

	expect(bdc.isError, stringifyJSON(bdc)).not.toBe(true)

	const filer = await client.callTool({
		name: "mailwoman_filer_family",
		arguments: { database_path: filerPath.toString(), node_id: "frn:0001111111" },
	})

	expect(filer.isError, stringifyJSON(filer)).not.toBe(true)
	const content = filer.content as Array<{ type: "text"; text: string }>

	expect(parseJSONStrict(content[0]!.text)).toEqual([])
})
