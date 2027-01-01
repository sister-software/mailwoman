// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman wof graph <localRepoDir> <placetype>` — emit a node-link graph of
 *   the WOF placetype hierarchy rooted at the given placetype.
 *
 *   Use this instead of `wof tree` when the root has shared descendants, because the graph
 *   shape stays compact regardless of DAG topology — each node and edge appears exactly once.
 *   The output follows the d3-force / react-flow convention (`nodes`, `links` with `source`/`target`)
 *   so it drops into common html graph viewers without translation.
 */

import { Spinner } from "@inkjs/ui"
import type { PlacetypeRole } from "@mailwoman/gazetteer"
import { PlacetypeRoles } from "@mailwoman/gazetteer/whosonfirst/placetypes/definition"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { availableParallelism } from "@mailwoman/platform-node/utils/system"
import { prettyJSON, stringifyJSON } from "@mailwoman/sdk/values/json"
import { Box, Text } from "ink"
import { PathBuilder } from "path-ts"

import { type CommandSpec, CommandTaskResult, type CommandComponent, parseRoles, useCommandTask } from "#cli-kit"

const BATCH_SIZE = availableParallelism()

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "graph",
	description: "Render a WOF placetype graph.",
	positionals: [
		{ name: "local-repo-directory", required: true, description: "Placetype repository" },
		{ name: "placetype", required: true, description: "Root placetype" },
	],
	options: {
		roles: { type: "string", description: `Role filter: ${PlacetypeRoles.join(", ")}` },
		out: { type: "string", description: "Output JSON", deprecatedName: "output" },
		compact: { type: "boolean", default: false, description: "Emit compact JSON" },
	},
} as const satisfies CommandSpec

const WOFGraph: CommandComponent<typeof spec, [string, string]> = ({ args, options }) => {
	const placetypeName = args[1]

	const state = useCommandTask(async () => {
		const { generatePlacetypeGraph, Placetype } = await import("@mailwoman/gazetteer")

		const localRepoDirectory = PathBuilder.from(args[0])

		const roles: PlacetypeRole[] | null = parseRoles(options.roles)

		await Placetype.prepare({ batchSize: BATCH_SIZE, localRepoDirectory })

		const placetype = Placetype.find(placetypeName)

		if (!placetype) {
			throw new CommandError(
				`No placetype named '${placetypeName}' found. Ensure '${localRepoDirectory.toString()}' contains a clone of whosonfirst/whosonfirst-placetypes (run \`mailwoman wof sync\` first).`
			)
		}

		const graph = generatePlacetypeGraph(placetype, roles)
		const serialized = options.compact ? stringifyJSON(graph) : prettyJSON(graph)

		if (options.out) {
			await writeLocalFile(serialized + "\n", options.out)
		} else {
			// Write JSON directly to stdout so Ink's <Text> renderer doesn't word-wrap long lines,
			// since compact mode emits one very long line.
			process.stdout.write(serialized + "\n")
		}
	})

	if (state.status !== "done") return <CommandTaskResult state={state} running={<Spinner />} />

	if (options.out) {
		return (
			<Box flexDirection="column">
				<Text>
					Wrote node-link graph for placetype <Text bold>{placetypeName!}</Text> to <Text bold>{options.out}</Text>.
				</Text>
			</Box>
		)
	}

	return null
}

export default WOFGraph
