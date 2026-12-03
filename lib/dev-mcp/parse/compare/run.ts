#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Detached background runner for `mwdev_parse_compare` (`background: true`).
 *
 * Reads serialized tool arguments from `--args-file`, executes {@link runParseCompare}
 * against a fresh `EngineRegistry`, and prints the JSON report on stdout for `mwdev_job`.
 */

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { removePath } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"

import { EngineRegistry } from "#dev-mcp/engine/registry"
import { runParseCompare } from "#dev-mcp/parse/compare/report"

const { values } = parseArguments({
	options: {
		"args-file": { type: "string" },
		"repo-root": { type: "string" },
	},
})

const argsFile = values["args-file"]

if (!argsFile) {
	throw new Error("parse-compare/run: --args-file is required.")
}

const repoRoot = values["repo-root"] ?? repoRootPath().toString()
const args = await readLocalJSONFile<Record<string, unknown>>(argsFile)

const registry = await EngineRegistry.create(repoRoot, 2)

try {
	const report = await runParseCompare(registry, args)

	process.stdout.write(`${prettyJSON(report)}\n`)
} finally {
	await registry.evictAll()
	await removePath(argsFile).catch(() => {})
}
