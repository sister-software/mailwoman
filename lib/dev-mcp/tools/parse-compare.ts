// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `mwdev_parse_compare` tool definition provides the description and input schema an agent reads.
 *
 *   It also wires the handler.
 *   The measurement lives in `#parse/compare/report`.
 */

import { tempRootPathBuilder } from "@mailwoman/core/data-root"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { fileURLToPath } from "@mailwoman/core/module/file-url"
import { z } from "zod"

import { runParseCompare } from "#dev-mcp/parse/compare/report"
import {
	ENGINE_CONFIG_SCHEMA,
	INPUT_SET_SCHEMA,
	WITHOUT_PROGRESS,
	type DevTool,
	type DevToolDeps,
} from "#dev-mcp/result/tool-kit"

export const parseCompareTool = ({ registry, jobs }: DevToolDeps): DevTool => ({
	name: "mwdev_parse_compare",
	description:
		"WHAT IS THIS STRING MADE OF — mailwoman's reading against libpostal's, on the same input. `mwdev_compare` " +
		"grades geocoders on a coordinate and libpostal produces none, so an arm there would score a miss on every " +
		"row; this is the only genuinely like-for-like PARSE comparison available, because libpostal IS Pelias's " +
		"parser and `@mailwoman/libpostal` implements its exact `/parse` interface. Both sides are expressed in " +
		"libpostal's label vocabulary using that drop-in's own converter — but the mapping is MANY-TO-ONE " +
		"(neighborhood + dependent_locality → suburb, macroregion + subregion → state_district, venue + house → " +
		"house), so agreement on a LABEL is not agreement on a TAG; the mailwoman side keeps its original tag and " +
		'collapsed labels are marked. Defaults to parse-only (`stage: "parse"`), country-routed locales, and cached ' +
		"libpostal responses by declared `version`. When the input set provides component truth (`parity`, `golden`, " +
		"`board`), both parsers are graded against that truth in libpostal's vocabulary.",
	inputSchema: z.object({
		endpoint: z
			.string()
			.optional()
			.describe(
				"Origin of an ALREADY-RUNNING libpostal /parse service, e.g. http://127.0.0.1:4400 (start it with " +
					'`mwdev_rig` engine `"libpostal"`, action `"start"`). Optional when `use_cache` is true and every ' +
					"row is already cached for `version`; required for any uncached row. Shared public instances are refused."
			),
		version: z
			.string()
			.describe(
				"Your claim about what is running there, also used as the cache key. REQUIRED here, unlike elsewhere: " +
					"`@mailwoman/libpostal` serves the identical path with the identical shape, so a port is not evidence " +
					"of which parser answers. Recorded as caller-declared, never as observed."
			),
		inputs: INPUT_SET_SCHEMA.optional().describe(
			"Defaults to the full board. Sets with component truth (`parity`, `golden`, `board`) also grade both parsers."
		),
		config: ENGINE_CONFIG_SCHEMA.optional().describe(
			"The mailwoman side's configuration. Pair with `weights_cache` to ask whether a CANDIDATE model reads a " +
				"string more like libpostal than the shipped one does."
		),
		stage: z
			.enum(["parse", "resolved"])
			.default("parse")
			.describe(
				'`"parse"` runs `parseForGeocode` without SQLite resolution (fast, suited for full boards). ' +
					'`"resolved"` runs full `geocode` including post-resolution tree rewrites.'
			),
		execution_path: z
			.enum(["country-routed", "single-config"])
			.optional()
			.describe(
				'`"country-routed"` selects each row\'s shipped country weights overlay (default when `config.locale` ' +
					'is unset). `"single-config"` runs every row under one locale.'
			),
		use_cache: z
			.boolean()
			.default(true)
			.describe("Cache libpostal parse responses on disk by declared `version` and input string."),
		background: z
			.boolean()
			.default(false)
			.describe("Run as a detached `mwdev_job` instead of blocking the MCP call (useful for large `resolved` runs)."),
		limit: z.number().int().positive().optional().describe("First N rows of the resolved set."),
	}),
	handler: async (args, { progress } = WITHOUT_PROGRESS) => {
		if (args["background"] === true) {
			const argsFile = tempRootPathBuilder("mwdev-parse-compare")(`${crypto.randomUUID()}.json`).toString()

			await writeLocalJSONFile({ ...args, background: false }, argsFile)

			const runner = fileURLToPath(import.meta.resolve("#dev-mcp/parse/compare/run"))

			const job = jobs.start(
				"parse-compare",
				process.execPath,
				[runner, "--args-file", argsFile, "--repo-root", registry.repoRoot],
				registry.repoRoot
			)

			jobs.markJSON(job.jobID)

			return {
				job_id: job.jobID,
				label: job.label,
				note: 'Started in background. Poll with `mwdev_job` (`action: "status"` or `"result"`).',
			}
		}

		return runParseCompare(registry, args, { progress })
	},
})
