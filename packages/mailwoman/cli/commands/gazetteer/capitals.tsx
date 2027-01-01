// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer capitals` — build the capital-status reference from the
 *   GeoNames gazetteer dumps (`mailwoman corpus fetch geonames-dump`).
 *
 *   See `gazetteer-pipeline/capitals.ts` for what the reference is and how the resolver consumes it.
 *
 *   Output: data/gazetteer/capitals-v1.json (small, committed, provenance-tracked).
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { Box, Text } from "ink"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "capitals",
	description: "Build the capital-status reference",
	options: {
		geonames: { type: "string", description: "GeoNames dump directory. Default <data-root>/geonames" },
		out: {
			type: "string",
			description: "Output path. Default <repo>/data/gazetteer/capitals-v1.json",
			deprecatedName: "output",
		},
	},
} as const satisfies CommandSpec

const GazetteerCapitals: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			capitals: { buildCapitalsReference },
			dataRoot: { dataRootPath },
			paths: { repoRootPathBuilder },
		} = await allKeyed({
			capitals: import("@mailwoman/gazetteer/tools/pipeline/admin/capitals"),
			dataRoot: import("@mailwoman/platform-node/data-root"),
			paths: import("@mailwoman/platform-node/paths"),
		})

		const result = await buildCapitalsReference({
			geonamesDir: options.geonames ?? dataRootPath("geonames"),
			outPath: options.out ?? repoRootPathBuilder("data", "gazetteer", "capitals-v1.json"),
		})

		const c = result.coverage

		return [
			result.outPath,
			`${c.countries_scanned} countries scanned — ${c.national} national capitals, ${c.admin1} admin-1 seats`,
			`missing dumps: ${c.missing_dumps.length ? c.missing_dumps.join(", ") : "none"}`,
			`wrong-format files: ${c.wrong_format.length ? c.wrong_format.join(", ") : "none"}`,
			`no PPLC row: ${c.missing_national.length ? c.missing_national.join(", ") : "none"}`,
			`catalog-name mismatches: ${c.capital_name_mismatches.length}`,
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return (
			<Box flexDirection="column">
				{state.result.map((line, i) => (
					<Text key={i} {...(i === 0 ? { color: "green" } : {})}>
						{i === 0 ? "✓ wrote " : "  "}
						{line}
					</Text>
				))}
			</Box>
		)
	}

	return null
}

export default GazetteerCapitals
